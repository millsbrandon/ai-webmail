import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailFolders,
	mailMoves,
	messageAssignments,
	messageLabels,
	mailMessages as messages,
	organizationMemberships,
	readMarks,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	listAccessibleMailboxes,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, asc, desc, eq, sql } from "drizzle-orm";

export async function inboxCatalog(db: WebmailDatabase, userId: string) {
	const orgs = await db
		.select({ organizationId: organizationMemberships.organizationId })
		.from(organizationMemberships)
		.where(eq(organizationMemberships.userId, userId));
	const result = [];
	for (const { organizationId } of orgs) {
		for (const { id, address, capabilities } of await listAccessibleMailboxes(
			db,
			{
				organizationId,
				userId,
			},
		))
			result.push({
				id,
				organizationId,
				address,
				canSend: capabilities.includes("send"),
			});
	}
	return result;
}

type Query =
	| {
			kind: "list";
			query: string;
			unreadOnly: boolean;
			assignedToMe?: boolean;
			starredOnly?: boolean;
			labelId?: string;
			offset: number;
			path?: string;
	  }
	| { kind: "folders" }
	| { kind: "detail"; id: string }
	| { kind: "attachment"; id: string; index: number }
	| { kind: "mark"; id: string; unread: boolean };
export function queryInbox(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	query: Query,
) {
	return db.transaction(
		async (tx) => {
			const mailbox = await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				"read",
				true,
			);
			if (!mailbox) return null;
			const scope = and(
				eq(messages.organizationId, actor.organizationId),
				eq(messages.mailboxId, mailboxId),
			);
			if (query.kind === "folders") {
				const folders = await tx
					.select({
						path: mailFolders.path,
						lastSuccess: mailFolders.lastSuccess,
					})
					.from(mailFolders)
					.where(
						and(
							eq(mailFolders.organizationId, actor.organizationId),
							eq(mailFolders.mailboxId, mailboxId),
						),
					)
					.orderBy(asc(mailFolders.path));
				return { folders };
			}
			const personal = and(
				eq(readMarks.userId, actor.userId),
				eq(readMarks.messageId, messages.id),
			);
			const unread = sql<boolean>`coalesce(${readMarks.unread},not (${messages.flags} ? ${"\\seen"}))`;
			const starred = sql<boolean>`${messages.flags} ? ${"\\flagged"}`;
			const fields = {
				id: messages.id,
				sender: messages.sender,
				subject: messages.subject,
				receivedAt: messages.receivedAt,
				attachmentCount: messages.attachmentCount,
				moveState: sql<
					string | null
				>`(select ${mailMoves.state} from ${mailMoves} where ${mailMoves.organizationId}=${actor.organizationId} and ${mailMoves.mailboxId}=${mailboxId} and ${mailMoves.messageId}=${messages.id} and ${mailMoves.state} in ('queued','submitting','reconcile','unknown') order by ${mailMoves.createdAt} desc, ${mailMoves.id} desc limit 1)`,
				unread,
				starred,
			};
			if (query.kind === "mark") {
				const [row] = await tx
					.select({ id: messages.id })
					.from(messages)
					.where(and(scope, eq(messages.id, query.id)))
					.for("share");
				if (!row) return { missingMessage: true };
				await tx
					.insert(readMarks)
					.values({
						userId: actor.userId,
						messageId: row.id,
						unread: query.unread,
					})
					.onConflictDoUpdate({
						target: [readMarks.messageId, readMarks.userId],
						set: { unread: query.unread },
					});
				return { unread: query.unread };
			}
			if (query.kind === "attachment") {
				const [row] = await tx
					.select({ attachments: messages.attachments })
					.from(messages)
					.where(and(scope, eq(messages.id, query.id)));
				return !row
					? { missingMessage: true }
					: row.attachments[query.index]
						? { attachment: row.attachments[query.index] }
						: { missingAttachment: true };
			}
			if (query.kind === "detail") {
				const [message] = await tx
					.select({
						...fields,
						path: messages.path,
						body: messages.body,
						truncated: messages.truncated,
						attachments: sql<
							Array<{ name: string; size: number; type: string }>
						>`coalesce((select jsonb_agg(item - 'data') from jsonb_array_elements(${messages.attachments}) item),'[]'::jsonb)`,
						recipients: sql<{
							from: string[];
							to: string[];
							cc: string[];
							replyTo: string[];
							complete: boolean;
						}>`jsonb_build_object('from',coalesce(${messages.replyHeaders}->'from','[]'::jsonb),'to',coalesce(${messages.replyHeaders}->'to','[]'::jsonb),'cc',coalesce(${messages.replyHeaders}->'cc','[]'::jsonb),'replyTo',coalesce(${messages.replyHeaders}->'replyTo','[]'::jsonb),'complete',coalesce((${messages.replyHeaders}->>'addressesComplete')::boolean,false))`,
					})
					.from(messages)
					.leftJoin(readMarks, personal)
					.where(and(scope, eq(messages.id, query.id)));
				return message
					? {
							message: {
								...message,
								attachments: message.attachments,
							},
						}
					: { message: null };
			}
			const terms = query.query
				.toLowerCase()
				.trim()
				.split(/\s+/)
				.filter(Boolean);
			const filter = and(
				scope,
				eq(messages.path, query.path ?? "INBOX"),
				query.unreadOnly ? unread : undefined,
				query.starredOnly ? starred : undefined,
				query.labelId
					? sql`exists (select 1 from ${messageLabels} where ${messageLabels.organizationId}=${actor.organizationId} and ${messageLabels.mailboxId}=${mailboxId} and ${messageLabels.messageId}=${messages.id} and ${messageLabels.labelId}=${query.labelId})`
					: undefined,
				query.assignedToMe
					? sql`exists (select 1 from ${messageAssignments} where ${messageAssignments.organizationId}=${actor.organizationId} and ${messageAssignments.mailboxId}=${mailboxId} and ${messageAssignments.messageId}=${messages.id} and ${messageAssignments.assigneeId}=${actor.userId})`
					: undefined,
				...terms.map(
					(term) =>
						sql`strpos(lower(concat_ws(' ',${messages.sender},${messages.subject},${messages.body})),${term})>0`,
				),
			);
			const [counts] = await tx
				.select({
					total: sql<number>`count(*)::int`,
					unread: sql<number>`(count(*) filter(where ${unread}))::int`,
				})
				.from(messages)
				.leftJoin(readMarks, personal)
				.where(filter);
			const rows = await tx
				.select(fields)
				.from(messages)
				.leftJoin(readMarks, personal)
				.where(filter)
				.orderBy(desc(messages.receivedAt), desc(messages.id))
				.offset(query.offset)
				.limit(50);
			return { rows, counts };
		},
		{ isolationLevel: "repeatable read" },
	);
}
