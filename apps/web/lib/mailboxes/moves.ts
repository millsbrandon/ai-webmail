import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	mailFolders,
	mailMessages,
	mailMoves,
	moveRecoveries,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, desc, eq, sql } from "drizzle-orm";

type Operation =
	| { kind: "moves"; messageId?: string }
	| { kind: "queue_move"; id: string; messageId: string; destination: string }
	| { kind: "cancel_move"; id: string };
export function moveOperation(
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
			operation.kind === "moves" ? "read" : "delete",
			true,
		);
		if (!box)
			return { status: 404, data: { error: "Mailbox moves unavailable." } };
		const scope = and(
			eq(mailMoves.organizationId, actor.organizationId),
			eq(mailMoves.mailboxId, mailboxId),
		);
		if (operation.kind === "moves") {
			const [owner] = await tx
				.select({ role: organizationMemberships.role })
				.from(organizationMemberships)
				.where(
					and(
						eq(organizationMemberships.organizationId, actor.organizationId),
						eq(organizationMemberships.userId, actor.userId),
						eq(organizationMemberships.role, "owner"),
					),
				);
			const recoveries = await tx
				.select({
					id: moveRecoveries.id,
					moveId: moveRecoveries.moveId,
					state: moveRecoveries.state,
					reason: moveRecoveries.reason,
				})
				.from(moveRecoveries)
				.innerJoin(mailMoves, eq(moveRecoveries.moveId, mailMoves.id))
				.where(
					and(
						scope,
						eq(moveRecoveries.organizationId, actor.organizationId),
						eq(moveRecoveries.mailboxId, mailboxId),
						operation.messageId
							? eq(mailMoves.messageId, operation.messageId)
							: undefined,
					),
				)
				.orderBy(desc(moveRecoveries.createdAt), desc(moveRecoveries.id))
				.limit(50);
			return {
				status: 200,
				data: {
					canMove: box.capabilities.includes("delete"),
					canRecover: !!owner && box.capabilities.includes("delete"),
					recoveries,
					moves: await tx
						.select({
							id: mailMoves.id,
							messageId: mailMoves.messageId,
							source: mailMoves.source,
							destination: mailMoves.destination,
							state: mailMoves.state,
							reason: mailMoves.reason,
							createdAt: mailMoves.createdAt,
							canCancel: sql<boolean>`${mailMoves.actorId}=${actor.userId} and ${mailMoves.state}='queued'`,
						})
						.from(mailMoves)
						.where(
							and(
								scope,
								operation.messageId
									? eq(mailMoves.messageId, operation.messageId)
									: undefined,
							),
						)
						.orderBy(desc(mailMoves.createdAt), desc(mailMoves.id))
						.limit(50),
				},
			};
		}
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtextextended(${`move-queue:${mailboxId}`},0))`,
		);
		const [prior] = await tx
			.select()
			.from(mailMoves)
			.where(eq(mailMoves.id, operation.id));
		if (operation.kind === "cancel_move") {
			if (
				!prior ||
				prior.organizationId !== actor.organizationId ||
				prior.mailboxId !== mailboxId ||
				prior.actorId !== actor.userId
			)
				return { status: 404, data: { error: "Move unavailable." } };
			if (prior.state === "cancelled")
				return { status: 200, data: { saved: true } };
			const cancelled = await tx
				.update(mailMoves)
				.set({ state: "cancelled", updatedAt: new Date() })
				.where(
					and(
						scope,
						eq(mailMoves.id, operation.id),
						eq(mailMoves.state, "queued"),
					),
				)
				.returning({ id: mailMoves.id });
			return cancelled.length
				? { status: 200, data: { saved: true } }
				: {
						status: 409,
						data: {
							error:
								"Move has already started. Check its status before taking further action.",
						},
					};
		}
		if (prior)
			return prior.organizationId === actor.organizationId &&
				prior.mailboxId === mailboxId &&
				prior.actorId === actor.userId &&
				prior.messageId === operation.messageId &&
				prior.destination === operation.destination
				? { status: 200, data: { saved: true } }
				: {
						status: 409,
						data: { error: "This move request was already used." },
					};
		if (
			!operation.destination ||
			operation.destination.length > 1024 ||
			/[\r\n\0]/.test(operation.destination)
		)
			return {
				status: 400,
				data: { error: "Choose a valid destination folder." },
			};
		const [message] = await tx
			.select({
				id: mailMessages.id,
				path: mailMessages.path,
				contentHash: mailMessages.contentHash,
				size: mailMessages.size,
				uid: mailMessages.uid,
				uidValidity: mailMessages.uidValidity,
			})
			.from(mailMessages)
			.where(
				and(
					eq(mailMessages.id, operation.messageId),
					eq(mailMessages.organizationId, actor.organizationId),
					eq(mailMessages.mailboxId, mailboxId),
				),
			)
			.for("share");
		const [folder] = await tx
			.select({ path: mailFolders.path })
			.from(mailFolders)
			.where(
				and(
					eq(mailFolders.organizationId, actor.organizationId),
					eq(mailFolders.mailboxId, mailboxId),
					eq(mailFolders.path, operation.destination),
				),
			);
		if (!message || !folder || message.path === folder.path)
			return {
				status: 422,
				data: {
					error: "Message or destination unavailable. Refresh before moving.",
				},
			};
		if (
			!message.contentHash ||
			!/^[a-f0-9]{64}$/.test(message.contentHash) ||
			message.size < 1 ||
			message.size > 50 * 1024 * 1024
		)
			return {
				status: 422,
				data: {
					error: "Message content must finish syncing before it can be moved.",
				},
			};
		const [active] = await tx
			.select({ id: mailMoves.id })
			.from(mailMoves)
			.where(
				and(
					eq(mailMoves.organizationId, actor.organizationId),
					eq(mailMoves.mailboxId, mailboxId),
					eq(mailMoves.messageId, message.id),
					sql`${mailMoves.state} in ('queued','submitting','reconcile','unknown')`,
				),
			)
			.limit(1);
		if (active)
			return {
				status: 409,
				data: {
					error: "This message already has a pending or uncertain move.",
				},
			};
		const [count] = await tx
			.select({ n: sql<number>`count(*)::int` })
			.from(mailMoves)
			.where(
				and(
					eq(mailMoves.organizationId, actor.organizationId),
					eq(mailMoves.mailboxId, mailboxId),
					sql`${mailMoves.state} in ('queued','submitting','reconcile','unknown')`,
				),
			);
		if (count.n >= 100)
			return {
				status: 422,
				data: { error: "This mailbox has reached its pending move limit." },
			};
		await tx.insert(mailMoves).values({
			id: operation.id,
			organizationId: actor.organizationId,
			mailboxId,
			actorId: actor.userId,
			messageId: message.id,
			source: message.path,
			destination: folder.path,
			sourceContentHash: message.contentHash,
			sourceSize: message.size,
			uid: message.uid,
			uidValidity: message.uidValidity,
		});
		await tx.insert(auditEvents).values({
			organizationId: actor.organizationId,
			actorUserId: actor.userId,
			action: "message.move_requested",
			targetId: operation.id,
		});
		return { status: 200, data: { saved: true } };
	});
}
