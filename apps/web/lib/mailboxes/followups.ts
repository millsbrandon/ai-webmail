import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversations,
	type FollowupConditionEvidence,
	outbox,
} from "@ai-webmail/db/schema";
import { followupContext } from "@ai-webmail/domain/followup-store";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, eq, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { conversationRevision } from "./conversations";
/** Caller holds the mailbox lock. This is evidence capture, not permission to send. */
export async function captureFollowup(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	sourceId: string,
): Promise<FollowupConditionEvidence | null> {
	const scope = { organizationId: actor.organizationId, mailboxId };
	const scoped = (t: { organizationId: AnyPgColumn; mailboxId: AnyPgColumn }) =>
		and(eq(t.organizationId, scope.organizationId), eq(t.mailboxId, mailboxId));
	const context = await followupContext(db, scope);
	if (
		!context.complete ||
		context.verifiedAt === null ||
		context.now - context.verifiedAt > 90000 ||
		!context.state
	)
		return null;
	const [source] = await db
		.select({
			logicalId: conversationMessages.id,
			conversationId: conversationMessages.conversationId,
		})
		.from(conversationCopies)
		.innerJoin(
			conversationMessages,
			and(
				eq(conversationMessages.id, conversationCopies.logicalMessageId),
				scoped(conversationMessages),
			),
		)
		.where(
			and(
				scoped(conversationCopies),
				eq(conversationCopies.messageId, sourceId),
			),
		);
	if (!source) return null;
	const [group] = await db
		.select({
			id: conversations.id,
			revision: conversations.revision,
			merged: conversations.mergedIntoId,
		})
		.from(conversations)
		.where(
			and(scoped(conversations), eq(conversations.id, source.conversationId)),
		);
	if (!group || group.merged) return null;
	const members = await db
		.select({ id: conversationMessages.id })
		.from(conversationMessages)
		.where(
			and(
				scoped(conversationMessages),
				eq(conversationMessages.conversationId, group.id),
			),
		)
		.orderBy(conversationMessages.id)
		.limit(1001);
	if (members.length === 0 || members.length > 1000) return null;
	const [armed] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(outbox)
		.where(
			and(
				scoped(outbox),
				eq(outbox.state, "waiting"),
				sql`${outbox.followupCondition} is not null`,
			),
		);
	if (armed.count >= 100) return null;
	return {
		reviewRevision: conversationRevision(
			context.state.revision,
			context.folders,
		),
		conversationId: group.id,
		conversationRevision: group.revision,
		sourceLogicalId: source.logicalId,
		logicalIds: members.map((m) => m.id),
	};
}
export async function previewFollowup(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	sourceId: string,
) {
	return db.transaction(async (tx) => {
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "send", true)))
			return { status: 404, data: {} };
		const condition = await captureFollowup(tx, actor, mailboxId, sourceId);
		return condition
			? { status: 200, data: { revision: condition.reviewRevision } }
			: {
					status: 422,
					data: {
						error:
							"Conditional follow-up needs a fresh, complete conversation sync with no unresolved moves and available queue capacity. You can still save your draft or schedule an ordinary reviewed send.",
					},
				};
	});
}
