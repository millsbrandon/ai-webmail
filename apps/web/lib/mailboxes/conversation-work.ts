import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversationState,
	conversations,
	conversationWork,
	conversationWorkOperations,
	mailboxes,
	mailFolders,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, eq, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

export type WorkState = "needs_reply" | "waiting" | "clear";
export type WorkView = {
	conversationId: string;
	revision: string;
	canEdit: boolean;
	complete: boolean;
	counts: {
		needs_reply: number;
		waiting: number;
		clear: number;
		unset: number;
	};
	ownArmedFollowups: number;
	lastChangedAt: string | null;
	actors: Array<{ id: string; displayName: string }>;
};
class WorkConflict extends Error {}
export async function conversationWorkOperation(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	conversationId: string,
	change?: { id: string; revision: string; state: WorkState },
) {
	if (
		change &&
		(!/^[a-f0-9]{64}$/.test(change.revision) ||
			!["needs_reply", "waiting", "clear"].includes(change.state))
	)
		return { status: 400, data: {} };
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout = '5s'`);
			if (
				!(await getAccessibleMailbox(
					tx,
					actor,
					mailboxId,
					change ? "assign" : "read",
				))
			)
				return { status: 404, data: {} };
			await tx
				.select({ id: mailboxes.id })
				.from(mailboxes)
				.where(
					and(
						eq(mailboxes.organizationId, actor.organizationId),
						eq(mailboxes.id, mailboxId),
					),
				)
				.for(change ? "update" : "share");
			const access = await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				change ? "assign" : "read",
				true,
			);
			if (!access) return { status: 404, data: {} };
			if (change) {
				const [receipt] = await tx
					.select()
					.from(conversationWorkOperations)
					.where(eq(conversationWorkOperations.id, change.id));
				if (receipt)
					return receipt.organizationId === actor.organizationId &&
						receipt.mailboxId === mailboxId &&
						receipt.actorId === actor.userId &&
						receipt.requestedConversationId === conversationId &&
						receipt.revision === change.revision &&
						receipt.state === change.state
						? {
								status: 200,
								data: { applied: true, affectedCount: receipt.affectedCount },
							}
						: {
								status: 409,
								data: {
									error: "This operation ID belongs to a different change.",
								},
							};
			}
			const scoped = (t: {
				organizationId: AnyPgColumn;
				mailboxId: AnyPgColumn;
			}) =>
				and(
					eq(t.organizationId, actor.organizationId),
					eq(t.mailboxId, mailboxId),
				);
			let canonical = conversationId;
			const visited = new Set<string>();
			let group: typeof conversations.$inferSelect | undefined;
			for (let depth = 0; depth < 50; depth++) {
				if (visited.has(canonical))
					return {
						status: 409,
						data: { error: "Conversation routing needs review." },
					};
				visited.add(canonical);
				[group] = await tx
					.select()
					.from(conversations)
					.where(and(scoped(conversations), eq(conversations.id, canonical)));
				if (!group) return { status: 404, data: {} };
				if (!group.mergedIntoId) break;
				canonical = group.mergedIntoId;
			}
			if (!group || group.mergedIntoId)
				return {
					status: 409,
					data: { error: "Conversation routing needs review." },
				};
			const members = await tx
				.select({
					id: conversationMessages.id,
					state: conversationWork.state,
					version: conversationWork.version,
					actorId: conversationWork.actorId,
					updatedAt: conversationWork.updatedAt,
					displayName: users.displayName,
				})
				.from(conversationMessages)
				.leftJoin(
					conversationWork,
					and(
						scoped(conversationWork),
						eq(conversationWork.logicalMessageId, conversationMessages.id),
					),
				)
				.leftJoin(users, eq(users.id, conversationWork.actorId))
				.where(
					and(
						scoped(conversationMessages),
						eq(conversationMessages.conversationId, canonical),
					),
				)
				.orderBy(conversationMessages.id)
				.limit(1001);
			if (!members.length) return { status: 404, data: {} };
			if (members.length > 1000)
				return {
					status: 422,
					data: {
						error:
							"This conversation exceeds the 1,000-message work-state limit. No work state was changed.",
					},
				};
			const [visible] = await tx
				.select({ id: conversationCopies.messageId })
				.from(conversationCopies)
				.innerJoin(
					conversationMessages,
					and(
						scoped(conversationMessages),
						eq(conversationMessages.id, conversationCopies.logicalMessageId),
					),
				)
				.where(
					and(
						scoped(conversationCopies),
						eq(conversationMessages.conversationId, canonical),
					),
				)
				.limit(1);
			if (!visible) return { status: 404, data: {} };
			const revision = createHash("sha256")
				.update(
					JSON.stringify([
						canonical,
						group.revision,
						members.map((m) => [m.id, m.state, m.version]),
					]),
				)
				.digest("hex");
			if (change) {
				if (change.revision !== revision)
					return {
						status: 409,
						data: {
							error:
								"Conversation or work state changed. Refresh and review before applying.",
						},
					};
				const [receipt] = await tx
					.insert(conversationWorkOperations)
					.values({
						id: change.id,
						organizationId: actor.organizationId,
						mailboxId,
						actorId: actor.userId,
						requestedConversationId: conversationId,
						revision: change.revision,
						state: change.state,
						affectedCount: members.length,
						canonicalConversationId: canonical,
						snapshot: members.map((m) => ({
							logicalId: m.id,
							previousState: m.state,
							previousVersion: m.version,
							resultingVersion: (m.version ?? 0) + 1,
						})),
					})
					.onConflictDoNothing()
					.returning({ id: conversationWorkOperations.id });
				if (!receipt) throw new WorkConflict();
				await tx
					.insert(conversationWork)
					.values(
						members.map((m) => ({
							organizationId: actor.organizationId,
							mailboxId,
							logicalMessageId: m.id,
							state: change.state,
							version: 1,
							actorId: actor.userId,
						})),
					)
					.onConflictDoUpdate({
						target: [
							conversationWork.organizationId,
							conversationWork.mailboxId,
							conversationWork.logicalMessageId,
						],
						set: {
							state: change.state,
							version: sql`${conversationWork.version}+1`,
							actorId: actor.userId,
							updatedAt: sql`clock_timestamp()`,
						},
					});
				return {
					status: 200,
					data: { applied: true, affectedCount: members.length },
				};
			}
			const [grouping] = await tx
				.select()
				.from(conversationState)
				.where(scoped(conversationState));
			const folders = await tx
				.select({ path: mailFolders.path, revision: mailFolders.revision })
				.from(mailFolders)
				.where(scoped(mailFolders))
				.limit(1001);
			const known = new Map(
				grouping?.folderRevisions.map((f) => [f.path, f.revision]) ?? [],
			);
			const clock = await tx.execute<{ now: Date }>(
				sql`select clock_timestamp() as now`,
			);
			const now = new Date(clock.rows[0].now).getTime();
			const complete =
				!!grouping &&
				grouping.status === "complete" &&
				grouping.checkedAt.getTime() <= now &&
				now - grouping.checkedAt.getTime() <= 90000 &&
				folders.length > 0 &&
				folders.length <= 1000 &&
				known.size === folders.length &&
				folders.every((f) => known.get(f.path) === f.revision);
			const counts = { needs_reply: 0, waiting: 0, clear: 0, unset: 0 };
			let lastChangedAt: Date | null = null;
			for (const member of members) {
				counts[member.state ?? "unset"]++;
				if (
					member.updatedAt &&
					(!lastChangedAt || member.updatedAt > lastChangedAt)
				)
					lastChangedAt = member.updatedAt;
			}
			const [armed] = await tx
				.select({ count: sql<number>`count(*)::int` })
				.from(outbox)
				.where(
					and(
						scoped(outbox),
						eq(outbox.userId, actor.userId),
						eq(outbox.state, "waiting"),
						sql`${outbox.followupCondition}->>'conversationId'=${canonical}`,
					),
				);
			const data: WorkView = {
				conversationId: canonical,
				revision,
				canEdit: access.capabilities.includes("assign"),
				complete,
				counts,
				ownArmedFollowups: armed.count,
				lastChangedAt: lastChangedAt?.toISOString() ?? null,
				actors: [
					...new Map(
						members.flatMap((m) =>
							m.actorId && m.displayName
								? [
										[
											m.actorId,
											{ id: m.actorId, displayName: m.displayName },
										] as const,
									]
								: [],
						),
					).values(),
				],
			};
			return { status: 200, data };
		});
	} catch (error) {
		if (error instanceof WorkConflict)
			return {
				status: 409,
				data: { error: "The operation conflicted. Retry the same request." },
			};
		throw error;
	}
}
