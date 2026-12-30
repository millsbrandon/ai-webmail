import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversationState,
	conversations,
	mailboxes,
	mailFolders,
	mailMessages,
	type ThreadHeaderEvidence,
} from "@ai-webmail/db/schema";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { planConversationMerges } from "./conversation-merges";
import { planConversations } from "./conversation-plan";
import type { MailboxScope } from "./mail-reconciliation";

type Status = "pending" | "complete" | "limited" | "ambiguous";
const limit = 10_000;
const batchSize = 100;
/** Worker-only reconciliation after a complete folder poll. No provider I/O.
 * Imports and manual corrections must take the same mailbox row lock.
 * Expected folder revisions fence the completed poll against intervening imports.
 */
export function reconcileConversations(
	db: WebmailDatabase,
	scope: MailboxScope,
	address: string,
	expected: readonly { path: string; revision: number }[],
) {
	if (
		!expected.length ||
		expected.length > 100 ||
		new Set(expected.map((folder) => folder.path)).size !== expected.length ||
		expected.some(
			(folder) =>
				!folder.path ||
				!Number.isSafeInteger(folder.revision) ||
				folder.revision < 1,
		)
	)
		throw Error("Invalid conversation folder snapshot");
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout = '5s'`);
		const [bound] = await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, scope.organizationId),
					eq(mailboxes.id, scope.mailboxId),
					eq(mailboxes.address, address),
					eq(mailboxes.status, "active"),
				),
			)
			.for("update");
		if (!bound) throw Error("Mailbox unavailable");
		const scoped = (table: {
			organizationId: AnyPgColumn;
			mailboxId: AnyPgColumn;
		}) =>
			and(
				eq(table.organizationId, scope.organizationId),
				eq(table.mailboxId, scope.mailboxId),
			);
		const folders = await tx
			.select({ path: mailFolders.path, revision: mailFolders.revision })
			.from(mailFolders)
			.where(scoped(mailFolders));
		const revisions = new Map(
			expected.map((folder) => [folder.path, folder.revision]),
		);
		if (
			folders.length !== expected.length ||
			folders.some((folder) => revisions.get(folder.path) !== folder.revision)
		)
			throw Error("Stale conversation folder snapshot");
		const [previous] = await tx
			.select()
			.from(conversationState)
			.where(scoped(conversationState));
		let changed = false;
		const finish = async (status: Status, inputDigest: string) => {
			const revision =
				(previous?.revision ?? 0) +
				(changed ||
				previous?.status !== status ||
				previous?.inputDigest !== inputDigest
					? 1
					: 0);
			await tx
				.insert(conversationState)
				.values({
					...scope,
					revision,
					status,
					inputDigest,
					checkedAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [
						conversationState.organizationId,
						conversationState.mailboxId,
					],
					set: { revision, status, inputDigest, checkedAt: new Date() },
				});
			return { status, revision };
		};
		// Check aggregate metadata size in PostgreSQL before materializing JSON.
		// A row-count cap alone permits hundreds of MiB of long References.
		const [activeSize] = await tx
			.select({
				count: sql<number>`count(*)::int`,
				bytes: sql<string>`coalesce(sum(octet_length((${mailMessages.replyHeaders}->'threadEvidence')::text)),0)::bigint`,
			})
			.from(mailMessages)
			.where(scoped(mailMessages));
		const [retainedSize] = await tx
			.select({
				count: sql<number>`count(*)::int`,
				bytes: sql<string>`coalesce(sum(octet_length(${conversationMessages.headerEvidence}::text)),0)::bigint`,
			})
			.from(conversationMessages)
			.where(scoped(conversationMessages));
		if (
			activeSize.count > limit ||
			retainedSize.count > limit ||
			BigInt(activeSize.bytes) + BigInt(retainedSize.bytes) > 8n * 1024n * 1024n
		)
			return finish("limited", previous?.inputDigest ?? "");

		const rows = await tx
			.select({
				id: mailMessages.id,
				contentHash: mailMessages.contentHash,
				size: mailMessages.size,
				evidence: sql<ThreadHeaderEvidence | null>`${mailMessages.replyHeaders}->'threadEvidence'`,
			})
			.from(mailMessages)
			.where(scoped(mailMessages))
			.orderBy(asc(mailMessages.id))
			.limit(limit + 1);
		const identities = await tx
			.select()
			.from(conversationMessages)
			.where(scoped(conversationMessages))
			.orderBy(asc(conversationMessages.id))
			.limit(limit + 1);
		const groups = await tx
			.select()
			.from(conversations)
			.where(scoped(conversations))
			.limit(limit * 2 + 1);
		if (
			rows.length > limit ||
			identities.length > limit ||
			groups.length > limit * 2
		)
			return finish("limited", previous?.inputDigest ?? "");
		const inputDigest = createHash("sha256")
			.update(JSON.stringify(rows))
			.digest("hex");
		const byContent = new Map(
			identities.map((row) => [`${row.contentHash}:${row.size}`, row]),
		);
		const missing = new Map<string, (typeof rows)[number]>();
		for (const row of rows) {
			if (
				row.contentHash &&
				/^[a-f0-9]{64}$/.test(row.contentHash) &&
				!byContent.has(`${row.contentHash}:${row.size}`)
			)
				missing.set(`${row.contentHash}:${row.size}`, row);
		}
		if (identities.length + missing.size > limit)
			return finish("limited", inputDigest);
		const additions = [...missing.values()].slice(0, batchSize).map((row) => ({
			...scope,
			id: randomUUID(),
			conversationId: randomUUID(),
			contentHash: row.contentHash as string,
			size: row.size,
			headerEvidence: row.evidence,
		}));
		if (additions.length) {
			const insertedGroups = await tx
				.insert(conversations)
				.values(additions.map((row) => ({ ...scope, id: row.conversationId })))
				.returning();
			groups.push(...insertedGroups);
			const inserted = await tx
				.insert(conversationMessages)
				.values(additions)
				.returning();
			for (const row of inserted) {
				identities.push(row);
				byContent.set(`${row.contentHash}:${row.size}`, row);
			}
			changed = true;
		}
		let upgrades = 0;
		for (const row of rows) {
			const identity = byContent.get(`${row.contentHash}:${row.size}`);
			if (
				!identity ||
				!row.evidence ||
				identity.headerEvidence?.complete ||
				upgrades >= batchSize
			)
				continue;
			if (identity.headerEvidence && !row.evidence.complete) continue;
			await tx
				.update(conversationMessages)
				.set({ headerEvidence: row.evidence })
				.where(
					and(
						scoped(conversationMessages),
						eq(conversationMessages.id, identity.id),
					),
				);
			identity.headerEvidence = row.evidence;
			upgrades++;
			changed = true;
		}
		const copies = await tx
			.select()
			.from(conversationCopies)
			.where(scoped(conversationCopies))
			.limit(limit + 1);
		if (copies.length > limit)
			throw Error("Conversation copy inventory exceeded bound");
		const copyMap = new Map(
			copies.map((copy) => [copy.messageId, copy.logicalMessageId]),
		);
		const copyUpdates = rows.flatMap((row) => {
			const identity = byContent.get(`${row.contentHash}:${row.size}`);
			return identity && copyMap.get(row.id) !== identity.id
				? [{ ...scope, messageId: row.id, logicalMessageId: identity.id }]
				: [];
		});
		for (let offset = 0; offset < copyUpdates.length; offset += 500) {
			await tx
				.insert(conversationCopies)
				.values(copyUpdates.slice(offset, offset + 500))
				.onConflictDoUpdate({
					target: conversationCopies.messageId,
					set: { logicalMessageId: sql`excluded.logical_message_id` },
				});
			changed = true;
		}
		if (
			rows.some(
				(row) =>
					!row.contentHash || !byContent.has(`${row.contentHash}:${row.size}`),
			)
		)
			return finish("pending", inputDigest);
		const plan = planConversations(scope, {
			...scope,
			revision: String(previous?.revision ?? 0),
			complete: true,
			separations: [],
			messages: identities.map((row) => ({
				...scope,
				id: row.id,
				contentHash: row.contentHash,
				size: row.size,
				headersComplete:
					row.headerEvidence?.complete === true &&
					!row.headerEvidence.invalid &&
					!row.headerEvidence.truncated,
				messageId: row.headerEvidence?.messageId ?? null,
				inReplyTo: row.headerEvidence?.inReplyTo ?? null,
				references: row.headerEvidence?.references ?? [],
			})),
		});
		if (plan.kind === "incomplete")
			return finish(
				plan.reason === "limit" ? "limited" : "pending",
				inputDigest,
			);
		const activeGroups = groups.filter((group) => group.mergedIntoId === null);
		const decision = planConversationMerges(
			activeGroups,
			identities,
			plan.components,
		);
		for (const merge of decision.merges) {
			await tx
				.update(conversationMessages)
				.set({ conversationId: merge.target })
				.where(
					and(
						scoped(conversationMessages),
						inArray(conversationMessages.conversationId, merge.sources),
					),
				);
			await tx
				.update(conversations)
				.set({
					mergedIntoId: merge.target,
					revision: sql`${conversations.revision}+1`,
				})
				.where(
					and(scoped(conversations), inArray(conversations.id, merge.sources)),
				);
			await tx
				.update(conversations)
				.set({ mergedIntoId: merge.target })
				.where(
					and(
						scoped(conversations),
						inArray(conversations.mergedIntoId, merge.sources),
					),
				);
			await tx
				.update(conversations)
				.set({ revision: sql`${conversations.revision}+1` })
				.where(and(scoped(conversations), eq(conversations.id, merge.target)));
			changed = true;
		}
		return finish(
			decision.ambiguous.length || plan.collidingMessageIds.length
				? "ambiguous"
				: "complete",
			inputDigest,
		);
	});
}
