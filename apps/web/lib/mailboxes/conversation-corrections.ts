import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	conversationCopies,
	conversationMessages,
	conversationState,
	conversations,
	mailboxes,
	mailFolders,
	mailMessages,
	outbox,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { conversationRevision } from "./conversations";

export type ConversationCorrection = {
	operationId: string;
	revision: string;
	sourceId: string;
} & (
	| { kind: "split"; logicalId: string }
	| { kind: "merge"; targetId: string }
);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
/** Metadata-only manual correction. The mailbox lock serializes worker/import changes. */
export function correctConversation(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	operation: ConversationCorrection,
) {
	if (
		!uuid.test(operation.operationId) ||
		!uuid.test(operation.sourceId) ||
		!/^[a-f0-9]{64}$/.test(operation.revision) ||
		(operation.kind !== "split" && operation.kind !== "merge") ||
		!uuid.test(
			operation.kind === "split" ? operation.logicalId : operation.targetId,
		)
	)
		return Promise.resolve({
			status: 400,
			data: { error: "Invalid conversation correction." },
		});
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout = '5s'`);
		if (
			!(await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				"manage_conversations",
			))
		)
			return {
				status: 404,
				data: { error: "Conversation management unavailable." },
			};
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
			!(await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				"manage_conversations",
				true,
			))
		)
			return {
				status: 404,
				data: { error: "Conversation management unavailable." },
			};
		const scoped = (table: {
			organizationId: AnyPgColumn;
			mailboxId: AnyPgColumn;
		}) =>
			and(
				eq(table.organizationId, actor.organizationId),
				eq(table.mailboxId, mailboxId),
			);
		const request = JSON.stringify({
			mailboxId,
			kind: operation.kind,
			sourceId: operation.sourceId,
			selection:
				operation.kind === "split" ? operation.logicalId : operation.targetId,
			revision: operation.revision,
		});
		const [previous] = await tx
			.select()
			.from(auditEvents)
			.where(eq(auditEvents.id, operation.operationId));
		if (previous) {
			if (
				previous.actorUserId !== actor.userId ||
				previous.organizationId !== actor.organizationId ||
				previous.action !== "conversation.corrected"
			)
				return {
					status: 409,
					data: { error: "Operation identifier already used." },
				};
			const saved = JSON.parse(previous.targetId) as {
				request: string;
				conversationId: string;
			};
			return saved.request === request
				? { status: 200, data: { conversationId: saved.conversationId } }
				: {
						status: 409,
						data: { error: "Operation identifier already used." },
					};
		}
		const [state] = await tx
			.select()
			.from(conversationState)
			.where(scoped(conversationState));
		const folders = await tx
			.select({ path: mailFolders.path, revision: mailFolders.revision })
			.from(mailFolders)
			.where(scoped(mailFolders))
			.orderBy(mailFolders.path);
		if (
			!state ||
			conversationRevision(state.revision, folders) !== operation.revision
		)
			return {
				status: 409,
				data: { error: "Conversation changed. Refresh before correcting it." },
			};
		const ids =
			operation.kind === "merge"
				? [operation.sourceId, operation.targetId]
				: [operation.sourceId];
		const groups = await tx
			.select()
			.from(conversations)
			.where(
				and(
					scoped(conversations),
					inArray(conversations.id, ids),
					isNull(conversations.mergedIntoId),
				),
			);
		if (groups.length !== ids.length || new Set(ids).size !== ids.length)
			return {
				status: 404,
				data: { error: "Conversation unavailable. Refresh and try again." },
			};
		const [size] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(conversationMessages)
			.where(
				and(
					scoped(conversationMessages),
					inArray(conversationMessages.conversationId, ids),
				),
			);
		if (size.count > 10000)
			return {
				status: 422,
				data: {
					error: "This conversation exceeds the manual correction limit.",
				},
			};
		let resultId: string;
		if (operation.kind === "split") {
			const [member] = await tx
				.select({ id: conversationMessages.id })
				.from(conversationMessages)
				.where(
					and(
						scoped(conversationMessages),
						eq(conversationMessages.conversationId, operation.sourceId),
						eq(conversationMessages.id, operation.logicalId),
					),
				);
			if (!member || size.count < 2)
				return {
					status: 422,
					data: {
						error:
							"Select a message from a conversation with at least two messages.",
					},
				};
			resultId = randomUUID();
			await tx.insert(conversations).values({
				id: resultId,
				organizationId: actor.organizationId,
				mailboxId,
				sealed: true,
			});
			await tx
				.update(conversationMessages)
				.set({ conversationId: resultId })
				.where(
					and(
						scoped(conversationMessages),
						eq(conversationMessages.id, member.id),
					),
				);
			await tx
				.update(conversations)
				.set({ sealed: true, revision: sql`${conversations.revision}+1` })
				.where(
					and(scoped(conversations), eq(conversations.id, operation.sourceId)),
				);
		} else {
			resultId = operation.targetId;
			await tx
				.update(conversationMessages)
				.set({ conversationId: resultId })
				.where(
					and(
						scoped(conversationMessages),
						eq(conversationMessages.conversationId, operation.sourceId),
					),
				);
			await tx
				.update(conversations)
				.set({
					mergedIntoId: resultId,
					revision: sql`${conversations.revision}+1`,
				})
				.where(
					and(
						scoped(conversations),
						or(
							eq(conversations.id, operation.sourceId),
							eq(conversations.mergedIntoId, operation.sourceId),
						),
					),
				);
			await tx
				.update(conversations)
				.set({ sealed: true, revision: sql`${conversations.revision}+1` })
				.where(and(scoped(conversations), eq(conversations.id, resultId)));
		}
		await tx
			.update(conversationState)
			.set({
				revision: sql`${conversationState.revision}+1`,
				status: "pending",
			})
			.where(scoped(conversationState));
		await tx
			.update(outbox)
			.set({ state: "cancelled", followupReason: "conversation_changed" })
			.where(
				and(
					scoped(outbox),
					eq(outbox.state, "waiting"),
					inArray(
						sql<string>`${outbox.followupCondition}->>'conversationId'`,
						ids,
					),
				),
			);

		await tx.insert(auditEvents).values({
			id: operation.operationId,
			actorUserId: actor.userId,
			organizationId: actor.organizationId,
			action: "conversation.corrected",
			targetId: JSON.stringify({ request, conversationId: resultId }),
		});
		return { status: 200, data: { conversationId: resultId } };
	});
}

export function conversationTargets(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	sourceId: string,
	search: string,
) {
	if (!uuid.test(sourceId) || search.length > 120 || search.includes("\0"))
		return Promise.resolve({
			status: 400,
			data: { error: "Use a shorter subject search." },
		});
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout = '3s'`);
		if (
			!(await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				"manage_conversations",
				true,
			))
		)
			return {
				status: 404,
				data: { error: "Conversation management unavailable." },
			};
		const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
		const result = await tx.execute<{
			id: string;
			subject: string;
			sender: string;
			receivedAt: string;
		}>(sql`
            select * from (
                select distinct on (g.id) g.id,m.subject,m.sender,m.received_at as "receivedAt"
                from ${conversations} g
                join ${conversationMessages} l on l.conversation_id=g.id and l.organization_id=g.organization_id and l.mailbox_id=g.mailbox_id
                join ${conversationCopies} c on c.logical_message_id=l.id and c.organization_id=l.organization_id and c.mailbox_id=l.mailbox_id
                join ${mailMessages} m on m.id=c.message_id and m.organization_id=c.organization_id and m.mailbox_id=c.mailbox_id
                where g.organization_id=${actor.organizationId} and g.mailbox_id=${mailboxId} and g.merged_into_id is null and g.id<>${sourceId}::uuid
                and m.subject ilike ${pattern}
                order by g.id,m.received_at desc,m.id
            ) candidates order by "receivedAt" desc,id limit 51
        `);
		return {
			status: 200,
			data: {
				targets: result.rows.slice(0, 50),
				more: result.rows.length > 50,
			},
		};
	});
}
