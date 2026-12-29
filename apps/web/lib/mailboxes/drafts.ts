import type { WebmailDatabase } from "@ai-webmail/db/client";
import { drafts, mailMessages, outbox } from "@ai-webmail/db/schema";
import { validRecipientField } from "@ai-webmail/domain/mail-recipients";
import { outgoingReply } from "@ai-webmail/domain/mail-reply";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, desc, eq, sql } from "drizzle-orm";
import { type SendAttachment, validAttachments, validSend } from "./send";

export type MailDraft = {
	replyToMessageId?: string;
	format: "mail-v1";
	recipient: string;
	cc?: string;
	bcc?: string;
	subject: string;
	body: string;
	attachments: SendAttachment[];
};
export function validMailDraft(v: unknown): v is MailDraft {
	if (!v || typeof v !== "object" || Array.isArray(v)) return false;
	const d = v as Record<string, unknown>;
	return (
		d.format === "mail-v1" &&
		(d.replyToMessageId === undefined ||
			(typeof d.replyToMessageId === "string" &&
				/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(
					d.replyToMessageId,
				))) &&
		validRecipientField(d.recipient) &&
		(d.cc === undefined || validRecipientField(d.cc)) &&
		(d.bcc === undefined || validRecipientField(d.bcc)) &&
		typeof d.subject === "string" &&
		d.subject.length <= 998 &&
		!/[\r\n\0]/.test(d.subject) &&
		typeof d.body === "string" &&
		d.body.length <= 100000 &&
		!d.body.includes("\0") &&
		validAttachments(d.attachments) &&
		Object.keys(d).every((key) =>
			[
				"format",
				"recipient",
				"cc",
				"bcc",
				"subject",
				"body",
				"attachments",
				"replyToMessageId",
			].includes(key),
		)
	);
}

type Operation =
	| { kind: "drafts" }
	| { kind: "draft"; id: string }
	| { kind: "save_draft"; id: string; version: number; content: MailDraft }
	| { kind: "discard_draft" | "send_draft"; id: string; version: number };
export async function draftOperation(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	operation: Operation,
) {
	if (operation.kind === "save_draft" && !validMailDraft(operation.content))
		return { status: 400, data: {} };
	if (
		"version" in operation &&
		(!Number.isSafeInteger(operation.version) ||
			operation.version < 0 ||
			operation.version >= 2147483647)
	)
		return { status: 400, data: {} };
	return db.transaction(async (tx) => {
		if (
			!(await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				operation.kind === "send_draft" ? "send" : "compose",
				true,
			))
		)
			return { status: 404, data: {} };
		const scope = and(
			eq(drafts.organizationId, actor.organizationId),
			eq(drafts.mailboxId, mailboxId),
		);
		if (operation.kind === "drafts") {
			const rows = await tx
				.select({
					id: drafts.id,
					version: drafts.version,
					subject: sql<string>`${drafts.content}->>'subject'`,
					recipient: sql<string>`${drafts.content}->>'recipient'`,
					updatedAt: drafts.updatedAt,
				})
				.from(drafts)
				.where(and(scope, sql`${drafts.content}->>'format' = 'mail-v1'`))
				.orderBy(desc(drafts.updatedAt))
				.limit(100);
			return { status: 200, data: { rows } };
		}
		const key = and(scope, eq(drafts.id, operation.id));
		const [row] = await tx.select().from(drafts).where(key).for("update");
		if (operation.kind === "draft")
			return row && validMailDraft(row.content)
				? {
						status: 200,
						data: { id: row.id, version: row.version, content: row.content },
					}
				: { status: 404, data: {} };
		if (operation.kind === "send_draft") {
			// A draft ID is also its stable send-intent ID. A lost response cannot send twice.
			const [sent] = await tx
				.select({ state: outbox.state })
				.from(outbox)
				.where(
					and(
						eq(outbox.id, operation.id),
						eq(outbox.organizationId, actor.organizationId),
						eq(outbox.mailboxId, mailboxId),
					),
				);
			if (sent) return { status: 200, data: sent };
		}
		if (
			(row?.version ?? 0) !== operation.version ||
			(row && !validMailDraft(row.content))
		)
			return { status: 409, data: {} };
		const sourceId =
			operation.kind === "save_draft"
				? operation.content.replyToMessageId
				: row && validMailDraft(row.content)
					? row.content.replyToMessageId
					: undefined;
		let replyHeaders = null;
		if (sourceId && operation.kind !== "discard_draft") {
			const [source] = await tx
				.select({ headers: mailMessages.replyHeaders })
				.from(mailMessages)
				.where(
					and(
						eq(mailMessages.id, sourceId),
						eq(mailMessages.mailboxId, mailboxId),
						eq(mailMessages.organizationId, actor.organizationId),
					),
				)
				.for("share");
			if (!source?.headers)
				return {
					status: 422,
					data: {
						error:
							"The original message is unavailable. Use as a new message, then save the draft, or discard it.",
					},
				};
			replyHeaders = outgoingReply(source.headers);
		}
		if (operation.kind === "save_draft") {
			const [sent] = await tx
				.select({ id: outbox.id })
				.from(outbox)
				.where(eq(outbox.id, operation.id));
			if (sent) return { status: 409, data: {} };
			const [saved] = row
				? await tx
						.update(drafts)
						.set({
							content: operation.content,
							version: row.version + 1,
							editorId: actor.userId,
							updatedAt: new Date(),
						})
						.where(key)
						.returning({ version: drafts.version })
				: await tx
						.insert(drafts)
						.values({
							id: operation.id,
							organizationId: actor.organizationId,
							mailboxId,
							authorId: actor.userId,
							editorId: actor.userId,
							content: operation.content,
						})
						.onConflictDoNothing()
						.returning({ version: drafts.version });
			return saved ? { status: 200, data: saved } : { status: 409, data: {} };
		}
		if (operation.kind === "send_draft") {
			if (
				!row ||
				!validMailDraft(row.content) ||
				!validSend({ id: row.id, ...row.content })
			)
				return { status: 400, data: {} };
			await tx.insert(outbox).values({
				id: row.id,
				...actor,
				mailboxId,
				recipient: row.content.recipient,
				cc: row.content.cc ?? "",
				bcc: row.content.bcc ?? "",
				replyHeaders,
				subject: row.content.subject,
				body: row.content.body,
				attachments: row.content.attachments,
			});
			await tx.delete(drafts).where(key);
			return { status: 200, data: { state: "queued" } };
		}
		await tx.delete(drafts).where(key);
		return { status: 200, data: { discarded: true } };
	});
}
