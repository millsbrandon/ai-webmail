import type { createDatabase } from "@ai-webmail/db/client";
import { outbox } from "@ai-webmail/db/schema";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, eq, lte } from "drizzle-orm";
import type { PollAccount } from "./live-poll";
import { deliverMessage } from "./transport";
export async function sendNext(
	database: ReturnType<typeof createDatabase>,
	account: PollAccount,
) {
	await database.db
		.update(outbox)
		.set({ state: "delivery_unknown" })
		.where(
			and(
				eq(outbox.organizationId, account.organizationId),
				eq(outbox.mailboxId, account.mailboxId),
				eq(outbox.state, "submitting"),
				lte(outbox.createdAt, new Date(Date.now() - 300000)),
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
					lte(outbox.createdAt, new Date(Date.now() - 10000)),
				),
			)
			.orderBy(outbox.createdAt)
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
			.set({ state: "submitting" })
			.where(eq(outbox.id, r.id));
		return r;
	});
	if (!row) return;
	let state = "delivery_unknown";
	try {
		state = await deliverMessage(
			account,
			row.recipient,
			row.subject,
			row.body,
			row.id,
			row.attachments,
			undefined,
			row.replyHeaders,
		);
	} catch {}
	await database.db.update(outbox).set({ state }).where(eq(outbox.id, row.id));
}
