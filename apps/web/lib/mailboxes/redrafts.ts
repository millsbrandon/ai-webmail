import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	drafts,
	mailboxes,
	mailMessages,
	outbox,
	outboxRedrafts,
} from "@ai-webmail/db/schema";
import { followupContext } from "@ai-webmail/domain/followup-store";
import { type MailDraft, validMailDraft } from "@ai-webmail/domain/mail-draft";
import { outgoingReply } from "@ai-webmail/domain/mail-reply";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, desc, eq, sql } from "drizzle-orm";

class RedraftConflict extends Error {}
/** A receipt outlives its draft: retrying a discarded or sent draft never recreates it. */
export async function redraftCancelled(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	sourceId: string,
	operationId: string,
) {
	try {
		return await db.transaction(async (tx) => {
			if (
				!(await getAccessibleMailbox(tx, actor, mailboxId, "compose")) ||
				!(await getAccessibleMailbox(tx, actor, mailboxId, "send"))
			)
				return { status: 404, data: {} };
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
			if (
				!(await getAccessibleMailbox(tx, actor, mailboxId, "compose", true)) ||
				!(await getAccessibleMailbox(tx, actor, mailboxId, "send", true))
			)
				return { status: 404, data: {} };
			const [source] = await tx
				.select()
				.from(outbox)
				.where(
					and(
						eq(outbox.organizationId, actor.organizationId),
						eq(outbox.mailboxId, mailboxId),
						eq(outbox.userId, actor.userId),
						eq(outbox.id, sourceId),
						eq(outbox.state, "cancelled"),
					),
				)
				.for("update");
			if (!source) return { status: 404, data: {} };
			const [receipt] = await tx
				.select()
				.from(outboxRedrafts)
				.where(eq(outboxRedrafts.id, operationId));
			if (
				receipt &&
				(receipt.organizationId !== actor.organizationId ||
					receipt.mailboxId !== mailboxId ||
					receipt.actorId !== actor.userId ||
					receipt.sourceOutboxId !== sourceId)
			)
				return { status: 409, data: {} };
			const reopenedNotice = (content: unknown) =>
				source.replyHeaders &&
				validMailDraft(content) &&
				!content.replyToMessageId
					? "Existing draft reopened as a new message without reply threading. Your edits are preserved. Review before sending; no schedule or follow-up condition was restored."
					: "Existing draft reopened. Your edits and reservation are preserved. Review before sending; no schedule or follow-up condition was restored.";
			const draftScope = and(
				eq(drafts.organizationId, actor.organizationId),
				eq(drafts.mailboxId, mailboxId),
			);
			if (receipt) {
				const [saved] = await tx
					.select({ id: drafts.id, content: drafts.content })
					.from(drafts)
					.where(and(draftScope, eq(drafts.id, receipt.draftId)))
					.for("share");
				return saved && validMailDraft(saved.content)
					? {
							status: 200,
							data: {
								id: saved.id,
								notice: reopenedNotice(saved.content),
							},
						}
					: {
							status: 409,
							data: {
								error:
									"This restored draft was sent or discarded. Start a new explicit restoration if needed.",
							},
						};
			}
			const [active] = await tx
				.select({ id: drafts.id, content: drafts.content })
				.from(outboxRedrafts)
				.innerJoin(
					drafts,
					and(
						eq(drafts.id, outboxRedrafts.draftId),
						draftScope,
						sql`${drafts.content}->>'format'='mail-v1'`,
					),
				)
				.where(
					and(
						eq(outboxRedrafts.organizationId, actor.organizationId),
						eq(outboxRedrafts.mailboxId, mailboxId),
						eq(outboxRedrafts.actorId, actor.userId),
						eq(outboxRedrafts.sourceOutboxId, sourceId),
					),
				)
				.orderBy(desc(outboxRedrafts.createdAt))
				.limit(1)
				.for("share");
			const draftId = active?.id ?? randomUUID();
			const [inserted] = await tx
				.insert(outboxRedrafts)
				.values({
					id: operationId,
					organizationId: actor.organizationId,
					mailboxId,
					actorId: actor.userId,
					sourceOutboxId: sourceId,
					draftId,
				})
				.onConflictDoNothing()
				.returning({ id: outboxRedrafts.id });
			if (!inserted) throw new RedraftConflict();
			if (active)
				return {
					status: 200,
					data: {
						id: draftId,
						notice: reopenedNotice(active.content),
					},
				};
			let replyToMessageId: string | undefined;
			const logicalId =
				source.replySourceLogicalId ??
				source.followupCondition?.sourceLogicalId;
			if (logicalId && source.replyHeaders) {
				const context = await followupContext(tx, {
					organizationId: actor.organizationId,
					mailboxId,
				});
				if (context.complete) {
					const candidates = await tx
						.select({ id: mailMessages.id, headers: mailMessages.replyHeaders })
						.from(conversationCopies)
						.innerJoin(
							conversationMessages,
							and(
								eq(
									conversationMessages.id,
									conversationCopies.logicalMessageId,
								),
								eq(conversationMessages.organizationId, actor.organizationId),
								eq(conversationMessages.mailboxId, mailboxId),
							),
						)
						.innerJoin(
							mailMessages,
							and(
								eq(mailMessages.id, conversationCopies.messageId),
								eq(mailMessages.organizationId, actor.organizationId),
								eq(mailMessages.mailboxId, mailboxId),
								eq(mailMessages.contentHash, conversationMessages.contentHash),
								eq(mailMessages.size, conversationMessages.size),
							),
						)
						.where(
							and(
								eq(conversationCopies.organizationId, actor.organizationId),
								eq(conversationCopies.mailboxId, mailboxId),
								eq(conversationCopies.logicalMessageId, logicalId),
							),
						)
						.orderBy(mailMessages.id)
						.limit(1001);
					if (candidates.length <= 1000)
						replyToMessageId = candidates.find(
							(c) =>
								c.headers &&
								outgoingReply(c.headers)?.inReplyTo ===
									source.replyHeaders?.inReplyTo &&
								JSON.stringify(outgoingReply(c.headers)?.references) ===
									JSON.stringify(source.replyHeaders?.references),
						)?.id;
				}
			}
			const content: MailDraft = {
				format: "mail-v1",
				recipient: source.recipient,
				cc: source.cc,
				bcc: source.bcc,
				subject: source.subject,
				body: source.body,
				attachments: source.attachments,
				...(replyToMessageId ? { replyToMessageId } : {}),
			};
			if (!validMailDraft(content)) throw new RedraftConflict();
			await tx.insert(drafts).values({
				id: draftId,
				organizationId: actor.organizationId,
				mailboxId,
				authorId: actor.userId,
				editorId: actor.userId,
				content,
			});
			return {
				status: 200,
				data: {
					id: draftId,
					notice:
						source.replyHeaders && !replyToMessageId
							? "Restored as a new message because the original reply source could not be verified. Recipients, text and attachments are preserved. Review before sending; no schedule or follow-up condition was copied."
							: "Created a new draft with the original recipients, text and attachments. Review before sending; no schedule or follow-up condition was copied.",
				},
			};
		});
	} catch (error) {
		if (error instanceof RedraftConflict)
			return {
				status: 409,
				data: {
					error: "Restoration could not be completed. Retry the same request.",
				},
			};
		throw error;
	}
}
