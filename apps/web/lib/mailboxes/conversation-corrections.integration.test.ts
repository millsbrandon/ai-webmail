import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	conversationCopies,
	conversationMessages,
	conversationState,
	conversations,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { reconcileConversations } from "@ai-webmail/domain/conversation-store";
import { and, eq, inArray } from "drizzle-orm";
import {
	type ConversationCorrection,
	conversationTargets,
	correctConversation,
} from "./conversation-corrections";
import { type ConversationView, readConversation } from "./conversations";

test("manual corrections fence scope/revisions, keep copies, audit once and survive reconciliation", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		ownerId = randomUUID();
	const scope = { organizationId, mailboxId },
		actor = { organizationId, userId };
	const address = "correction@example.test";
	const revisions = [
		{ path: "INBOX", revision: 1 },
		{ path: "Sent", revision: 1 },
	];
	const ids = Array.from({ length: 4 }, () => randomUUID());
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Correction fixture" });
		await db.insert(users).values(
			[userId, ownerId].map((id) => ({
				id,
				email: `${id}@example.test`,
				userHandle: randomUUID(),
				displayName: "Synthetic",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values([
			{ ...actor, role: "member" },
			{ organizationId, userId: ownerId, role: "owner" },
		]);
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address,
			displayName: "Synthetic",
		});
		await db
			.insert(mailboxMemberships)
			.values({ ...actor, mailboxId, role: "responder" });
		await db.insert(mailFolders).values(
			revisions.map((folder) => ({
				...scope,
				...folder,
				uidValidity: 1,
				uidNext: 10,
			})),
		);
		const content = (i: number): typeof mailMessages.$inferInsert => ({
			...scope,
			id: ids[i],
			path: i === 3 ? "Sent" : "INBOX",
			uidValidity: 1,
			uid: i + 1,
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: `Synthetic ${i}`,
			sender: "sender@example.test",
			receivedAt: new Date(),
			body: `body ${i}`,
			truncated: false,
			attachmentCount: 0,
			attachments: [],
			contentHash: createHash("sha256")
				.update(String(i === 3 ? 0 : i))
				.digest("hex"),
			replyHeaders: {
				messageId: `${i === 3 ? 0 : i}@example.test`,
				addressesComplete: true,
				from: ["sender@example.test"],
				to: [address],
				cc: [],
				replyTo: [],
				references: [],
				threadEvidence: {
					source: "mime",
					complete: true,
					invalid: false,
					truncated: false,
					messageId: `${i === 3 ? 0 : i}@example.test`,
					inReplyTo: i === 1 ? "0@example.test" : null,
					references: [],
				},
			},
		});
		await db.insert(mailMessages).values(ids.map((_, i) => content(i)));
		await reconcileConversations(db, scope, address, revisions);
		const view = async (sourceId = ids[0]) =>
			(await readConversation(db, actor, mailboxId, { sourceId }))
				.data as ConversationView;
		const first = await view();
		assert.equal(first.total, 2);
		const root = first.rows.find((row) => row.messageId === ids[0]);
		assert(root);
		assert.equal(root.copyCount, 2);
		const split: ConversationCorrection = {
			kind: "split",
			sourceId: first.conversationId as string,
			logicalId: root.logicalId,
			revision: first.revision,
			operationId: randomUUID(),
		};
		assert.equal(
			(await correctConversation(db, actor, mailboxId, split)).status,
			404,
		);
		assert.equal(
			(
				await correctConversation(
					db,
					{ organizationId, userId: ownerId },
					mailboxId,
					split,
				)
			).status,
			404,
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "manager" })
			.where(eq(mailboxMemberships.userId, userId));
		assert.equal(
			(await correctConversation(db, actor, randomUUID(), split)).status,
			404,
		);
		assert.equal(
			(
				await correctConversation(db, actor, mailboxId, {
					...split,
					logicalId: randomUUID(),
				})
			).status,
			422,
		);
		const candidates = await conversationTargets(
			db,
			actor,
			mailboxId,
			first.conversationId as string,
			"Synthetic 2",
		);
		assert.equal(candidates.status, 200);
		assert.equal((candidates.data as { targets: unknown[] }).targets.length, 1);
		assert.equal(
			(
				await conversationTargets(
					db,
					{ organizationId, userId: ownerId },
					mailboxId,
					first.conversationId as string,
					"",
				)
			).status,
			404,
		);
		assert.equal(
			(
				await conversationTargets(
					db,
					actor,
					mailboxId,
					first.conversationId as string,
					"Synthetic %",
				)
			).status,
			200,
		);
		const changed = await correctConversation(db, actor, mailboxId, split);
		assert.equal(changed.status, 200);
		const splitId = (changed.data as { conversationId: string }).conversationId;
		assert.notEqual(splitId, first.conversationId);
		assert.deepEqual(
			await correctConversation(db, actor, mailboxId, split),
			changed,
		);
		assert.equal(
			(
				await correctConversation(db, actor, mailboxId, {
					...split,
					logicalId: randomUUID(),
				})
			).status,
			409,
		);
		assert.equal(
			(
				await correctConversation(db, actor, mailboxId, {
					...split,
					operationId: randomUUID(),
				})
			).status,
			409,
		);
		assert.equal((await view()).total, 1);
		assert.equal((await view(ids[3])).conversationId, splitId);
		const [copyCount] = await db
			.select()
			.from(conversationMessages)
			.where(eq(conversationMessages.id, root.logicalId));
		assert.equal(copyCount.conversationId, splitId);
		assert.equal(
			(
				await db
					.select()
					.from(conversationCopies)
					.where(eq(conversationCopies.logicalMessageId, root.logicalId))
			).length,
			2,
		);
		await reconcileConversations(db, scope, address, revisions);
		assert.equal((await view()).conversationId, splitId);
		assert.notEqual((await view(ids[1])).conversationId, splitId);
		const sealed = await db
			.select()
			.from(conversations)
			.where(
				and(
					eq(conversations.mailboxId, mailboxId),
					inArray(conversations.id, [splitId, first.conversationId as string]),
				),
			);
		assert(sealed.every((row) => row.sealed));
		const olderAlias = randomUUID();
		await db
			.insert(conversations)
			.values({ id: olderAlias, ...scope, mergedIntoId: splitId });
		const beforeMerge = await view();
		const merge: ConversationCorrection = {
			kind: "merge",
			sourceId: splitId,
			targetId: first.conversationId as string,
			revision: beforeMerge.revision,
			operationId: randomUUID(),
		};
		const merged = await correctConversation(db, actor, mailboxId, merge);
		assert.equal(merged.status, 200);
		assert.deepEqual(
			await correctConversation(db, actor, mailboxId, merge),
			merged,
		);
		assert.equal((await view()).total, 2);
		assert.deepEqual(
			await correctConversation(db, actor, mailboxId, split),
			changed,
		);
		assert.equal((await view()).total, 2);
		const [redirected] = await db
			.select()
			.from(conversations)
			.where(eq(conversations.id, olderAlias));
		assert.equal(redirected.mergedIntoId, first.conversationId);
		const aliased = (
			await readConversation(db, actor, mailboxId, { conversationId: splitId })
		).data as ConversationView;
		assert.equal(aliased.conversationId, first.conversationId);
		await reconcileConversations(db, scope, address, revisions);
		assert.equal((await view()).total, 2);
		const current = await view();
		const raceBase = {
			kind: "split" as const,
			sourceId: current.conversationId as string,
			logicalId: root.logicalId,
			revision: current.revision,
		};
		const raced = await Promise.all(
			[randomUUID(), randomUUID()].map((operationId) =>
				correctConversation(db, actor, mailboxId, { ...raceBase, operationId }),
			),
		);
		assert.deepEqual(raced.map((r) => r.status).sort(), [200, 409]);
		const events = await db
			.select()
			.from(auditEvents)
			.where(eq(auditEvents.organizationId, organizationId));
		assert.equal(events.length, 3);
		assert(
			events.every(
				(row) =>
					!row.targetId.includes("body") && !row.targetId.includes(address),
			),
		);
		const beforeDrift = await view(ids[2]);
		await db
			.update(mailFolders)
			.set({ revision: 2 })
			.where(eq(mailFolders.mailboxId, mailboxId));
		assert.equal(
			(
				await correctConversation(db, actor, mailboxId, {
					kind: "merge",
					operationId: randomUUID(),
					sourceId: beforeDrift.conversationId as string,
					targetId: (await view()).conversationId as string,
					revision: beforeDrift.revision,
				})
			).status,
			409,
		);
		const blocker = await pool.connect();
		let pending: ReturnType<typeof correctConversation> | undefined;
		try {
			await blocker.query("begin");
			await blocker.query(
				"select id from app.mailboxes where id=$1 for update",
				[mailboxId],
			);
			pending = correctConversation(db, actor, mailboxId, merge);
			let waiting = false;
			for (let attempt = 0; attempt < 100; attempt++) {
				const result = await pool.query(
					'select 1 from pg_stat_activity where pid<>pg_backend_pid() and wait_event_type=\'Lock\' and query like \'select "id" from "app"."mailboxes"%\' ',
				);
				if (result.rowCount) {
					waiting = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert(waiting, "correction waits on mailbox serialization lock");
			await db
				.delete(mailboxMemberships)
				.where(eq(mailboxMemberships.userId, userId));
			await blocker.query("commit");
			assert.equal((await pending).status, 404);
		} finally {
			await blocker.query("rollback");
			blocker.release();
			if (pending) await pending;
		}

		assert.equal(
			(await correctConversation(db, actor, mailboxId, merge)).status,
			404,
		);
		assert(
			(
				await db
					.select()
					.from(conversationState)
					.where(eq(conversationState.mailboxId, mailboxId))
			)[0].revision > 1,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(inArray(users.id, [userId, ownerId]));
		await pool.end();
	}
});
