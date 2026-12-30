import {
	type SendAttachment,
	validAttachments,
} from "@ai-webmail/domain/mail-draft";
import {
	newSendScheduleAllowed,
	parseSendSchedule,
} from "@ai-webmail/domain/send-schedule";

export {
	type SendAttachment,
	validAttachments,
} from "@ai-webmail/domain/mail-draft";

import type { WebmailDatabase } from "@ai-webmail/db/client";
import { outbox } from "@ai-webmail/db/schema";
import { recipientLists } from "@ai-webmail/domain/mail-recipients";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
export function validSend(v: Record<string, unknown>) {
	return (
		typeof v.id === "string" &&
		/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v.id) &&
		recipientLists(v.recipient, v.cc, v.bcc) !== null &&
		typeof v.subject === "string" &&
		v.subject.length <= 998 &&
		!/[\r\n\0]/.test(v.subject) &&
		typeof v.body === "string" &&
		v.body.length <= 100000 &&
		validAttachments(v.attachments ?? [])
	);
}
export async function queueSend(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: Record<string, unknown>,
) {
	const scheduledAt = parseSendSchedule(input.scheduledAt);
	if (
		!validSend(input) ||
		scheduledAt === undefined ||
		input.followup !== undefined
	)
		return null;
	return db.transaction(async (tx) => {
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "send", true)))
			return null;
		const [existing] = await tx
			.select({ id: outbox.id })
			.from(outbox)
			.where(
				and(
					eq(outbox.id, input.id as string),
					eq(outbox.organizationId, actor.organizationId),
					eq(outbox.mailboxId, mailboxId),
					eq(outbox.userId, actor.userId),
				),
			);
		const clock = await tx.execute<{ now: Date }>(
			sql`select clock_timestamp() as now`,
		);
		if (
			!existing &&
			!newSendScheduleAllowed(scheduledAt, new Date(clock.rows[0].now))
		)
			return null;
		await tx
			.insert(outbox)
			.values({
				id: input.id as string,
				scheduledAt,
				createdAt: sql`clock_timestamp()`,
				...actor,
				mailboxId,
				recipient: input.recipient as string,
				cc: (input.cc ?? "") as string,
				bcc: (input.bcc ?? "") as string,
				subject: input.subject as string,
				body: input.body as string,
				attachments: (input.attachments ?? []) as SendAttachment[],
			})
			.onConflictDoNothing();
		const [row] = await tx
			.select()
			.from(outbox)
			.where(
				and(
					eq(outbox.id, input.id as string),
					eq(outbox.userId, actor.userId),
					eq(outbox.mailboxId, mailboxId),
					eq(outbox.organizationId, actor.organizationId),
				),
			);
		if (
			!row ||
			row.scheduledAt?.getTime() !== scheduledAt?.getTime() ||
			row.recipient !== input.recipient ||
			row.cc !== (input.cc ?? "") ||
			row.bcc !== (input.bcc ?? "") ||
			row.subject !== input.subject ||
			row.body !== input.body ||
			row.attachments.length !==
				((input.attachments ?? []) as SendAttachment[]).length ||
			row.attachments.some((a, i) => {
				const b = ((input.attachments ?? []) as SendAttachment[])[i];
				return (
					!b ||
					a.name !== b.name ||
					a.type !== b.type ||
					a.size !== b.size ||
					a.data !== b.data
				);
			})
		)
			return null;
		return { id: row.id, state: row.state };
	});
}

export async function outgoing(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	cancelId?: string,
	beforeId?: unknown,
) {
	if (
		beforeId !== undefined &&
		(typeof beforeId !== "string" ||
			!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(beforeId))
	)
		return null;
	return db.transaction(async (tx) => {
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "send", true)))
			return null;
		const scope = and(
			eq(outbox.organizationId, actor.organizationId),
			eq(outbox.mailboxId, mailboxId),
			eq(outbox.userId, actor.userId),
		);
		if (cancelId) {
			const [cancelled] = await tx
				.update(outbox)
				.set({ state: "cancelled", followupReason: null })
				.where(
					and(
						scope,
						eq(outbox.id, cancelId),
						inArray(outbox.state, ["queued", "waiting"]),
					),
				)
				.returning({ id: outbox.id });
			if (cancelled) return { cancelled: true };
			const [alreadyCancelled] = await tx
				.select({ id: outbox.id })
				.from(outbox)
				.where(
					and(scope, eq(outbox.id, cancelId), eq(outbox.state, "cancelled")),
				);
			return { cancelled: !!alreadyCancelled };
		}
		if (beforeId) {
			const [cursor] = await tx
				.select({ id: outbox.id })
				.from(outbox)
				.where(and(scope, eq(outbox.id, beforeId as string)));
			if (!cursor) return null;
		}
		const rows = await tx
			.select({
				id: outbox.id,
				recipient: outbox.recipient,
				subject: outbox.subject,
				state: outbox.state,
				deliveryResult: outbox.deliveryResult,
				createdAt: outbox.createdAt,
				scheduledAt: outbox.scheduledAt,
				followup: sql<boolean>`${outbox.followupCondition} is not null`,
				followupReason: outbox.followupReason,
			})
			.from(outbox)
			.where(
				and(
					scope,
					beforeId
						? sql`(${outbox.createdAt}, ${outbox.id}) < (select cursor.created_at, cursor.id from app.outbox cursor where cursor.id = ${beforeId}::uuid)`
						: undefined,
				),
			)
			.orderBy(desc(outbox.createdAt), desc(outbox.id))
			.limit(51);
		return {
			rows: rows.slice(0, 50),
			next: rows.length > 50 ? rows[49].id : null,
		};
	});
}
