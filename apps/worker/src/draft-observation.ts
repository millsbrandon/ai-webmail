import type { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	draftMirrorHeads as heads,
	mailboxConnections,
	mailboxes,
} from "@ai-webmail/db/schema";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, eq, isNull, lte, sql } from "drizzle-orm";
import type { PollAccount } from "./live-poll";
import {
	type DraftInspectClient,
	type DraftInspection,
	inspectDraftCopy,
} from "./retire-draft";
import { withMailbox } from "./transport";

type Connect = (
	account: PollAccount,
	operation: (client: DraftInspectClient) => Promise<void>,
) => Promise<void>;
const connectProvider: Connect = (account, operation) =>
	withMailbox(account, operation);
const noActive = sql`NOT EXISTS (SELECT 1 FROM app.draft_mirror_attempts active WHERE active.organization_id=${heads.organizationId} AND active.mailbox_id=${heads.mailboxId} AND active.draft_id=${heads.draftId} AND active.state IN ('queued','submitting','verification_pending','unknown','conflict'))`;

// One due exact-copy observation; read-only capability surface, shared mailbox lock.
// A successful check is evidence at an instant, not a cross-provider transaction.
export async function observeDraftCopy(
	database: ReturnType<typeof createDatabase>,
	account: PollAccount,
	connect: Connect = connectProvider,
	now = new Date(),
) {
	const connection = await database.pool.connect();
	let locked = false;
	try {
		locked = (
			await connection.query(
				"select pg_try_advisory_lock(hashtextextended($1,0)) as locked",
				[`mail-poll:${account.mailboxId}`],
			)
		).rows[0].locked;
		if (!locked) return;
		const scope = and(
			eq(heads.organizationId, account.organizationId),
			eq(heads.mailboxId, account.mailboxId),
		);
		const [candidate] = await database.db
			.select({ head: heads, attempt: attempts })
			.from(heads)
			.innerJoin(
				attempts,
				and(
					eq(attempts.organizationId, heads.organizationId),
					eq(attempts.mailboxId, heads.mailboxId),
					eq(attempts.draftId, heads.draftId),
					eq(attempts.version, heads.desiredVersion),
					eq(attempts.kind, "append"),
					eq(attempts.state, "completed"),
					eq(attempts.mailboxAddress, account.user),
				),
			)
			.innerJoin(
				mailboxConnections,
				and(
					eq(mailboxConnections.organizationId, heads.organizationId),
					eq(mailboxConnections.mailboxId, heads.mailboxId),
					eq(mailboxConnections.draftMirrorEnabled, true),
					eq(mailboxConnections.draftMirrorPath, heads.path),
				),
			)
			.innerJoin(
				mailboxes,
				and(
					eq(mailboxes.organizationId, heads.organizationId),
					eq(mailboxes.id, heads.mailboxId),
					eq(mailboxes.status, "active"),
					eq(mailboxes.address, account.user),
				),
			)
			.where(
				and(
					scope,
					eq(heads.desiredState, "present"),
					isNull(heads.detachedAt),
					isNull(heads.providerConflict),
					lte(heads.nextProviderCheckAt, now),
					noActive,
				),
			)
			.orderBy(heads.nextProviderCheckAt, heads.draftId)
			.limit(1);
		if (!candidate?.attempt.acknowledged) return;
		const { head, attempt } = candidate;
		const copy = candidate.attempt.acknowledged;
		const key = and(scope, eq(heads.draftId, head.draftId));
		// Reserve before connecting; unavailable/denied copies cannot starve later IDs.
		await database.db
			.update(heads)
			.set({ nextProviderCheckAt: new Date(now.getTime() + 60000) })
			.where(key);
		const actor = {
			organizationId: account.organizationId,
			userId: head.desiredActorId,
		};
		const grant = await getAccessibleMailbox(
			database.db,
			actor,
			account.mailboxId,
			"compose",
		);
		if (!grant || grant.address !== account.user) return;
		let result: DraftInspection = { state: "unavailable", reason: "transport" };
		try {
			await connect(account, async (client) => {
				result = await inspectDraftCopy(client, copy);
			});
		} catch {
			/* Preserve unavailable, never infer absence from a connection failure. */
		}
		await database.db.transaction(async (tx) => {
			const currentGrant = await getAccessibleMailbox(
				tx,
				actor,
				account.mailboxId,
				"compose",
				true,
			);
			if (!currentGrant || currentGrant.address !== account.user) return;
			const [current] = await tx.select().from(heads).where(key).for("update");
			if (
				!current ||
				current.detachedAt ||
				current.providerConflict ||
				current.desiredState !== "present" ||
				current.desiredVersion !== head.desiredVersion ||
				current.desiredActorId !== head.desiredActorId
			)
				return;
			const [stillCurrent] = await tx
				.select({ id: attempts.id })
				.from(attempts)
				.where(
					and(
						eq(attempts.id, attempt.id),
						eq(attempts.organizationId, account.organizationId),
						eq(attempts.mailboxId, account.mailboxId),
						eq(attempts.state, "completed"),
						sql`NOT EXISTS (SELECT 1 FROM app.draft_mirror_attempts active WHERE active.organization_id=${account.organizationId} AND active.mailbox_id=${account.mailboxId} AND active.draft_id=${head.draftId} AND active.state IN ('queued','submitting','verification_pending','unknown','conflict'))`,
					),
				);
			if (!stillCurrent) return;
			const conflict =
				result.state === "missing"
					? "missing"
					: result.state === "conflict"
						? "changed"
						: result.reason === "identity" || result.reason === "invalid"
							? "identity"
							: null;
			await tx
				.update(heads)
				.set({
					providerCheckedAt: now,
					providerCheckedAttemptId: attempt.id,
					providerCheckedVersion: head.desiredVersion,
					providerCheckState:
						result.state === "matching" ? "matching" : "unavailable",
					providerConflict: conflict,
				})
				.where(key);
		});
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
