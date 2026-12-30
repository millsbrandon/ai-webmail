import type { createDatabase } from "@ai-webmail/db/client";
import { outbox } from "@ai-webmail/db/schema";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, eq, sql } from "drizzle-orm";
import type { PollAccount } from "./live-poll";
import { deliverMessage } from "./transport";
export async function sendNext(
	database: ReturnType<typeof createDatabase>,
	account: PollAccount,
	deliver: typeof deliverMessage = deliverMessage,
) {
	await database.db
		.update(outbox)
		.set({ state: "delivery_unknown" })
		.where(
			and(
				eq(outbox.organizationId, account.organizationId),
				eq(outbox.mailboxId, account.mailboxId),
				eq(outbox.state, "submitting"),
				sql`coalesce(${outbox.submissionStartedAt}, ${outbox.createdAt}) <= clock_timestamp() - interval '5 minutes'`,
			),
		);
	const row = await database.db.transaction(async (tx) => {
		const [r] = await tx
			.select()
			.from(outbox)
			.where(
				and(
					eq(outbox.mailboxId, account.mailboxId),
					eq(outbox.organizationId, account.organizationId),
					eq(outbox.state, "queued"),
					sql`${outbox.createdAt} <= clock_timestamp() - interval '10 seconds'`,
					sql`(${outbox.scheduledAt} is null or ${outbox.scheduledAt} <= clock_timestamp())`,
				),
			)
			.orderBy(outbox.createdAt, outbox.id)
			.limit(1)
			.for("update", { skipLocked: true });
		if (!r) return;
		const box = await getAccessibleMailbox(
			tx,
			{ organizationId: r.organizationId, userId: r.userId },
			r.mailboxId,
			"send",
			true,
		);
		if (!box || box.address !== account.user) {
			await tx
				.update(outbox)
				.set({ state: "cancelled" })
				.where(eq(outbox.id, r.id));
			return;
		}
		await tx
			.update(outbox)
			.set({ state: "submitting", submissionStartedAt: sql`clock_timestamp()` })
			.where(eq(outbox.id, r.id));
		return r;
	});
	if (!row) return;
	let state = "delivery_unknown";
	let deliveryResult: {
		accepted: string[];
		rejected: string[];
		sentCopySaved: boolean;
	} | null = null;
	try {
		const result = await deliver(
			account,
			row.recipient,
			row.subject,
			row.body,
			row.id,
			row.attachments,
			undefined,
			row.replyHeaders,
			{ cc: row.cc, bcc: row.bcc },
		);
		if (typeof result === "string") state = result;
		else {
			state = result.state;
			deliveryResult = {
				accepted: result.accepted,
				rejected: result.rejected,
				sentCopySaved: result.sentCopySaved,
			};
		}
	} catch {}
	await database.db
		.update(outbox)
		.set({ state, deliveryResult })
		.where(eq(outbox.id, row.id));
}
