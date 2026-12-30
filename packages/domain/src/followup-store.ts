import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversationState,
	conversations,
	type FollowupConditionEvidence,
	mailboxConnections,
	mailFolders,
	mailMoves,
	outbox,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
	evaluateFollowup,
	type FollowupObservation,
} from "./followup-condition";
import type { MailboxScope } from "./mail-reconciliation";

const scoped =
	(scope: MailboxScope) =>
	(table: { organizationId: AnyPgColumn; mailboxId: AnyPgColumn }) =>
		and(
			eq(table.organizationId, scope.organizationId),
			eq(table.mailboxId, scope.mailboxId),
		);
/** Caller holds the mailbox lock. No body, attachments or plaintext credentials are loaded.
 * The encrypted credential is fingerprinted here and never returned in the context. */
export async function followupContext(
	db: WebmailDatabase,
	scope: MailboxScope,
) {
	const where = scoped(scope);
	const clock = await db.execute<{ now: Date }>(
		sql`select clock_timestamp() as now`,
	);
	const now = new Date(clock.rows[0].now).getTime();
	const [state] = await db
		.select()
		.from(conversationState)
		.where(where(conversationState));
	const folders = await db
		.select({ path: mailFolders.path, revision: mailFolders.revision })
		.from(mailFolders)
		.where(where(mailFolders))
		.orderBy(mailFolders.path)
		.limit(1001);
	const known = new Map(
		state?.folderRevisions.map((f) => [f.path, f.revision]) ?? [],
	);
	const match =
		folders.length > 0 &&
		folders.length <= 1000 &&
		known.size === folders.length &&
		folders.every((f) => known.get(f.path) === f.revision);
	const [uncertainMove] = await db
		.select({ id: mailMoves.id })
		.from(mailMoves)
		.where(
			and(
				where(mailMoves),
				sql`${mailMoves.state} in ('submitting','unknown','reconcile')`,
			),
		)
		.limit(1);
	const complete =
		!uncertainMove &&
		!!state &&
		state.status === "complete" &&
		match &&
		state.checkedAt.getTime() <= now &&
		now - state.checkedAt.getTime() <= 90000;
	const [connection] = await db
		.select({
			started: mailboxConnections.conversationPollStartedAt,
			credential: mailboxConnections.credential,
			credentialHash: mailboxConnections.conversationPollCredentialHash,
			revision: mailboxConnections.conversationPollRevision,
			lastAttempt: mailboxConnections.lastAttemptAt,
			lastSuccess: mailboxConnections.lastSuccessAt,
			error: mailboxConnections.error,
		})
		.from(mailboxConnections)
		.where(where(mailboxConnections));
	const verifiedAt =
		complete &&
		connection?.started &&
		connection.error === null &&
		connection.credentialHash ===
			createHash("sha256").update(connection.credential).digest("hex") &&
		connection.revision === state.revision &&
		connection.lastAttempt?.getTime() === connection.started.getTime() &&
		connection.lastSuccess &&
		state.checkedAt >= connection.started &&
		state.checkedAt <= connection.lastSuccess
			? connection.started.getTime()
			: null;
	return { now, state, folders, complete, verifiedAt };
}
export async function followupObservation(
	db: WebmailDatabase,
	scope: MailboxScope,
	condition: FollowupConditionEvidence,
	context: Awaited<ReturnType<typeof followupContext>>,
	fromReconciliation = false,
): Promise<FollowupObservation | null> {
	if (!context.complete) return null;
	const where = scoped(scope);
	const [group] = await db
		.select({
			id: conversations.id,
			revision: conversations.revision,
			merged: conversations.mergedIntoId,
		})
		.from(conversations)
		.where(
			and(where(conversations), eq(conversations.id, condition.conversationId)),
		);
	const members = await db
		.select({ id: conversationMessages.id })
		.from(conversationMessages)
		.where(
			and(
				where(conversationMessages),
				eq(conversationMessages.conversationId, condition.conversationId),
			),
		)
		.orderBy(conversationMessages.id)
		.limit(1001);
	const [copies] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(conversationCopies)
		.where(
			and(
				where(conversationCopies),
				eq(conversationCopies.logicalMessageId, condition.sourceLogicalId),
			),
		);
	return {
		...scope,
		complete: true,
		folderRevisionsMatch: true,
		verifiedAt: fromReconciliation ? context.now : context.verifiedAt,
		conversationId: group?.merged ?? group?.id ?? null,
		conversationRevision: group?.revision ?? null,
		logicalIds: members.map((m) => m.id),
		sourceCopyCount: copies.count,
	};
}
/** Called inside successful reconciliation while its mailbox lock is still held. */
export async function cancelChangedFollowups(
	db: WebmailDatabase,
	scope: MailboxScope,
) {
	const context = await followupContext(db, scope);
	if (!context.complete) return;
	const rows = await db
		.select({
			id: outbox.id,
			condition: outbox.followupCondition,
			dueAt: outbox.scheduledAt,
		})
		.from(outbox)
		.where(
			and(
				scoped(scope)(outbox),
				eq(outbox.state, "waiting"),
				sql`${outbox.followupCondition} is not null`,
			),
		)
		.orderBy(outbox.id)
		.limit(100)
		.for("update");
	for (const row of rows) {
		if (!row.condition || !row.dueAt) continue;
		const observation = await followupObservation(
			db,
			scope,
			row.condition,
			context,
			true,
		);
		const decision = evaluateFollowup({
			state: "queued",
			baseline: { ...scope, ...row.condition, dueAt: row.dueAt.getTime() },
			observation,
			authorized: true,
			accountMatches: true,
			now: context.now,
		});
		if (decision.action === "cancel")
			await db
				.update(outbox)
				.set({ state: "cancelled", followupReason: decision.reason })
				.where(
					and(
						scoped(scope)(outbox),
						eq(outbox.id, row.id),
						eq(outbox.state, "waiting"),
					),
				);
	}
}
