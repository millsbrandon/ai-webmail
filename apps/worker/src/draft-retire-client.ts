import type { ImapFlow } from "imapflow";
import type { DraftRetireClient } from "./retire-draft";

// ImapFlow 2.15.2's public messageDelete can fall back to mailbox-wide EXPUNGE
// if a CAPABILITY response removes UIDPLUS during STORE. Isolate its pinned
// internal command executor here so that fallback is structurally impossible.
// Library upgrades require the TLS transcript regression, not just typechecking.
type UidExecutor = {
	exec(
		command: "UID EXPUNGE",
		attributes: Array<{ type: "SEQUENCE"; value: string }>,
	): Promise<{ next: () => void }>;
};
export function draftRetireClient(client: ImapFlow): DraftRetireClient {
	return {
		get capabilities() {
			return client.capabilities;
		},
		list: () => client.list(),
		mailboxOpen: (path, options) => client.mailboxOpen(path, options),
		fetchOne: (uid, query, options) => client.fetchOne(uid, query, options),
		async deleteExactUid(uid, options) {
			if (
				!options.uid ||
				!/^[1-9][0-9]{0,9}$/.test(uid) ||
				Number(uid) > 4294967295 ||
				!client.capabilities.has("UIDPLUS") ||
				!client.mailbox ||
				client.mailbox.readOnly
			)
				return false;
			const executor = client as unknown as UidExecutor;
			if (typeof executor.exec !== "function") return false;
			const path = client.mailbox.path,
				validity = client.mailbox.uidValidity;
			if (!(await client.messageFlagsAdd(uid, ["\\Deleted"], { uid: true })))
				return false;
			// The STORE may already have succeeded. Any subsequent failure is unknown,
			// never a reason to repeat a write or choose a broader command.
			if (
				!client.capabilities.has("UIDPLUS") ||
				!client.mailbox ||
				client.mailbox.path !== path ||
				client.mailbox.uidValidity !== validity ||
				client.mailbox.readOnly
			)
				return false;
			const response = await executor.exec("UID EXPUNGE", [
				{ type: "SEQUENCE", value: uid },
			]);
			response.next();
			return true;
		},
	};
}
