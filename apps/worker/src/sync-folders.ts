import type { WebmailDatabase } from "@ai-webmail/db/client";
import { mailboxes, mailFolders, mailMoves } from "@ai-webmail/db/schema";
import { importInbox } from "@ai-webmail/domain/inbox-import";
import type { MailboxScope } from "@ai-webmail/domain/mail-reconciliation";
import { and, eq, notInArray, sql } from "drizzle-orm";
import type { ImapFlow } from "imapflow";
import { readInbox } from "./read-inbox";

// LIST is a complete inventory. Never prune caches after a partial/failed poll.
export async function syncFolders(
	db: WebmailDatabase,
	scope: MailboxScope,
	address: string,
	client: ImapFlow,
) {
	const listed = await client.list();
	if (listed.length > 100)
		throw Error("Folder inventory exceeds the supported limit");
	const paths = listed
		.filter(
			(folder) =>
				folder.listed &&
				![...folder.flags].some((flag) => flag.toLowerCase() === "\\noselect"),
		)
		.map((folder) => folder.path);
	if (
		!paths.includes("INBOX") ||
		new Set(paths).size !== paths.length ||
		paths.some((path) => !path || path.length > 1024 || /[\r\n\0]/.test(path))
	)
		throw Error("Invalid folder inventory");
	paths.sort((a, b) =>
		a === "INBOX" ? -1 : b === "INBOX" ? 1 : a.localeCompare(b),
	);
	const budget = { bytes: 0, downloads: 0 };
	const revisions: Array<{ path: string; revision: number }> = [];
	for (const path of paths) {
		const imported = await importInbox(
			db,
			scope,
			address,
			(previous) => readInbox(client, previous, path, budget),
			path,
		);
		revisions.push({ path, revision: imported.revision });
	}
	await db.transaction(async (tx) => {
		const [bound] = await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.id, scope.mailboxId),
					eq(mailboxes.organizationId, scope.organizationId),
					eq(mailboxes.address, address),
					eq(mailboxes.status, "active"),
				),
			)
			.for("update");
		if (!bound) throw Error("Mailbox unavailable");
		await tx
			.delete(mailFolders)
			.where(
				and(
					eq(mailFolders.organizationId, scope.organizationId),
					eq(mailFolders.mailboxId, scope.mailboxId),
					notInArray(mailFolders.path, paths),
					sql`not exists (select 1 from ${mailMoves} where ${mailMoves.organizationId}=${scope.organizationId} and ${mailMoves.mailboxId}=${scope.mailboxId} and ${mailMoves.source}=${mailFolders.path} and ${mailMoves.state} in ('submitting','unknown','reconcile'))`,
				),
			);
	});
	return revisions;
}
