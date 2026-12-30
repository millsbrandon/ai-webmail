import type { createDatabase } from "@ai-webmail/db/client";
import { mailboxConnections, mailboxes, outbox } from "@ai-webmail/db/schema";
import { evaluateFollowup } from "@ai-webmail/domain/followup-condition";
import {
	followupContext,
	followupObservation,
} from "@ai-webmail/domain/followup-store";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { PollAccount } from "./live-poll";
import { deliverMessage } from "./transport";
export async function sendNext(
	database: ReturnType<typeof createDatabase>,
	account: PollAccount,
	deliver: typeof deliverMessage = deliverMessage,
) {
	const scope = {
		organizationId: account.organizationId,
		mailboxId: account.mailboxId,
	};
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
		// Imports, corrections and conditional dispatch all lock mailbox before outbox.
		await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, account.organizationId),
					eq(mailboxes.id, account.mailboxId),
				),
			)
			.for("update");
		const candidates = await tx
			.select({
				id: outbox.id,
				userId: outbox.userId,
				condition: outbox.followupCondition,
				scheduledAt: outbox.scheduledAt,
			})
			.from(outbox)
			.where(
				and(
					eq(outbox.mailboxId, account.mailboxId),
					eq(outbox.organizationId, account.organizationId),
					inArray(outbox.state, ["queued", "waiting"]),
					sql`${outbox.createdAt} <= clock_timestamp() - interval '10 seconds'`,
					sql`(${outbox.scheduledAt} is null or ${outbox.scheduledAt} <= clock_timestamp())`,
				),
			)
			.orderBy(outbox.createdAt, outbox.id)
			.limit(101)
			.for("update", { skipLocked: true });
		let context: Awaited<ReturnType<typeof followupContext>> | undefined;
		for (const candidate of candidates) {
			const box = await getAccessibleMailbox(
				tx,
				{ organizationId: account.organizationId, userId: candidate.userId },
				account.mailboxId,
				"send",
				true,
			);
			if (!box || box.address !== account.user) {
				await tx
					.update(outbox)
					.set({
						state: "cancelled",
						...(candidate.condition
							? { followupReason: "access_changed" as const }
							: {}),
					})
					.where(eq(outbox.id, candidate.id));
				continue;
			}
			if (candidate.condition) {
				if (process.env.MAIL_CONVERSATIONS_ENABLED !== "true") {
					await tx
						.update(outbox)
						.set({ followupReason: "evidence_unavailable" })
						.where(eq(outbox.id, candidate.id));
					continue;
				}
				const [binding] = await tx
					.select({ credential: mailboxConnections.credential })
					.from(mailboxConnections)
					.where(
						and(
							eq(mailboxConnections.organizationId, scope.organizationId),
							eq(mailboxConnections.mailboxId, scope.mailboxId),
						),
					)
					.for("share");
				if (!account.credential || binding?.credential !== account.credential) {
					await tx
						.update(outbox)
						.set({ followupReason: "evidence_unavailable" })
						.where(eq(outbox.id, candidate.id));
					continue;
				}

				context ??= await followupContext(tx, scope);
				const observation = await followupObservation(
					tx,
					scope,
					candidate.condition,
					context,
				);
				const decision = evaluateFollowup({
					state: "queued",
					baseline: {
						...scope,
						...candidate.condition,
						dueAt: candidate.scheduledAt?.getTime() ?? NaN,
					},
					observation,
					authorized: true,
					accountMatches: true,
					now: context.now,
				});
				if (decision.action === "cancel") {
					await tx
						.update(outbox)
						.set({ state: "cancelled", followupReason: decision.reason })
						.where(eq(outbox.id, candidate.id));
					continue;
				}
				if (decision.action !== "ready") {
					await tx
						.update(outbox)
						.set({
							followupReason:
								decision.action === "hold" &&
								decision.reason === "awaiting_due_sync"
									? "awaiting_due_sync"
									: "evidence_unavailable",
						})
						.where(eq(outbox.id, candidate.id));
					continue;
				}
			}
			const [r] = await tx
				.update(outbox)
				.set({
					state: "submitting",
					submissionStartedAt: sql`clock_timestamp()`,
					followupReason: null,
				})
				.where(
					and(
						eq(outbox.id, candidate.id),
						eq(outbox.state, candidate.condition ? "waiting" : "queued"),
					),
				)
				.returning();
			return r;
		}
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
