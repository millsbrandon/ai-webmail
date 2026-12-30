import type { CopyResponseObject } from "imapflow";

// A deliberately narrow transport seam: no COPY, STORE or EXPUNGE fallback.
export interface MoveClient {
	capabilities: Map<string, unknown>;
	list(): Promise<
		Array<{ path: string; listed?: boolean; flags: Set<string> }>
	>;
	mailboxOpen(
		path: string,
		options: { readOnly: boolean },
	): Promise<{
		path: string;
		uidValidity: bigint;
		readOnly?: boolean;
		uidNext: number;
	}>;
	fetchOne(
		uid: string,
		query: { uid: true },
		options: { uid: true },
	): Promise<{ uid: number } | false>;
	messageMove(
		uid: string,
		destination: string,
		options: { uid: true },
	): Promise<CopyResponseObject | false>;
}
export type MoveIdentity = {
	source: string;
	destination: string;
	uid: number;
	uidValidity: number;
};
export type MoveResult =
	| { state: "moved"; destination: string; uid: number; uidValidity: number }
	| {
			state:
				| "unsupported"
				| "invalid"
				| "stale"
				| "missing"
				| "destination_unavailable"
				| "preflight_failed"
				| "cancelled"
				| "unknown";
	  };
const validUid = (value: number) =>
	Number.isSafeInteger(value) && value >= 1 && value <= 4294967295;
const validPath = (value: string) =>
	!!value && value.length <= 1024 && !/[\r\n\0]/.test(value);
// beforeMove must durably mark the intent submitting and recheck current grants.
// Call only once per claimed intent, under the same per-mailbox lock as sync.
export async function moveMessage(
	client: MoveClient,
	identity: MoveIdentity,
	beforeMove: (
		destinationUidValidity: number,
		destinationStartUidNext: number,
	) => Promise<boolean>,
): Promise<MoveResult> {
	if (
		!validPath(identity.source) ||
		!validPath(identity.destination) ||
		identity.source === identity.destination ||
		!validUid(identity.uid) ||
		!validUid(identity.uidValidity)
	)
		return { state: "invalid" };
	const supported = () =>
		client.capabilities.has("MOVE") && client.capabilities.has("UIDPLUS");
	if (!supported()) return { state: "unsupported" };
	let started = false;
	try {
		const folders = await client.list();
		if (folders.length > 100) return { state: "destination_unavailable" };
		const destination = folders.find(
			(folder) =>
				folder.path === identity.destination &&
				folder.listed &&
				![...folder.flags].some((flag) => flag.toLowerCase() === "\\noselect"),
		);
		if (!destination) return { state: "destination_unavailable" };
		const target = await client.mailboxOpen(identity.destination, {
			readOnly: true,
		});
		if (
			target.path !== identity.destination ||
			!validUid(Number(target.uidValidity)) ||
			!validUid(target.uidNext)
		)
			return { state: "destination_unavailable" };
		const source = await client.mailboxOpen(identity.source, {
			readOnly: false,
		});
		if (
			source.path !== identity.source ||
			source.readOnly ||
			Number(source.uidValidity) !== identity.uidValidity
		)
			return { state: "stale" };
		const message = await client.fetchOne(
			String(identity.uid),
			{ uid: true },
			{ uid: true },
		);
		if (!message || message.uid !== identity.uid) return { state: "missing" };
		if (!supported()) return { state: "unsupported" };
		if (!(await beforeMove(Number(target.uidValidity), target.uidNext)))
			return { state: "cancelled" };
		// No asynchronous operation between this final fallback guard and UID MOVE.
		if (!supported()) return { state: "unsupported" };
		started = true;
		const result = await client.messageMove(
			String(identity.uid),
			identity.destination,
			{ uid: true },
		);
		// The library can return false on protocol errors, including ambiguous ones.
		if (
			!result ||
			result.path !== identity.source ||
			result.destination !== identity.destination ||
			result.uidValidity !== target.uidValidity ||
			result.uidMap?.size !== 1
		)
			return { state: "unknown" };
		const uid = result.uidMap.get(identity.uid);
		if (uid === undefined || !validUid(uid) || uid < target.uidNext)
			return { state: "unknown" };
		return {
			state: "moved",
			destination: identity.destination,
			uid,
			uidValidity: Number(result.uidValidity),
		};
	} catch {
		return { state: started ? "unknown" : "preflight_failed" };
	}
}
