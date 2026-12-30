import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	type MessageReplyHeaders,
	mailboxes,
	mailFolders,
	mailMessages,
	mailMoves,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import {
	type FolderInventory,
	type ImportReason,
	type MailboxScope,
	planMailboxReconciliation,
	type StoredFolder,
} from "./mail-reconciliation";

export type TextContent = Pick<
	typeof mailMessages.$inferInsert,
	| "sender"
	| "subject"
	| "receivedAt"
	| "body"
	| "attachmentCount"
	| "truncated"
	| "attachments"
	| "replyHeaders"
>;
export type StoredImportFolder = Omit<StoredFolder, "messages"> & {
	messages: (StoredFolder["messages"][number] & {
		replyHeaders?: MessageReplyHeaders | null;
	})[];
};
export type ImportBatch = {
	headerUpdates?: Map<number, MessageReplyHeaders>;
	inventory: FolderInventory;
	content: Map<number, TextContent>;
};

// Only the worker can call this boundary. Do not take a provider address
// from a request. Check the binding both before I/O and inside the commit.
export async function importInbox(
	db: WebmailDatabase,
	scope: MailboxScope,
	address: string,
	read: (previous: StoredImportFolder | undefined) => Promise<ImportBatch>,
	path = "INBOX",
) {
	if (!path || path.length > 1024 || /[\r\n\0]/.test(path))
		throw new Error("Invalid folder path");
	const binding = and(
		eq(mailboxes.organizationId, scope.organizationId),
		eq(mailboxes.id, scope.mailboxId),
		eq(mailboxes.address, address),
		eq(mailboxes.status, "active"),
	);
	const folderKey = and(
		eq(mailFolders.organizationId, scope.organizationId),
		eq(mailFolders.mailboxId, scope.mailboxId),
		eq(mailFolders.path, path),
	);
	const messageKey = and(
		eq(mailMessages.organizationId, scope.organizationId),
		eq(mailMessages.mailboxId, scope.mailboxId),
		eq(mailMessages.path, path),
	);
	const { revision, previous } = await db.transaction(
		async (tx) => {
			const [bound] = await tx
				.select({ id: mailboxes.id })
				.from(mailboxes)
				.where(binding);
			if (!bound) throw new Error("Mailbox unavailable");
			const [folder] = await tx.select().from(mailFolders).where(folderKey);
			if (!folder) return { revision: 0, previous: undefined };
			const rows = await tx
				.select({
					uid: mailMessages.uid,
					messageId: mailMessages.messageId,
					size: mailMessages.size,
					contentHash: mailMessages.contentHash,
					flags: mailMessages.flags,
					importReason: mailMessages.importReason,
					replyHeaders: mailMessages.replyHeaders,
				})
				.from(mailMessages)
				.where(
					and(messageKey, eq(mailMessages.uidValidity, folder.uidValidity)),
				)
				.limit(10001);
			if (rows.length > 10000) throw new Error("Inventory limit exceeded");
			const previous: StoredImportFolder = {
				path: folder.path,
				uidValidity: folder.uidValidity,
				uidNext: folder.uidNext,
				messages: rows.map((r) => ({
					...r,
					importReason: r.importReason as ImportReason,
				})),
			};
			return { revision: folder.revision, previous };
		},
		{ isolationLevel: "repeatable read", accessMode: "read only" },
	);
	const {
		inventory,
		content,
		headerUpdates = new Map(),
	} = await read(previous);
	if (headerUpdates.size > 100)
		throw new Error("Reply metadata batch exceeds limit");
	if (inventory.path !== path || inventory.messages.length > 10000)
		throw new Error("Unexpected inventory");
	const plan = planMailboxReconciliation(
		scope,
		previous ? { ...scope, folders: [previous] } : null,
		[inventory],
	);
	const next = plan.snapshot.folders[0];
	const metadata = new Map(next.messages.map((m) => [m.uid, m]));
	let removed = 0;
	await db.transaction(async (tx) => {
		const [bound] = await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(binding)
			.for("update");
		if (!bound) throw new Error("Mailbox unavailable");
		const [current] = await tx
			.select({ revision: mailFolders.revision })
			.from(mailFolders)
			.where(folderKey);
		if ((current?.revision ?? 0) !== revision)
			throw new Error("Stale inbox revision");
		const cursor = {
			uidValidity: next.uidValidity,
			uidNext: next.uidNext,
			revision: revision + 1,
			lastSuccess: new Date(),
		};
		if (current) await tx.update(mailFolders).set(cursor).where(folderKey);
		else await tx.insert(mailFolders).values({ ...scope, path, ...cursor });
		for (const ref of plan.removed) {
			const deleted = await tx
				.delete(mailMessages)
				.where(
					and(
						messageKey,
						eq(mailMessages.uidValidity, ref.uidValidity),
						eq(mailMessages.uid, ref.uid),
						sql`not exists (select 1 from ${mailMoves} where ${mailMoves.organizationId}=${scope.organizationId} and ${mailMoves.mailboxId}=${scope.mailboxId} and ${mailMoves.messageId}=${mailMessages.id} and ${mailMoves.state} in ('submitting','unknown','reconcile'))`,
					),
				)
				.returning({ id: mailMessages.id });
			removed += deleted.length;
		}
		for (const ref of plan.updated) {
			const m = metadata.get(ref.uid);
			if (!m) throw new Error("Missing update");
			await tx
				.update(mailMessages)
				.set({
					flags: [...m.flags],
					...(content.has(ref.uid)
						? {
								...content.get(ref.uid),
								messageId: m.messageId,
								contentHash: m.contentHash,
							}
						: {}),
				})
				.where(
					and(
						messageKey,
						eq(mailMessages.uidValidity, ref.uidValidity),
						eq(mailMessages.uid, ref.uid),
					),
				);
		}
		for (const [uid, replyHeaders] of headerUpdates) {
			if (!metadata.has(uid))
				throw new Error("Reply metadata missing from inventory");
			await tx
				.update(mailMessages)
				.set({ replyHeaders })
				.where(
					and(
						messageKey,
						eq(mailMessages.uidValidity, next.uidValidity),
						eq(mailMessages.uid, uid),
					),
				);
		}
		for (const ref of plan.inserted) {
			const m = metadata.get(ref.uid);
			const text = content.get(ref.uid);
			if (!m || !text) throw new Error("Incomplete message batch");
			await tx.insert(mailMessages).values({
				...text,
				organizationId: scope.organizationId,
				mailboxId: scope.mailboxId,
				path,
				uidValidity: ref.uidValidity,
				uid: ref.uid,
				size: m.size,
				flags: [...m.flags],
				importReason: m.importReason,
				messageId: m.messageId,
				contentHash: m.contentHash,
			});
		}
	});
	return {
		inserted: plan.inserted.length,
		updated: plan.updated.length,
		removed,
		revision: revision + 1,
	};
}
