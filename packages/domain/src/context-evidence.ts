import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	mailboxes,
	mailFolders,
	mailMessages,
	mailMoves,
} from "@ai-webmail/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { validAttachments } from "./mail-draft";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

const cached = alias(mailMessages, "context_cache");
const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const hash = (v: string | Buffer) =>
	createHash("sha256").update(v).digest("hex");
/** Disconnected observed-content identity, not inbound-direction or classification proof.
 * Safe to nest inside category-decision transactions; mailbox/source locks are retained.
 */
export async function readContextEvidence(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	contextId: string,
) {
	if (!uuid(mailboxId) || !uuid(contextId)) return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read")))
			return { status: 404 };
		await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, actor.organizationId),
					eq(mailboxes.id, mailboxId),
				),
			)
			.for("update");
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)))
			return { status: 404 };
		const [logical] = await tx
			.select()
			.from(conversationMessages)
			.where(
				and(
					eq(conversationMessages.organizationId, actor.organizationId),
					eq(conversationMessages.mailboxId, mailboxId),
					eq(conversationMessages.id, contextId),
				),
			)
			.for("share");
		if (!logical) return { status: 404 };
		if (
			!/^[a-f0-9]{64}$/.test(logical.contentHash) ||
			!Number.isSafeInteger(logical.size) ||
			logical.size < 0 ||
			logical.size > 50 * 1024 * 1024
		)
			return { status: 409 };
		// Conservative mailbox-wide hold while provider location is unresolved.
		const [uncertainMove] = await tx
			.select({ id: mailMoves.id })
			.from(mailMoves)
			.where(
				and(
					eq(mailMoves.organizationId, actor.organizationId),
					eq(mailMoves.mailboxId, mailboxId),
					inArray(mailMoves.state, ["submitting", "unknown", "reconcile"]),
				),
			)
			.limit(1);
		if (uncertainMove) return { status: 409 };
		const copies = await tx
			.select({
				id: cached.id,
				contentHash: cached.contentHash,
				size: cached.size,
				uidValidity: cached.uidValidity,
				folderUidValidity: mailFolders.uidValidity,
				truncated: cached.truncated,
				attachmentCount: cached.attachmentCount,
				bodyBytes: sql<number>`octet_length(${cached.body})`,
				metadataBytes: sql<number>`octet_length(jsonb_build_array(${cached.subject},${cached.sender},${cached.replyHeaders})::text)`,
				attachmentBytes: sql<number>`octet_length(${cached.attachments}::text)`,
			})
			.from(conversationCopies)
			.innerJoin(
				cached,
				and(
					eq(cached.organizationId, conversationCopies.organizationId),
					eq(cached.mailboxId, conversationCopies.mailboxId),
					eq(cached.id, conversationCopies.messageId),
				),
			)
			.leftJoin(
				mailFolders,
				and(
					eq(mailFolders.organizationId, cached.organizationId),
					eq(mailFolders.mailboxId, cached.mailboxId),
					eq(mailFolders.path, cached.path),
				),
			)
			.where(
				and(
					eq(conversationCopies.organizationId, actor.organizationId),
					eq(conversationCopies.mailboxId, mailboxId),
					eq(conversationCopies.logicalMessageId, contextId),
				),
			)
			.orderBy(cached.id)
			.limit(11)
			.for("share", { of: cached });
		if (
			!copies.length ||
			copies.length > 10 ||
			copies.some(
				(c) =>
					c.contentHash !== logical.contentHash ||
					c.size !== logical.size ||
					c.uidValidity !== c.folderUidValidity ||
					c.truncated ||
					c.attachmentCount < 0 ||
					c.attachmentCount > 20 ||
					c.bodyBytes > 400000 ||
					c.metadataBytes > 32768 ||
					c.attachmentBytes > 36 * 1024 * 1024,
			) ||
			copies.reduce(
				(sum, c) => sum + c.bodyBytes + c.metadataBytes + c.attachmentBytes,
				0,
			) >
				50 * 1024 * 1024
		)
			return { status: 409 };
		const rows = await tx
			.select({
				id: cached.id,
				body: cached.body,
				subject: cached.subject,
				sender: cached.sender,
				replyHeaders: cached.replyHeaders,
				attachments: cached.attachments,
				attachmentCount: cached.attachmentCount,
			})
			.from(cached)
			.where(
				and(
					eq(cached.organizationId, actor.organizationId),
					eq(cached.mailboxId, mailboxId),
					inArray(
						cached.id,
						copies.map((c) => c.id),
					),
				),
			)
			.orderBy(cached.id);
		if (rows.length !== copies.length) return { status: 409 };
		const identities: string[] = [];
		for (const row of rows) {
			if (
				!validAttachments(row.attachments) ||
				row.attachments.length !== row.attachmentCount ||
				row.replyHeaders?.addressesComplete !== true ||
				row.replyHeaders.threadEvidence?.complete !== true ||
				row.replyHeaders.threadEvidence.invalid !== false ||
				row.replyHeaders.threadEvidence.truncated !== false ||
				row.replyHeaders.threadEvidence.source !== "mime"
			)
				return { status: 409 };
			identities.push(
				hash(
					JSON.stringify({
						evidenceFormat: 1,
						sourceHash: logical.contentHash,
						sourceSize: logical.size,
						subject: row.subject,
						sender: row.sender,
						body: row.body,
						replyHeaders: row.replyHeaders,
						attachments: row.attachments.map((a) => ({
							name: a.name,
							type: a.type,
							size: a.size,
							sha256: hash(Buffer.from(a.data, "base64")),
						})),
					}),
				),
			);
		}
		if (new Set(identities).size !== 1) return { status: 409 };
		return {
			status: 200,
			contextId: logical.id,
			evidenceFormat: 1 as const,
			evidenceDigest: identities[0],
			sourceHash: logical.contentHash,
			sourceSize: logical.size,
			copyCount: copies.length,
		};
	});
}
