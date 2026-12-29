import type { WebmailDatabase } from "@ai-webmail/db/client";
import { outbox } from "@ai-webmail/db/schema";
import { recipientLists } from "@ai-webmail/domain/mail-recipients";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, desc, eq } from "drizzle-orm";
export type SendAttachment = {
	name: string;
	type: string;
	data: string;
	size: number;
};
export function validAttachments(value: unknown): value is SendAttachment[] {
	if (!Array.isArray(value) || value.length > 20) return false;
	let total = 0;
	for (const a of value) {
		if (
			!a ||
			typeof a !== "object" ||
			typeof a.name !== "string" ||
			a.name.length < 1 ||
			a.name.length > 180 ||
			/[\r\n\0/\\]/.test(a.name) ||
			typeof a.type !== "string" ||
			!/^[-a-z0-9.+]+\/[-a-z0-9.+]+$/i.test(a.type) ||
			typeof a.data !== "string" ||
			!Number.isSafeInteger(a.size) ||
			a.size < 0 ||
			a.size > 25 * 1024 * 1024 ||
			a.data.length !== Math.ceil(a.size / 3) * 4 ||
			/[^A-Za-z0-9+/=]/.test(a.data)
		)
			return false;
		total += a.size;
		if (total > 25 * 1024 * 1024) return false;
		if (
			Buffer.from(a.data, "base64").length !== a.size ||
			Buffer.from(a.data, "base64").toString("base64") !== a.data
		)
			return false;
	}
	return true;
}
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
	if (!validSend(input)) return null;
	return db.transaction(async (tx) => {
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "send", true)))
			return null;
		await tx
			.insert(outbox)
			.values({
				id: input.id as string,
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
) {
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
				.set({ state: "cancelled" })
				.where(and(scope, eq(outbox.id, cancelId), eq(outbox.state, "queued")))
				.returning({ id: outbox.id });
			return { cancelled: !!cancelled };
		}
		const rows = await tx
			.select({
				id: outbox.id,
				recipient: outbox.recipient,
				subject: outbox.subject,
				state: outbox.state,
				deliveryResult: outbox.deliveryResult,
				createdAt: outbox.createdAt,
			})
			.from(outbox)
			.where(scope)
			.orderBy(desc(outbox.createdAt))
			.limit(50);
		return { rows };
	});
}
