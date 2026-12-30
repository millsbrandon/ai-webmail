import { createHash } from "node:crypto";

// Append-only seam: deliberately no SMTP, COPY, STORE, DELETE or EXPUNGE.
export interface DraftAppendClient {
	capabilities: Map<string, unknown>;
	list(): Promise<
		Array<{ path: string; listed?: boolean; flags: Set<string> }>
	>;
	mailboxOpen(
		path: string,
		options: { readOnly: true },
	): Promise<{
		path: string;
		readOnly?: boolean;
		uidValidity: bigint;
		uidNext: number;
	}>;
	fetchOne(
		uid: string,
		query: {
			uid: true;
			size: true;
			flags: true;
			source: { start: number; maxLength: number };
		},
		options: { uid: true },
	): Promise<
		{ uid: number; size?: number; flags?: Set<string>; source?: Buffer } | false
	>;
	append(
		path: string,
		content: Buffer,
		flags: string[],
	): Promise<
		| {
				destination: string;
				uid?: number;
				uidValidity?: bigint;
		  }
		| false
	>;
}
export type DraftCopy = {
	path: string;
	uid: number;
	uidValidity: number;
	size: number;
	contentHash: string;
};
export type DraftAppendSnapshot = {
	path: string;
	uidValidity: number;
	startUidNext: number;
	size: number;
	contentHash: string;
};
export type DraftAppendResult =
	| { state: "appended"; copy: DraftCopy }
	| { state: "verification_pending"; copy: DraftCopy }
	| { state: "unknown" }
	| {
			state: "blocked";
			reason:
				| "invalid"
				| "unsupported"
				| "folder_unavailable"
				| "source_conflict"
				| "cancelled"
				| "preflight_failed";
	  };
export const maxDraftCopyBytes = 40 * 1024 * 1024;
const validUid = (n: number) =>
	Number.isSafeInteger(n) && n >= 1 && n <= 4294967295;
const hash = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");
const blocked = (
	reason: Extract<DraftAppendResult, { state: "blocked" }>["reason"],
): DraftAppendResult => ({ state: "blocked", reason });
const validCopy = (copy: DraftCopy) =>
	validUid(copy.uid) &&
	validUid(copy.uidValidity) &&
	Number.isSafeInteger(copy.size) &&
	copy.size > 0 &&
	copy.size <= maxDraftCopyBytes &&
	/^[a-f0-9]{64}$/.test(copy.contentHash);

// Caller holds the mailbox sync lock. The callback must durably record the exact
// immutable revision as submitting and recheck current compose rights/binding.
// Invoke once per claimed attempt. Unknown and verification_pending results
// MUST NOT be auto-replayed, and neither permits retiring an old copy.
// recordAppend must persist the acknowledged mapping before any verification read.
// Existing copies are never retired here, even after a successful new APPEND.
export async function appendDraftCopy(
	client: DraftAppendClient,
	path: string,
	raw: Buffer,
	previous: DraftCopy | undefined,
	beforeAppend: (snapshot: Readonly<DraftAppendSnapshot>) => Promise<boolean>,
	recordAppend: (copy: Readonly<DraftCopy>) => Promise<void>,
): Promise<DraftAppendResult> {
	if (
		!path ||
		path.length > 1024 ||
		/[\r\n\0]/.test(path) ||
		!Buffer.isBuffer(raw) ||
		raw.length < 1 ||
		raw.length > maxDraftCopyBytes ||
		(previous && (previous.path !== path || !validCopy(previous)))
	)
		return blocked("invalid");
	if (!client.capabilities.has("UIDPLUS")) return blocked("unsupported");
	// Keep caller edits during asynchronous preflight out of the approved bytes.
	previous = previous ? Object.freeze({ ...previous }) : undefined;
	const content = Buffer.from(raw);
	const contentHash = hash(content);
	let started = false;
	let acknowledged: DraftCopy | undefined;
	try {
		const folders = await client.list();
		const matches = folders.filter(
			(folder) =>
				folder.path === path &&
				folder.listed &&
				![...folder.flags].some((flag) => flag.toLowerCase() === "\\noselect"),
		);
		if (folders.length > 100 || matches.length !== 1)
			return blocked("folder_unavailable");
		const folder = await client.mailboxOpen(path, { readOnly: true });
		if (
			folder.path !== path ||
			!folder.readOnly ||
			!validUid(Number(folder.uidValidity)) ||
			!validUid(folder.uidNext)
		)
			return blocked("folder_unavailable");
		const uidValidity = folder.uidValidity;
		const startUidNext = folder.uidNext;
		async function matchesCopy(copy: DraftCopy) {
			const message = await client.fetchOne(
				String(copy.uid),
				{
					uid: true,
					size: true,
					flags: true,
					source: { start: 0, maxLength: copy.size + 1 },
				},
				{ uid: true },
			);
			return (
				!!message &&
				message.uid === copy.uid &&
				message.size === copy.size &&
				message.source?.length === copy.size &&
				hash(message.source) === copy.contentHash &&
				!!message.flags &&
				[...message.flags].some((flag) => flag.toLowerCase() === "\\draft") &&
				![...message.flags].some((flag) => flag.toLowerCase() === "\\deleted")
			);
		}
		if (
			previous &&
			(Number(uidValidity) !== previous.uidValidity ||
				previous.uid >= startUidNext ||
				!(await matchesCopy(previous)))
		)
			return blocked("source_conflict");
		if (!client.capabilities.has("UIDPLUS")) return blocked("unsupported");
		const snapshot = Object.freeze({
			path,
			uidValidity: Number(uidValidity),
			startUidNext,
			size: content.length,
			contentHash,
		});
		if (!(await beforeAppend(snapshot))) return blocked("cancelled");
		if (!client.capabilities.has("UIDPLUS")) return blocked("unsupported");
		started = true;
		const result = await client.append(path, content, ["\\Draft", "\\Seen"]);
		if (
			!result ||
			result.destination !== path ||
			result.uidValidity !== uidValidity ||
			result.uid === undefined ||
			!validUid(result.uid) ||
			result.uid < startUidNext
		)
			return { state: "unknown" };
		const copy = {
			path,
			uid: result.uid,
			uidValidity: Number(result.uidValidity),
			size: content.length,
			contentHash,
		};
		acknowledged = Object.freeze(copy);
		await recordAppend(acknowledged);
		// Confirm the stored copy and Draft flag; failure retains uncertainty, never
		// removes the old copy and never submits the draft through SMTP.
		const current = await client.mailboxOpen(path, { readOnly: true });
		if (
			current.path !== path ||
			!current.readOnly ||
			current.uidValidity !== uidValidity ||
			!(await matchesCopy(copy))
		)
			return { state: "verification_pending", copy };
		return { state: "appended", copy };
	} catch {
		return acknowledged
			? { state: "verification_pending", copy: acknowledged }
			: started
				? { state: "unknown" }
				: blocked("preflight_failed");
	}
}
