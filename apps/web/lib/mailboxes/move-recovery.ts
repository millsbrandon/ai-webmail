import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	mailMessages,
	mailMoves,
	moveRecoveries,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, asc, eq, gte, sql } from "drizzle-orm";

type Operation =
	| { kind: "move_candidates"; moveId: string }
	| {
			kind: "recover_move";
			id: string;
			moveId: string;
			mode: "source" | "destination";
			candidateId?: string;
	  };
export function recoveryOperation(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	operation: Operation,
) {
	return db.transaction(async (tx) => {
		const box = await getAccessibleMailbox(
			tx,
			actor,
			mailboxId,
			"delete",
			true,
		);
		const [owner] = await tx
			.select({ role: organizationMemberships.role })
			.from(organizationMemberships)
			.where(
				and(
					eq(organizationMemberships.organizationId, actor.organizationId),
					eq(organizationMemberships.userId, actor.userId),
					eq(organizationMemberships.role, "owner"),
				),
			)
			.for("share");
		if (!box || !owner)
			return { status: 404, data: { error: "Move recovery unavailable." } };
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtextextended(${`move-queue:${mailboxId}`},0))`,
		);
		const [intent] = await tx
			.select()
			.from(mailMoves)
			.where(
				and(
					eq(mailMoves.organizationId, actor.organizationId),
					eq(mailMoves.mailboxId, mailboxId),
					eq(mailMoves.id, operation.moveId),
				),
			)
			.for("share");
		if (!intent)
			return { status: 404, data: { error: "Move recovery unavailable." } };
		if (operation.kind === "recover_move") {
			const [prior] = await tx
				.select()
				.from(moveRecoveries)
				.where(eq(moveRecoveries.id, operation.id));
			if (prior)
				return prior.organizationId === actor.organizationId &&
					prior.mailboxId === mailboxId &&
					prior.actorId === actor.userId &&
					prior.moveId === operation.moveId &&
					prior.mode === operation.mode &&
					prior.candidateId === (operation.candidateId ?? null)
					? { status: 200, data: { saved: true } }
					: { status: 409, data: { error: "Recovery request already used." } };
		}
		if (!["unknown", "reconcile"].includes(intent.state))
			return {
				status: 409,
				data: {
					error: "This move no longer needs recovery. Refresh its status.",
				},
			};
		if (
			!intent.sourceContentHash ||
			intent.destinationUidValidity === null ||
			intent.destinationStartUidNext === null
		)
			return {
				status: 409,
				data: {
					error:
						"Original move evidence is incomplete. Operator review required.",
				},
			};
		const candidates = await tx
			.select({
				id: mailMessages.id,
				uid: mailMessages.uid,
				subject: mailMessages.subject,
				sender: mailMessages.sender,
				receivedAt: mailMessages.receivedAt,
			})
			.from(mailMessages)
			.where(
				and(
					eq(mailMessages.organizationId, actor.organizationId),
					eq(mailMessages.mailboxId, mailboxId),
					eq(mailMessages.path, intent.destination),
					eq(mailMessages.uidValidity, intent.destinationUidValidity),
					gte(mailMessages.uid, intent.destinationStartUidNext),
					eq(mailMessages.contentHash, intent.sourceContentHash),
					intent.state === "reconcile" && intent.destinationUid !== null
						? eq(mailMessages.uid, intent.destinationUid)
						: undefined,
				),
			)
			.orderBy(asc(mailMessages.uid))
			.limit(101);
		if (operation.kind === "move_candidates")
			return {
				status: 200,
				data: {
					candidates: candidates.slice(0, 100),
					limited: candidates.length > 100,
					canCheckSource: intent.state === "unknown",
				},
			};
		const candidate = candidates.find(
			(row) => row.id === operation.candidateId,
		);
		if (
			(operation.mode === "destination" && !candidate) ||
			(operation.mode === "source" &&
				(operation.candidateId !== undefined || intent.state !== "unknown"))
		)
			return {
				status: 422,
				data: {
					error:
						"Select a current matching copy or refresh the recovery options.",
				},
			};
		const [pending] = await tx
			.select({ id: moveRecoveries.id })
			.from(moveRecoveries)
			.where(
				and(
					eq(moveRecoveries.organizationId, actor.organizationId),
					eq(moveRecoveries.mailboxId, mailboxId),
					eq(moveRecoveries.moveId, intent.id),
					sql`${moveRecoveries.state} in ('queued','checking')`,
				),
			)
			.limit(1);
		if (pending)
			return {
				status: 409,
				data: { error: "A recovery check is already pending for this move." },
			};
		const [count] = await tx
			.select({ n: sql<number>`count(*)::int` })
			.from(moveRecoveries)
			.where(
				and(
					eq(moveRecoveries.organizationId, actor.organizationId),
					eq(moveRecoveries.mailboxId, mailboxId),
					sql`${moveRecoveries.createdAt}>now()-interval '1 hour'`,
				),
			);
		if (count.n >= 20)
			return {
				status: 429,
				data: { error: "Recovery check limit reached. Try again later." },
			};
		await tx.insert(moveRecoveries).values({
			id: operation.id,
			organizationId: actor.organizationId,
			mailboxId,
			moveId: intent.id,
			actorId: actor.userId,
			mode: operation.mode,
			candidateId: candidate?.id ?? null,
			candidateUid: candidate?.uid ?? null,
		});
		await tx.insert(auditEvents).values({
			organizationId: actor.organizationId,
			actorUserId: actor.userId,
			action: "message.move_recovery_requested",
			targetId: operation.id,
		});
		return { status: 200, data: { saved: true } };
	});
}
