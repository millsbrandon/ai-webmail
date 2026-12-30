import type { createDatabase, WebmailDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	mailMoves,
	moveRecoveries,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
	type Inspection,
	inspectMove,
	type MoveInspector,
} from "./inspect-move";
import type { PollAccount } from "./live-poll";
import { withMailbox } from "./transport";

type Database = ReturnType<typeof createDatabase>;
type Connect = (
	account: PollAccount,
	operation: (client: MoveInspector) => Promise<Inspection>,
) => Promise<Inspection>;
// Caller holds the same mailbox advisory lock as poll and move submission.
export async function recoverMove(
	database: Database,
	account: PollAccount,
	connect: Connect = withMailbox,
) {
	const scope = and(
		eq(moveRecoveries.organizationId, account.organizationId),
		eq(moveRecoveries.mailboxId, account.mailboxId),
	);
	await database.db
		.update(moveRecoveries)
		.set({ state: "queued" })
		.where(and(scope, eq(moveRecoveries.state, "checking")));
	const [request] = await database.db
		.select()
		.from(moveRecoveries)
		.where(and(scope, eq(moveRecoveries.state, "queued")))
		.orderBy(asc(moveRecoveries.createdAt), asc(moveRecoveries.id))
		.limit(1);
	if (!request) return;
	const requestScope = and(scope, eq(moveRecoveries.id, request.id));
	const intentScope = and(
		eq(mailMoves.organizationId, account.organizationId),
		eq(mailMoves.mailboxId, account.mailboxId),
		eq(mailMoves.id, request.moveId),
	);
	async function authorized(tx: WebmailDatabase) {
		const box = await getAccessibleMailbox(
			tx,
			{ organizationId: account.organizationId, userId: request.actorId },
			account.mailboxId,
			"delete",
			true,
		);
		const [owner] = await tx
			.select({ role: organizationMemberships.role })
			.from(organizationMemberships)
			.where(
				and(
					eq(organizationMemberships.organizationId, account.organizationId),
					eq(organizationMemberships.userId, request.actorId),
					eq(organizationMemberships.role, "owner"),
				),
			)
			.for("share");
		return !!box && box.address === account.user && !!owner;
	}
	const intent = await database.db.transaction(async (tx) => {
		if (!(await authorized(tx))) return;
		const [row] = await tx
			.select()
			.from(mailMoves)
			.where(
				and(intentScope, inArray(mailMoves.state, ["unknown", "reconcile"])),
			)
			.for("share");
		if (!row || (request.mode === "source" && row.state !== "unknown")) return;
		if (
			row.state === "reconcile" &&
			request.candidateUid !== row.destinationUid
		)
			return;
		await tx
			.update(moveRecoveries)
			.set({ state: "checking", updatedAt: new Date() })
			.where(requestScope);
		return row;
	});
	if (!intent) {
		await database.db
			.update(moveRecoveries)
			.set({
				state: "blocked",
				reason: "Current owner/mailbox access or move identity is unavailable.",
				updatedAt: new Date(),
			})
			.where(requestScope);
		return;
	}
	let result: Inspection;
	try {
		result = await connect(account, (client) =>
			inspectMove(
				client,
				intent,
				request.mode === "destination"
					? (request.candidateUid ?? 0)
					: undefined,
			),
		);
	} catch {
		result = {
			state: "blocked",
			reason: "Provider verification unavailable. No recovery change was made.",
		};
	}
	await database.db.transaction(async (tx) => {
		const allowed = await authorized(tx);
		const [current] = await tx
			.select()
			.from(mailMoves)
			.where(intentScope)
			.for("update");
		if (
			!allowed ||
			!current ||
			current.state !== intent.state ||
			current.destinationUid !== intent.destinationUid ||
			current.destinationUidValidity !== intent.destinationUidValidity
		)
			result = {
				state: "blocked",
				reason:
					"Access or move state changed during verification. Review again.",
			};
		if (result.state !== "blocked") {
			await tx
				.update(mailMoves)
				.set(
					result.state === "moved"
						? {
								state: "reconcile",
								destinationUid: result.uid,
								destinationUidValidity: result.uidValidity,
								reason:
									"Owner-selected copy verified; local reconciliation pending.",
								updatedAt: new Date(),
							}
						: {
								state: "failed",
								reason:
									"Read-only recovery verified the original copy and no matching new destination copy. No move was repeated.",
								updatedAt: new Date(),
							},
				)
				.where(intentScope);
			await tx.insert(auditEvents).values({
				organizationId: account.organizationId,
				actorUserId: request.actorId,
				action: "message.move_recovered",
				targetId: request.id,
			});
		}
		await tx
			.update(moveRecoveries)
			.set({
				state: result.state === "blocked" ? "blocked" : "resolved",
				reason:
					result.state === "blocked"
						? result.reason
						: result.state === "moved"
							? "Selected provider copy verified. Local reconciliation follows."
							: "Original provider copy verified. No move was repeated.",
				updatedAt: new Date(),
			})
			.where(requestScope);
	});
}
