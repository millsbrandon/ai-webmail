import type { createDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	mailboxConnections,
	mailFolders,
	mailMessages,
	mailMoves,
} from "@ai-webmail/db/schema";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { PollAccount } from "./live-poll";
import { type MoveClient, moveMessage } from "./move-message";
import { withMailbox } from "./transport";

type Database = ReturnType<typeof createDatabase>;
type Connect = (
	account: PollAccount,
	operation: (client: MoveClient) => Promise<void>,
) => Promise<void>;

async function reconcileMove(
	database: Database,
	intent: typeof mailMoves.$inferSelect,
) {
	const scope = and(
		eq(mailMoves.organizationId, intent.organizationId),
		eq(mailMoves.mailboxId, intent.mailboxId),
		eq(mailMoves.id, intent.id),
		eq(mailMoves.state, "reconcile"),
	);
	try {
		await database.db.transaction(async (tx) => {
			if (
				intent.destinationUid === null ||
				intent.destinationUidValidity === null
			)
				throw Error("Missing confirmed mapping");
			const [folder] = await tx
				.select({ path: mailFolders.path })
				.from(mailFolders)
				.where(
					and(
						eq(mailFolders.organizationId, intent.organizationId),
						eq(mailFolders.mailboxId, intent.mailboxId),
						eq(mailFolders.path, intent.destination),
						eq(mailFolders.uidValidity, intent.destinationUidValidity),
					),
				)
				.for("share");
			if (!folder) throw Error("Destination identity changed");
			const moved = await tx
				.update(mailMessages)
				.set({
					path: intent.destination,
					uid: intent.destinationUid,
					uidValidity: intent.destinationUidValidity,
				})
				.where(
					and(
						eq(mailMessages.organizationId, intent.organizationId),
						eq(mailMessages.mailboxId, intent.mailboxId),
						eq(mailMessages.id, intent.messageId),
						eq(mailMessages.path, intent.source),
						eq(mailMessages.uid, intent.uid),
						eq(mailMessages.uidValidity, intent.uidValidity),
					),
				)
				.returning({ id: mailMessages.id });
			if (moved.length !== 1) throw Error("Source identity changed");

			await tx
				.update(mailFolders)
				.set({
					uidNext: sql`greatest(${mailFolders.uidNext},${intent.destinationUid + 1})`,
					revision: sql`${mailFolders.revision}+1`,
				})
				.where(
					and(
						eq(mailFolders.organizationId, intent.organizationId),
						eq(mailFolders.mailboxId, intent.mailboxId),
						eq(mailFolders.path, intent.destination),
					),
				);
			await tx
				.update(mailFolders)
				.set({ revision: sql`${mailFolders.revision}+1` })
				.where(
					and(
						eq(mailFolders.organizationId, intent.organizationId),
						eq(mailFolders.mailboxId, intent.mailboxId),
						eq(mailFolders.path, intent.source),
					),
				);
			await tx
				.update(mailMoves)
				.set({ state: "moved", reason: null, updatedAt: new Date() })
				.where(scope);
			await tx.insert(auditEvents).values({
				organizationId: intent.organizationId,
				actorUserId: intent.actorId,
				action: "message.moved",
				targetId: intent.id,
			});
			await tx
				.update(mailboxConnections)
				.set({ nextPollAt: new Date() })
				.where(
					and(
						eq(mailboxConnections.organizationId, intent.organizationId),
						eq(mailboxConnections.mailboxId, intent.mailboxId),
					),
				);
		});
	} catch {
		await database.db
			.update(mailMoves)
			.set({
				reason:
					"Provider move confirmed. Local identity conflict requires review; MOVE will not be repeated.",
				updatedAt: new Date(),
			})
			.where(scope);
	}
}

export async function moveNext(
	database: Database,
	account: PollAccount,
	connect: Connect = withMailbox,
) {
	const connection = await database.pool.connect();
	let locked = false;
	const scope = and(
		eq(mailMoves.organizationId, account.organizationId),
		eq(mailMoves.mailboxId, account.mailboxId),
	);
	try {
		locked = (
			await connection.query(
				"select pg_try_advisory_lock(hashtextextended($1,0)) as locked",
				[`mail-poll:${account.mailboxId}`],
			)
		).rows[0].locked;
		if (!locked) return;
		// Only this lock holder can submit a move. A prior submitting row survived a crash.
		await database.db
			.update(mailMoves)
			.set({
				state: "unknown",
				reason:
					"Worker stopped before confirmation. Review provider folders; do not repeat the move.",
				updatedAt: new Date(),
			})
			.where(and(scope, eq(mailMoves.state, "submitting")));

		const [confirmed] = await database.db
			.select()
			.from(mailMoves)
			.where(
				and(
					scope,
					eq(mailMoves.state, "reconcile"),
					lte(mailMoves.updatedAt, new Date(Date.now() - 15000)),
				),
			)
			.orderBy(asc(mailMoves.updatedAt))
			.limit(1);
		if (confirmed) await reconcileMove(database, confirmed);
		const [intent] = await database.db
			.select()
			.from(mailMoves)
			.where(and(scope, eq(mailMoves.state, "queued")))
			.orderBy(asc(mailMoves.createdAt), asc(mailMoves.id))
			.limit(1);
		if (!intent) return;
		try {
			await connect(account, async (client) => {
				const result = await moveMessage(
					client,
					{
						source: intent.source,
						destination: intent.destination,
						uid: intent.uid,
						uidValidity: intent.uidValidity,
					},
					async (destinationValidity) =>
						database.db.transaction(async (tx) => {
							const grant = await getAccessibleMailbox(
								tx,
								{
									organizationId: account.organizationId,
									userId: intent.actorId,
								},
								account.mailboxId,
								"delete",
								true,
							);
							if (!grant || grant.address !== account.user) return false;
							const [source] = await tx
								.select({ id: mailMessages.id })
								.from(mailMessages)
								.where(
									and(
										eq(mailMessages.organizationId, account.organizationId),
										eq(mailMessages.mailboxId, account.mailboxId),
										eq(mailMessages.id, intent.messageId),
										eq(mailMessages.path, intent.source),
										eq(mailMessages.uid, intent.uid),
										eq(mailMessages.uidValidity, intent.uidValidity),
									),
								)
								.for("share");
							const [destination] = await tx
								.select({ path: mailFolders.path })
								.from(mailFolders)
								.where(
									and(
										eq(mailFolders.organizationId, account.organizationId),
										eq(mailFolders.mailboxId, account.mailboxId),
										eq(mailFolders.path, intent.destination),
										eq(mailFolders.uidValidity, destinationValidity),
									),
								)
								.for("share");
							if (!source || !destination) return false;
							const claimed = await tx
								.update(mailMoves)
								.set({ state: "submitting", updatedAt: new Date() })
								.where(
									and(
										scope,
										eq(mailMoves.id, intent.id),
										eq(mailMoves.state, "queued"),
									),
								)
								.returning({ id: mailMoves.id });
							return claimed.length === 1;
						}),
				);
				if (result.state === "moved") {
					const [confirmed] = await database.db
						.update(mailMoves)
						.set({
							state: "reconcile",
							destinationUid: result.uid,
							destinationUidValidity: result.uidValidity,
							reason: "Provider move confirmed; local reconciliation pending.",
							updatedAt: new Date(),
						})
						.where(
							and(
								scope,
								eq(mailMoves.id, intent.id),
								eq(mailMoves.state, "submitting"),
							),
						)
						.returning();
					if (confirmed) await reconcileMove(database, confirmed);
				} else {
					const reason =
						result.state === "unknown"
							? "Provider confirmation unavailable. Review folders; this move will not be retried."
							: `Move stopped: ${result.state}. Refresh and review before another request.`;
					await database.db
						.update(mailMoves)
						.set({
							state:
								result.state === "unknown"
									? "unknown"
									: result.state === "cancelled"
										? "cancelled"
										: "failed",
							reason,
							updatedAt: new Date(),
						})
						.where(
							and(
								scope,
								eq(mailMoves.id, intent.id),
								inArray(mailMoves.state, ["queued", "submitting"]),
							),
						);
				}
			});
		} catch {
			const [current] = await database.db
				.select({ state: mailMoves.state })
				.from(mailMoves)
				.where(and(scope, eq(mailMoves.id, intent.id)));
			if (current?.state === "queued" || current?.state === "submitting")
				await database.db
					.update(mailMoves)
					.set({
						state: current.state === "submitting" ? "unknown" : "failed",
						reason:
							"Move confirmation unavailable. Check provider folders before another request.",
						updatedAt: new Date(),
					})
					.where(
						and(
							scope,
							eq(mailMoves.id, intent.id),
							eq(mailMoves.state, current.state),
						),
					);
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
