import type { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	mailboxConnections,
} from "@ai-webmail/db/schema";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, eq, inArray, lte, or, sql } from "drizzle-orm";
import { appendDraftCopy, type DraftAppendClient } from "./append-draft";
import {
	beginDraftAppend,
	beginDraftRetirement,
	completeDraftAppend,
	completeDraftRetirement,
	recordDraftAppend,
} from "./draft-ledger";
import { draftRetireClient } from "./draft-retire-client";
import type { PollAccount } from "./live-poll";
import {
	type DraftRetireClient,
	inspectDraftCopy,
	retireDraftCopy,
} from "./retire-draft";
import { withMailbox } from "./transport";

type Database = ReturnType<typeof createDatabase>;
export type DraftWorkerClient = {
	append: DraftAppendClient;
	retirement: DraftRetireClient;
};
type Connect = (
	account: PollAccount,
	operation: (client: DraftWorkerClient) => Promise<void>,
) => Promise<void>;
const connectProvider: Connect = (account, operation) =>
	withMailbox(account, (client) =>
		operation({ append: client, retirement: draftRetireClient(client) }),
	);

// Processes at most one already registered attempt. Registration, explicit folder
// mapping and production activation are separate. No work means no connection.
export async function draftMirrorNext(
	database: Database,
	account: PollAccount,
	connect: Connect = connectProvider,
	now = new Date(),
) {
	const connection = await database.pool.connect();
	let locked = false;
	const scope = and(
		eq(attempts.organizationId, account.organizationId),
		eq(attempts.mailboxId, account.mailboxId),
		sql`exists(select 1 from app.draft_mirror_heads h where h.organization_id=${attempts.organizationId} and h.mailbox_id=${attempts.mailboxId} and h.draft_id=${attempts.draftId} and h.detached_at is null)`,
	);
	try {
		locked = (
			await connection.query(
				"select pg_try_advisory_lock(hashtextextended($1,0)) as locked",
				[`mail-poll:${account.mailboxId}`],
			)
		).rows[0].locked;
		if (!locked) return;
		const [setting] = await database.db
			.select({ path: mailboxConnections.draftMirrorPath })
			.from(mailboxConnections)
			.where(
				and(
					eq(mailboxConnections.organizationId, account.organizationId),
					eq(mailboxConnections.mailboxId, account.mailboxId),
					eq(mailboxConnections.draftMirrorEnabled, true),
				),
			);
		if (!setting?.path) return;

		// With the exclusive session lock, surviving submitting work belongs to a
		// stopped worker. Never assume that the provider failed to perform the write.
		await database.db
			.update(attempts)
			.set({
				state: "unknown",
				reason:
					"Worker stopped before confirmation. Provider operation will not be repeated.",
				updatedAt: now,
			})
			.where(and(scope, eq(attempts.state, "submitting")));
		const [job] = await database.db
			.select()
			.from(attempts)
			.where(
				and(
					scope,
					lte(attempts.dueAt, now),
					or(
						inArray(attempts.state, ["queued", "verification_pending"]),
						and(eq(attempts.kind, "retire"), eq(attempts.state, "unknown")),
					),
				),
			)
			.orderBy(attempts.dueAt, attempts.id)
			.limit(1);
		if (!job) return;
		const key = and(scope, eq(attempts.id, job.id));
		const dueAt = new Date(now.getTime() + 60000);
		// Reserve the next observation time before connecting, including offline failure.
		await database.db
			.update(attempts)
			.set({ dueAt })
			.where(and(key, eq(attempts.state, job.state)));
		const grant = await getAccessibleMailbox(
			database.db,
			{ organizationId: account.organizationId, userId: job.actorId },
			account.mailboxId,
			job.state === "queued" ? "compose" : "read",
		);
		if (
			!grant ||
			grant.address !== account.user ||
			job.mailboxAddress !== account.user ||
			job.path !== setting.path
		) {
			await database.db
				.update(attempts)
				.set({
					...(job.state === "queued" ? { state: "cancelled" as const } : {}),
					reason: "Current mailbox access or account identity is unavailable.",
					dueAt: new Date(now.getTime() + 600000),
					updatedAt: now,
				})
				.where(and(key, eq(attempts.state, job.state)));
			return;
		}
		try {
			await connect(account, async (client) => {
				if (job.state !== "queued") {
					const copy =
						job.kind === "append" ? job.acknowledged : job.targetCopy;
					if (!copy) return;
					const observation = await inspectDraftCopy(client.retirement, copy);
					if (job.kind === "append" && observation.state === "matching")
						await completeDraftAppend(database.db, account, job.id, copy);
					else if (job.kind === "retire" && observation.state === "missing")
						await completeDraftRetirement(database.db, account, job.id, copy);
					else if (
						observation.state === "conflict" ||
						(job.kind === "append" && observation.state === "missing")
					)
						await database.db
							.update(attempts)
							.set({
								state: "conflict",
								reason:
									"Provider draft differs or is missing. Manual review required; no write repeated.",
								updatedAt: now,
							})
							.where(and(key, eq(attempts.state, job.state)));
					return;
				}
				if (job.kind === "append") {
					if (!job.raw) throw Error("Missing immutable snapshot");
					const result = await appendDraftCopy(
						client.append,
						job.path,
						job.raw,
						job.targetCopy ?? undefined,
						(snapshot) => beginDraftAppend(database.db, account, job, snapshot),
						async (copy) => {
							if (
								!(await recordDraftAppend(database.db, account, job.id, copy))
							)
								throw Error("Receipt not recorded");
						},
					);
					if (
						result.state === "appended" ||
						result.state === "verification_pending"
					) {
						// Retry a failed receipt checkpoint with the returned exact mapping, never
						// by submitting bytes again. A DB outage leaves restart-safe uncertainty.
						if (
							await recordDraftAppend(database.db, account, job.id, result.copy)
						) {
							if (result.state === "appended")
								await completeDraftAppend(
									database.db,
									account,
									job.id,
									result.copy,
								);
						}
					} else if (result.state === "unknown")
						await database.db
							.update(attempts)
							.set({
								state: "unknown",
								reason:
									"APPEND acceptance is unknown. Do not repeat; review provider copies.",
								updatedAt: now,
							})
							.where(and(key, eq(attempts.state, "submitting")));
					else if (result.state === "blocked") await blocked(result.reason);
				} else {
					if (!job.targetCopy) throw Error("Missing tracked target");
					const result = await retireDraftCopy(
						client.retirement,
						job.targetCopy,
						(copy) => beginDraftRetirement(database.db, account, job, copy),
					);
					if (result.state === "retired" || result.state === "missing")
						await completeDraftRetirement(
							database.db,
							account,
							job.id,
							job.targetCopy,
						);
					else if (result.state === "unknown")
						await database.db
							.update(attempts)
							.set({
								state: "unknown",
								reason:
									"Draft cleanup acceptance is unknown. Only read-only reconciliation is allowed.",
								updatedAt: now,
							})
							.where(and(key, eq(attempts.state, "submitting")));
					else if (result.state === "blocked") await blocked(result.reason);
				}
			});
		} catch {
			await database.db
				.update(attempts)
				.set({
					state: "unknown",
					reason:
						"Provider confirmation unavailable. The write will not be repeated.",
					updatedAt: now,
				})
				.where(and(key, eq(attempts.state, "submitting")));
			await database.db
				.update(attempts)
				.set({
					reason:
						"Provider unavailable. Unsubmitted work will be checked after the retry interval.",
					updatedAt: now,
				})
				.where(and(key, eq(attempts.state, "queued")));
		}
		async function blocked(reason: string) {
			const conflict = ["source_conflict", "conflict", "invalid"].includes(
				reason,
			);
			await database.db
				.update(attempts)
				.set({
					...(conflict
						? { state: "conflict" as const }
						: reason === "cancelled"
							? { state: "cancelled" as const }
							: {}),
					reason: conflict
						? "Provider draft identity conflicts with the tracked copy. Manual review required."
						: "Draft operation paused before submission. Check provider access and capability.",
					updatedAt: now,
				})
				.where(and(key, eq(attempts.state, "queued")));
			// A successful durable callback followed by a lost capability still has
			// submission evidence. Retain uncertainty conservatively for owner review.
			await database.db
				.update(attempts)
				.set({
					state: "unknown",
					reason:
						"Submission checkpoint exists but completion is unavailable. No automatic replay.",
					updatedAt: now,
				})
				.where(and(key, eq(attempts.state, "submitting")));
		}
	} finally {
		try {
			if (locked)
				await connection.query(
					"select pg_advisory_unlock(hashtextextended($1,0))",
					[`mail-poll:${account.mailboxId}`],
				);
		} finally {
			connection.release(true);
		}
	}
}
