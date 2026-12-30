import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversations,
	mailMessages,
	messageAssignments,
	messageLabels,
	readMarks,
} from "@ai-webmail/db/schema";
import { listReadableMailboxesForUser } from "@ai-webmail/domain/mailbox-access";
import { sql } from "drizzle-orm";

export type ConversationListQuery = {
	mailboxId?: string;
	allFolders: boolean;
	path: string;
	query: string;
	unreadOnly: boolean;
	starredOnly: boolean;
	assignedToMe: boolean;
	labelId?: string;
	offset: number;
};
export type ConversationListRow = {
	organizationId: string;
	mailboxId: string;
	address: string;
	conversationId: string | null;
	messageId: string;
	subject: string;
	sender: string;
	receivedAt: string;
	unread: boolean;
	starred: boolean;
	logicalMessageCount: number;
	matchingCopies: number;
};
export type ConversationList = {
	rows: ConversationListRow[];
	counts: { total: number; unread: number; pending: number };
	offset: number;
	nextOffset: number | null;
	mailboxCount: number;
	limited: boolean;
};
export function parseConversationListQuery(
	value: unknown,
): ConversationListQuery | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const {
		mailboxId,
		allFolders = false,
		path = "INBOX",
		query = "",
		unreadOnly = false,
		starredOnly = false,
		assignedToMe = false,
		labelId,
		offset = 0,
	} = value as Record<string, unknown>;
	const uuid = (id: unknown) =>
		typeof id === "string" &&
		/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
	if (
		(mailboxId !== undefined && !uuid(mailboxId)) ||
		(labelId !== undefined && (!uuid(labelId) || !mailboxId)) ||
		typeof allFolders !== "boolean" ||
		typeof unreadOnly !== "boolean" ||
		typeof starredOnly !== "boolean" ||
		typeof assignedToMe !== "boolean" ||
		typeof path !== "string" ||
		!path ||
		path.length > 1024 ||
		/[\r\n\0]/.test(path) ||
		typeof query !== "string" ||
		query.length > 200 ||
		query.includes("\0") ||
		query.trim().split(/\s+/).length > 20 ||
		typeof offset !== "number" ||
		!Number.isSafeInteger(offset) ||
		offset < 0 ||
		offset > 10000 ||
		offset % 50
	)
		return null;
	return {
		mailboxId: mailboxId as string | undefined,
		allFolders,
		path,
		query,
		unreadOnly,
		starredOnly,
		assignedToMe,
		labelId: labelId as string | undefined,
		offset,
	};
}
export function queryConversationList(
	db: WebmailDatabase,
	userId: string,
	input: unknown,
) {
	const query = parseConversationListQuery(input);
	if (!query) return Promise.resolve({ status: 400, data: {} });
	return db.transaction(
		async (tx) => {
			await tx.execute(sql`set local statement_timeout = '3s'`);
			let scopes = await listReadableMailboxesForUser(tx, userId, true);
			if (query.mailboxId) {
				scopes = scopes.filter((scope) => scope.id === query.mailboxId);
				if (!scopes.length) return { status: 404, data: {} };
			}
			if (scopes.length > 1000)
				return {
					status: 409,
					data: { error: "Choose one mailbox to narrow this view." },
				};
			const parameters = JSON.stringify(
				scopes.map((scope) => ({
					organization_id: scope.organizationId,
					mailbox_id: scope.id,
					address: scope.address,
				})),
			);
			const terms = query.query
				.toLowerCase()
				.trim()
				.split(/\s+/)
				.filter(Boolean);
			const result = await tx.execute<{
				rows: ConversationListRow[];
				total: number;
				unread: number;
				pending: number;
			}>(sql`
   with scopes as (
    select * from jsonb_to_recordset(${parameters}::jsonb) as s(organization_id uuid, mailbox_id uuid, address text)
   ), matching as materialized (
    select m.organization_id,m.mailbox_id,s.address,m.id,m.subject,m.sender,m.received_at,
     g.id as conversation_id,
     coalesce(cm.id,m.id) as logical_id,
     coalesce(g.id,m.id) as group_id,
     (g.id is null) as pending,
     coalesce(r.unread, not(m.flags ? '\\seen')) as unread,
     (m.flags ? '\\flagged') as starred
    from ${mailMessages} m
    join scopes s on s.organization_id=m.organization_id and s.mailbox_id=m.mailbox_id
    left join ${readMarks} r on r.message_id=m.id and r.user_id=${userId}
    left join ${conversationCopies} c on c.message_id=m.id and c.organization_id=m.organization_id and c.mailbox_id=m.mailbox_id
    left join ${conversationMessages} cm on cm.id=c.logical_message_id and cm.organization_id=c.organization_id and cm.mailbox_id=c.mailbox_id
    left join ${conversations} g on g.id=cm.conversation_id and g.organization_id=cm.organization_id and g.mailbox_id=cm.mailbox_id and g.merged_into_id is null
    where ${query.allFolders ? sql`true` : sql`m.path=${query.path}`}
     and ${query.unreadOnly ? sql`coalesce(r.unread,not(m.flags ? '\\seen'))` : sql`true`}
     and ${query.starredOnly ? sql`m.flags ? '\\flagged'` : sql`true`}
     and ${query.assignedToMe ? sql`exists(select 1 from ${messageAssignments} a where a.organization_id=m.organization_id and a.mailbox_id=m.mailbox_id and a.message_id=m.id and a.assignee_id=${userId})` : sql`true`}
     and ${query.labelId ? sql`exists(select 1 from ${messageLabels} l where l.organization_id=m.organization_id and l.mailbox_id=m.mailbox_id and l.message_id=m.id and l.label_id=${query.labelId})` : sql`true`}
     ${
				terms.length
					? sql`and ${sql.join(
							terms.map(
								(term) =>
									sql`strpos(lower(concat_ws(' ',m.sender,m.subject,m.body)),${term})>0`,
							),
							sql` and `,
						)}`
					: sql``
			}
   ), grouped as materialized (
    select organization_id,mailbox_id,group_id,pending, bool_or(unread) as unread,
     bool_or(starred) as starred,count(distinct logical_id)::int as logical_count,
     count(*)::int as copy_count,max(received_at) as received_at
    from matching group by organization_id,mailbox_id,group_id,pending
   ), page as (
    select * from grouped order by received_at desc,mailbox_id desc,group_id desc,pending limit 50 offset ${query.offset}
   )
   select (select count(*)::int from grouped) as total,
    (select count(*)::int from grouped where unread) as unread,
    (select count(*)::int from grouped where pending) as pending,
    coalesce(jsonb_agg(jsonb_build_object(
     'organizationId',p.organization_id,'mailboxId',p.mailbox_id,'address',representative.address,
     'conversationId',representative.conversation_id,'messageId',representative.id,
     'subject',representative.subject,'sender',representative.sender,'receivedAt',p.received_at,
     'unread',p.unread,'starred',p.starred,'logicalMessageCount',p.logical_count,'matchingCopies',p.copy_count
    ) order by p.received_at desc,p.mailbox_id desc,p.group_id desc,p.pending),'[]'::jsonb) as rows
   from page p cross join lateral (
    select * from matching m where m.organization_id=p.organization_id and m.mailbox_id=p.mailbox_id and m.group_id=p.group_id and m.pending=p.pending
    order by m.received_at desc,m.id desc limit 1
   ) representative
  `);
			const value = result.rows[0];
			const data: ConversationList = {
				rows: value.rows,
				counts: {
					total: value.total,
					unread: value.unread,
					pending: value.pending,
				},
				offset: query.offset,
				nextOffset:
					query.offset < 10000 && query.offset + value.rows.length < value.total
						? query.offset + value.rows.length
						: null,
				mailboxCount: scopes.length,
				limited: value.total > 10050,
			};
			return { status: 200, data };
		},
		{ isolationLevel: "repeatable read" },
	);
}
