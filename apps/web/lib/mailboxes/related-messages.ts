import type { WebmailDatabase } from "@ai-webmail/db/client";
import { mailMessages } from "@ai-webmail/db/schema";
import { wireMessageId } from "@ai-webmail/domain/mail-reply";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, asc, eq, or, sql } from "drizzle-orm";

const messageLimit = 50;
const keyLimit = 200;
const roundLimit = 4;
/** Bounded reference navigation, never subject-based or across mailbox grants. */
export function relatedMessages(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	sourceId: string,
) {
	return db.transaction(
		async (tx) => {
			await tx.execute(sql`set local statement_timeout = '3s'`);
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)))
				return { status: 404, data: {} };
			const scope = and(
				eq(mailMessages.organizationId, actor.organizationId),
				eq(mailMessages.mailboxId, mailboxId),
			);
			const fields = {
				id: mailMessages.id,
				path: mailMessages.path,
				sender: mailMessages.sender,
				subject: mailMessages.subject,
				receivedAt: mailMessages.receivedAt,
				headers: mailMessages.replyHeaders,
			};
			const [source] = await tx
				.select(fields)
				.from(mailMessages)
				.where(and(scope, eq(mailMessages.id, sourceId)));
			if (!source) return { status: 404, data: { missingMessage: true } };
			const rows = new Map([[source.id, source]]);
			const keys = new Set<string>();
			const searched = new Set<string>();
			let limited = false;
			function collect(row: typeof source) {
				for (const raw of [
					row.headers?.messageId,
					...(row.headers?.references ?? []),
				]) {
					const key = wireMessageId(raw);
					if (!key || keys.has(key)) continue;
					if (keys.size >= keyLimit) {
						limited = true;
						continue;
					}
					keys.add(key);
				}
			}
			collect(source);
			for (let round = 0; round < roundLimit; round++) {
				const frontier = [...keys].filter((key) => !searched.has(key));
				if (!frontier.length) break;
				for (const key of frontier) searched.add(key);
				const candidates = await tx
					.select(fields)
					.from(mailMessages)
					.where(
						and(
							scope,
							or(
								sql`${mailMessages.replyHeaders}->'messageId' ?| ARRAY[${sql.join(
									frontier.map((key) => sql`${key}`),
									sql`, `,
								)}]::text[]`,
								sql`${mailMessages.replyHeaders}->'references' ?| ARRAY[${sql.join(
									frontier.map((key) => sql`${key}`),
									sql`, `,
								)}]::text[]`,
							),
						),
					)
					.orderBy(asc(mailMessages.receivedAt), asc(mailMessages.id))
					.limit(messageLimit + 1);
				if (candidates.length > messageLimit) limited = true;
				for (const row of candidates) {
					if (!rows.has(row.id) && rows.size >= messageLimit) {
						limited = true;
						continue;
					}
					rows.set(row.id, row);
					collect(row);
				}
				if (limited) break;
			}
			if ([...keys].some((key) => !searched.has(key))) limited = true;
			return {
				status: 200,
				data: {
					rows: [...rows.values()]
						.sort(
							(a, b) =>
								a.receivedAt.getTime() - b.receivedAt.getTime() ||
								a.id.localeCompare(b.id),
						)
						.map(({ headers: _headers, ...row }) => row),
					limited,
					headersPending: !source.headers,
				},
			};
		},
		{ isolationLevel: "repeatable read" },
	);
}
