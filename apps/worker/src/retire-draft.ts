import { createHash } from "node:crypto";
import { type DraftCopy, maxDraftCopyBytes } from "./append-draft";

// Dedicated, non-reconnecting connection, held under the mailbox sync lock.
// No other application commands may run on this client concurrently.
export interface DraftRetireClient {
	capabilities: Map<string, unknown>;
	list(): Promise<
		Array<{ path: string; listed?: boolean; flags: Set<string> }>
	>;
	mailboxOpen(
		path: string,
		options: { readOnly: boolean },
	): Promise<{ path: string; readOnly?: boolean; uidValidity: bigint }>;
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
	deleteExactUid(uid: string, options: { uid: true }): Promise<boolean>;
}
export type DraftInspectClient = Omit<DraftRetireClient, "deleteExactUid">;
export type DraftInspection = {
	state: "matching" | "missing" | "conflict" | "unavailable";
	reason?: "identity" | "transport" | "invalid";
};
const validUid = (value: number) =>
	Number.isSafeInteger(value) && value >= 1 && value <= 4294967295;
const valid = (copy: DraftCopy) =>
	!!copy.path &&
	copy.path.length <= 1024 &&
	!/[\r\n\0]/.test(copy.path) &&
	copy.path.toUpperCase() !== "INBOX" &&
	validUid(copy.uid) &&
	validUid(copy.uidValidity) &&
	Number.isSafeInteger(copy.size) &&
	copy.size > 0 &&
	copy.size <= maxDraftCopyBytes &&
	/^[a-f0-9]{64}$/.test(copy.contentHash);
async function select(
	client: DraftInspectClient,
	copy: DraftCopy,
	readOnly: boolean,
) {
	const folders = await client.list();
	const matches = folders.filter(
		(folder) =>
			folder.path === copy.path &&
			folder.listed &&
			![...folder.flags].some((flag) => flag.toLowerCase() === "\\noselect"),
	);
	if (folders.length > 100 || matches.length !== 1) return false;
	const folder = await client.mailboxOpen(copy.path, { readOnly });
	return (
		folder.path === copy.path &&
		folder.readOnly === readOnly &&
		folder.uidValidity === BigInt(copy.uidValidity)
	);
}
async function inspectSelected(
	client: DraftInspectClient,
	copy: DraftCopy,
): Promise<DraftInspection> {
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
	if (!message) return { state: "missing" };
	if (
		message.uid !== copy.uid ||
		message.size !== copy.size ||
		message.source?.length !== copy.size ||
		createHash("sha256").update(message.source).digest("hex") !==
			copy.contentHash ||
		!message.flags ||
		![...message.flags].some((flag) => flag.toLowerCase() === "\\draft") ||
		[...message.flags].some((flag) => flag.toLowerCase() === "\\deleted")
	)
		return { state: "conflict" };
	return { state: "matching" };
}
// Read-only recovery never treats a missing folder/new epoch/network failure as
// evidence of deletion. A missing exact UID in a verified epoch is distinct.
export async function inspectDraftCopy(
	client: DraftInspectClient,
	input: DraftCopy,
): Promise<DraftInspection> {
	const copy = Object.freeze({ ...input });
	if (!valid(copy)) return { state: "unavailable", reason: "invalid" };
	try {
		if (!(await select(client, copy, true)))
			return { state: "unavailable", reason: "identity" };
		return await inspectSelected(client, copy);
	} catch {
		return { state: "unavailable", reason: "transport" };
	}
}
export type DraftRetirement =
	| { state: "retired" | "missing" | "unknown" }
	| {
			state: "blocked";
			reason:
				| "invalid"
				| "unsupported"
				| "unavailable"
				| "conflict"
				| "cancelled";
	  };
// Only invoke for an immutable queued retirement backed by a verified app APPEND.
// beforeDelete durably changes it to submitting and rechecks current authority.
// Once deleteExactUid starts, any uncertain result is never automatically replayed.
export async function retireDraftCopy(
	client: DraftRetireClient,
	input: DraftCopy,
	beforeDelete: (copy: Readonly<DraftCopy>) => Promise<boolean>,
): Promise<DraftRetirement> {
	const copy = Object.freeze({ ...input });
	if (!valid(copy)) return { state: "blocked", reason: "invalid" };
	if (!client.capabilities.has("UIDPLUS"))
		return { state: "blocked", reason: "unsupported" };
	let started = false;
	try {
		if (!(await select(client, copy, false)))
			return { state: "blocked", reason: "unavailable" };
		const evidence = await inspectSelected(client, copy);
		if (evidence.state === "missing") {
			// Checkpoint even this no-write outcome so completion can settle the
			// queued intent. A crash here is safely reconciled by another read.
			return (await beforeDelete(copy))
				? { state: "missing" }
				: { state: "blocked", reason: "cancelled" };
		}
		if (evidence.state !== "matching")
			return { state: "blocked", reason: "conflict" };
		if (!client.capabilities.has("UIDPLUS"))
			return { state: "blocked", reason: "unsupported" };
		if (!(await beforeDelete(copy)))
			return { state: "blocked", reason: "cancelled" };
		if (!client.capabilities.has("UIDPLUS"))
			return { state: "blocked", reason: "unsupported" };
		started = true;
		// Adapter must issue only exact UID STORE/UID EXPUNGE with no broad fallback.
		if (!(await client.deleteExactUid(String(copy.uid), { uid: true })))
			return { state: "unknown" };
		const after = await inspectDraftCopy(client, copy);
		return { state: after.state === "missing" ? "retired" : "unknown" };
	} catch {
		return started
			? { state: "unknown" }
			: { state: "blocked", reason: "unavailable" };
	}
}
