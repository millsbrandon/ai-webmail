import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversationState,
	conversations,
	mailFolders,
	mailMessages,
	readMarks,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, eq, sql } from "drizzle-orm";

export type ConversationRow = {
	logicalId: string;
	messageId: string;
	subject: string;
	sender: string;
	receivedAt: string;
	unread: boolean;
	attachmentCount: number;
	copyCount: number;
	copies: Array<{ id: string; path: string; unread: boolean }>;
};
export type ConversationView = {
	canManage: boolean;
	conversationId: string | null;
	revision: string;
	sealed: boolean;
	readiness: "pending" | "complete" | "limited" | "ambiguous";
	total: number;
	offset: number;
	nextOffset: number | null;
	rows: ConversationRow[];
};
export function conversationRevision(
	revision: number,
	folders: readonly { path: string; revision: number }[],
) {
	return createHash("sha256")
		.update(JSON.stringify([revision, folders]))
		.digest("hex");
}
/** One authorized snapshot, paged by logical message; bodies remain lazy/scoped. */
export function readConversation(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	query: {
		sourceId?: string;
		conversationId?: string;
		offset?: number;
		revision?: string;
	},
) {
	const offset = query.offset ?? 0;
	if (
		!Number.isSafeInteger(offset) ||
		offset < 0 ||
		offset > 10000 ||
		Boolean(query.sourceId) === Boolean(query.conversationId)
	)
		return Promise.resolve({ status: 400, data: {} });
	return db.transaction(
		async (tx) => {
			await tx.execute(sql`set local statement_timeout = '3s'`);
			const mailbox = await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				"read",
				true,
			);
			if (!mailbox) return { status: 404, data: {} };
			const [state] = await tx
				.select()
				.from(conversationState)
				.where(
					and(
						eq(conversationState.organizationId, actor.organizationId),
						eq(conversationState.mailboxId, mailboxId),
					),
				);
			const folders = await tx
				.select({ path: mailFolders.path, revision: mailFolders.revision })
				.from(mailFolders)
				.where(
					and(
						eq(mailFolders.organizationId, actor.organizationId),
						eq(mailFolders.mailboxId, mailboxId),
					),
				)
				.orderBy(mailFolders.path);
			const known = new Map(
				(state?.folderRevisions ?? []).map((folder) => [
					folder.path,
					folder.revision,
				]),
			);
			const fresh =
				state &&
				Date.now() - state.checkedAt.getTime() < 180000 &&
				known.size === folders.length &&
				folders.every((folder) => known.get(folder.path) === folder.revision);
			const revision = conversationRevision(state?.revision ?? 0, folders);
			if (offset > 0 && query.revision !== revision)
				return {
					status: 409,
					data: {
						error:
							"Conversation changed. Refresh before loading more messages.",
					},
				};
			const empty: ConversationView = {
				conversationId: null,
				canManage: mailbox.capabilities.includes("manage_conversations"),
				revision,
				sealed: false,
				readiness: "pending",
				total: 0,
				offset: 0,
				nextOffset: null,
				rows: [],
			};
			let conversationId = query.conversationId;
			if (query.sourceId) {
				const [source] = await tx
					.select({
						id: mailMessages.id,
						conversationId: conversationMessages.conversationId,
					})
					.from(mailMessages)
					.leftJoin(
						conversationCopies,
						and(
							eq(conversationCopies.messageId, mailMessages.id),
							eq(conversationCopies.organizationId, actor.organizationId),
							eq(conversationCopies.mailboxId, mailboxId),
						),
					)
					.leftJoin(
						conversationMessages,
						and(
							eq(conversationMessages.id, conversationCopies.logicalMessageId),
							eq(conversationMessages.organizationId, actor.organizationId),
							eq(conversationMessages.mailboxId, mailboxId),
						),
					)
					.where(
						and(
							eq(mailMessages.id, query.sourceId),
							eq(mailMessages.organizationId, actor.organizationId),
							eq(mailMessages.mailboxId, mailboxId),
						),
					);
				if (!source) return { status: 404, data: { missingMessage: true } };
				if (!source.conversationId) return { status: 200, data: empty };
				conversationId = source.conversationId;
			}
			const visited = new Set<string>();
			let sealed = false;
			for (let depth = 0; depth < 20; depth++) {
				if (!conversationId || visited.has(conversationId))
					return {
						status: 409,
						data: { error: "Conversation unavailable. Refresh to try again." },
					};
				visited.add(conversationId);
				const [group] = await tx
					.select()
					.from(conversations)
					.where(
						and(
							eq(conversations.id, conversationId),
							eq(conversations.organizationId, actor.organizationId),
							eq(conversations.mailboxId, mailboxId),
						),
					);
				if (!group) return { status: 404, data: {} };
				if (group.mergedIntoId) {
					conversationId = group.mergedIntoId;
					continue;
				}
				sealed = group.sealed;
				break;
			}
			if (!conversationId || visited.size >= 20)
				return { status: 409, data: {} };
			const result = await tx.execute<{
				total: number;
				rows: ConversationRow[];
			}>(sql`
			with grouped as (
			 select cm.id as logical_id, min(m.received_at) as received_at,
			 count(*)::int as copy_count,
			 bool_or(coalesce(r.unread,not(m.flags ? '\\seen'))) as unread
			 from ${conversationMessages} cm
			 join ${conversationCopies} c on c.logical_message_id=cm.id and c.organization_id=cm.organization_id and c.mailbox_id=cm.mailbox_id
			 join ${mailMessages} m on m.id=c.message_id and m.organization_id=c.organization_id and m.mailbox_id=c.mailbox_id
			 left join ${readMarks} r on r.message_id=m.id and r.user_id=${actor.userId}
			 where cm.organization_id=${actor.organizationId} and cm.mailbox_id=${mailboxId} and cm.conversation_id=${conversationId}
			 group by cm.id
			), page as (
			 select * from grouped order by received_at desc,logical_id desc limit 50 offset ${offset}
			)
			select (select count(*)::int from grouped) as total,
			coalesce(jsonb_agg(jsonb_build_object(
			 'logicalId',p.logical_id,'messageId',representative.id,'subject',representative.subject,
			 'sender',representative.sender,'receivedAt',p.received_at,'unread',p.unread,
			 'attachmentCount',representative.attachment_count,'copyCount',p.copy_count,'copies',copies.items
			) order by p.received_at desc,p.logical_id desc),'[]'::jsonb) as rows
			from page p
			cross join lateral (
			 select m.id,m.subject,m.sender,m.attachment_count from ${conversationCopies} c
			 join ${mailMessages} m on m.id=c.message_id and m.organization_id=c.organization_id and m.mailbox_id=c.mailbox_id
			 where c.organization_id=${actor.organizationId} and c.mailbox_id=${mailboxId} and c.logical_message_id=p.logical_id
			 order by (m.id=${query.sourceId ?? null}::uuid) desc nulls last,m.received_at,m.id limit 1
			) representative
			cross join lateral (
			 select jsonb_agg(jsonb_build_object('id',item.id,'path',item.path,'unread',item.unread) order by item.path,item.id) as items from (
			  select m.id,m.path,coalesce(r.unread,not(m.flags ? '\\seen')) as unread from ${conversationCopies} c
			  join ${mailMessages} m on m.id=c.message_id and m.organization_id=c.organization_id and m.mailbox_id=c.mailbox_id
			  left join ${readMarks} r on r.message_id=m.id and r.user_id=${actor.userId}
			  where c.organization_id=${actor.organizationId} and c.mailbox_id=${mailboxId} and c.logical_message_id=p.logical_id
			  order by (m.id=${query.sourceId ?? null}::uuid) desc nulls last,m.path,m.id limit 20
			 ) item
			) copies
		`);
			const page = result.rows[0];
			const data: ConversationView = {
				canManage: mailbox.capabilities.includes("manage_conversations"),
				conversationId,
				revision,
				sealed,
				readiness: fresh ? state.status : "pending",
				total: page.total,
				offset,
				nextOffset:
					offset + page.rows.length < page.total
						? offset + page.rows.length
						: null,
				rows: page.rows,
			};
			return { status: 200, data };
		},
		{ isolationLevel: "repeatable read" },
	);
}
