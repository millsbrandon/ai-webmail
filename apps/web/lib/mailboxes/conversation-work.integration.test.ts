import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	conversationMessages,
	conversationState,
	conversationWork,
	conversationWorkOperations,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { reconcileConversations } from "@ai-webmail/domain/conversation-store";
import { eq, inArray } from "drizzle-orm";
import { correctConversation } from "./conversation-corrections";
import {
	type ConversationList,
	queryConversationList,
} from "./conversation-list";
import { conversationWorkOperation, type WorkView } from "./conversation-work";
import { type ConversationView, readConversation } from "./conversations";

test("manual work snapshots preserve split/merge history, scope retries and keep personal follow-up visibility", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		otherId = randomUUID();
	const actor = { organizationId, userId },
		scope = { organizationId, mailboxId };
	let uid = 0;
	const revisions = [{ path: "INBOX", revision: 1 }];
	const add = async (name: string, refs: string[] = []) => {
		const id = randomUUID();
		await db.insert(mailMessages).values({
			...scope,
			id,
			path: "INBOX",
			uidValidity: 1,
			uid: ++uid,
			contentHash: createHash("sha256").update(name).digest("hex"),
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: "Work fixture",
			sender: "sender@example.test",
			receivedAt: new Date(),
			body: "Synthetic",
			truncated: false,
			attachmentCount: 0,
			replyHeaders: {
				messageId: `${name}@example.test`,
				references: refs,
				replyTo: [],
				to: ["owned@example.test"],
				cc: [],
				threadEvidence: {
					source: "mime",
					complete: true,
					invalid: false,
					truncated: false,
					messageId: `${name}@example.test`,
					inReplyTo: refs.at(-1) ?? null,
					references: refs,
				},
			},
		});
		return id;
	};
	const cycle = () =>
		reconcileConversations(db, scope, "owned@example.test", revisions);
	const read = async (id: string, who = actor) => {
		const result = await conversationWorkOperation(db, who, mailboxId, id);
		assert.equal(result.status, 200);
		return result.data as WorkView;
	};
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Work fixture" });
		await db.insert(users).values(
			[userId, otherId].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Staff",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values(
			[userId, otherId].map((userId) => ({
				organizationId,
				userId,
				role: "member" as const,
			})),
		);
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "owned@example.test",
			displayName: "Fixture",
		});
		await db.insert(mailboxMemberships).values(
			[userId, otherId].map((userId) => ({
				...scope,
				userId,
				role: "manager" as const,
			})),
		);
		await db.insert(mailFolders).values({
			...scope,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 100,
			revision: 1,
		});
		const sourceId = await add("root");
		await add("reply", ["root@example.test"]);
		await cycle();
		const originalView = (
			await readConversation(db, actor, mailboxId, { sourceId })
		).data as ConversationView;
		const group = originalView.conversationId as string;
		let view = await read(group);
		assert.equal(view.counts.unset, 2);
		const change = {
			id: randomUUID(),
			revision: view.revision,
			state: "needs_reply" as const,
		};
		const simultaneous = await Promise.all([
			conversationWorkOperation(db, actor, mailboxId, group, change),
			conversationWorkOperation(db, actor, mailboxId, group, {
				...change,
				id: randomUUID(),
				state: "waiting",
			}),
		]);
		assert.equal(simultaneous.filter((r) => r.status === 200).length, 1);
		assert.equal(simultaneous.filter((r) => r.status === 409).length, 1);
		// Establish an exact known baseline after the concurrent winner.
		view = await read(group);
		const setNeeds = {
			id: randomUUID(),
			revision: view.revision,
			state: "needs_reply" as const,
		};
		assert.equal(
			(await conversationWorkOperation(db, actor, mailboxId, group, setNeeds))
				.status,
			200,
		);
		const [receiptBefore] = await db
			.select()
			.from(conversationWorkOperations)
			.where(eq(conversationWorkOperations.id, setNeeds.id));
		assert.equal(receiptBefore.canonicalConversationId, group);
		assert.equal(receiptBefore.snapshot.length, 2);
		assert.deepEqual(
			receiptBefore.snapshot.map((m) => m.logicalId).sort(),
			originalView.rows.map((m) => m.logicalId).sort(),
		);
		assert(
			receiptBefore.snapshot.every(
				(m) => m.previousVersion === 1 && m.resultingVersion === 2,
			),
		);
		view = await read(group);
		assert.equal(view.counts.needs_reply, 2);
		assert.equal(view.actors[0].id, userId);
		const split = {
			kind: "split" as const,
			operationId: randomUUID(),
			sourceId: group,
			revision: originalView.revision,
			logicalId: originalView.rows[0].logicalId,
		};
		assert.equal(
			(await correctConversation(db, actor, mailboxId, split)).status,
			200,
		);
		const members = await db
			.select()
			.from(conversationMessages)
			.where(eq(conversationMessages.mailboxId, mailboxId));
		const groups = [...new Set(members.map((m) => m.conversationId))];
		assert.equal(groups.length, 2);
		assert.equal(
			(await conversationWorkOperation(db, actor, mailboxId, group, setNeeds))
				.status,
			200,
		); // Receipt, not a replay onto changed membership.
		for (const id of groups)
			assert.equal((await read(id)).counts.needs_reply, 1);
		await cycle();
		const waitingGroup = groups.find((id) => id !== group) as string;
		view = await read(waitingGroup);
		assert.equal(
			(
				await conversationWorkOperation(db, actor, mailboxId, waitingGroup, {
					id: randomUUID(),
					revision: view.revision,
					state: "waiting",
				})
			).status,
			200,
		);
		const correctionView = (
			await readConversation(db, actor, mailboxId, { sourceId })
		).data as ConversationView;
		const target = groups.find(
			(id) => id !== correctionView.conversationId,
		) as string;
		assert.equal(
			(
				await correctConversation(db, actor, mailboxId, {
					kind: "merge",
					operationId: randomUUID(),
					sourceId: correctionView.conversationId as string,
					revision: correctionView.revision,
					targetId: target,
				})
			).status,
			200,
		);
		await cycle();
		view = await read(group);
		assert.equal(view.counts.needs_reply, 1);
		assert.equal(view.counts.waiting, 1);
		assert.equal(
			(await conversationWorkOperation(db, actor, mailboxId, group, setNeeds))
				.status,
			200,
		);
		assert.deepEqual(
			(
				await db
					.select()
					.from(conversationWorkOperations)
					.where(eq(conversationWorkOperations.id, setNeeds.id))
			)[0],
			receiptBefore,
		);
		assert.equal((await read(group)).counts.waiting, 1);
		assert.equal(
			(
				await conversationWorkOperation(db, actor, mailboxId, group, {
					...setNeeds,
					state: "clear",
				})
			).status,
			409,
		);
		assert.equal(
			(
				await conversationWorkOperation(
					db,
					{ ...actor, userId: otherId },
					mailboxId,
					group,
					setNeeds,
				)
			).status,
			409,
		);
		const needsList = await queryConversationList(db, userId, {
			mailboxId,
			allFolders: true,
			work: "needs_reply",
		});
		assert.equal(needsList.status, 200);
		const needsData = needsList.data as ConversationList;
		assert.equal(needsData.counts.total, 1);
		assert.equal(needsData.rows[0].needsReply, true);
		assert.equal(needsData.rows[0].manuallyWaiting, true);
		const waitData = (
			await queryConversationList(db, userId, {
				mailboxId,
				allFolders: true,
				work: "waiting",
			})
		).data as ConversationList;
		assert.equal(waitData.counts.total, 1);
		assert.equal(
			waitData.rows[0].conversationId,
			needsData.rows[0].conversationId,
		);
		const canonical = view.conversationId;
		const evidence = {
			reviewRevision: "a".repeat(64),
			conversationId: canonical,
			conversationRevision: 1,
			sourceLogicalId: members[0].id,
			logicalIds: members.map((m) => m.id),
		};
		await db.insert(outbox).values(
			[userId, otherId].map((userId) => ({
				...scope,
				id: randomUUID(),
				userId,
				recipient: "owned@example.test",
				subject: "Synthetic",
				body: "Never submitted",
				state: "waiting",
				scheduledAt: new Date(Date.now() + 86400000),
				followupCondition: evidence,
			})),
		);
		assert.equal((await read(group)).ownArmedFollowups, 1);
		assert.equal(
			(await read(group, { ...actor, userId: otherId })).ownArmedFollowups,
			1,
		);
		view = await read(group);
		assert.equal(
			(
				await conversationWorkOperation(db, actor, mailboxId, group, {
					id: randomUUID(),
					revision: view.revision,
					state: "clear",
				})
			).status,
			200,
		);
		view = await read(group);
		assert.equal(view.counts.clear, 2);
		assert.equal(view.ownArmedFollowups, 1);
		const clearedNeeds = (
			await queryConversationList(db, userId, {
				mailboxId,
				allFolders: true,
				work: "needs_reply",
			})
		).data as ConversationList;
		assert.equal(clearedNeeds.counts.total, 0);
		const armedWaiting = (
			await queryConversationList(db, userId, {
				mailboxId,
				allFolders: true,
				work: "waiting",
			})
		).data as ConversationList;
		assert.equal(armedWaiting.counts.total, 1);
		assert.equal(armedWaiting.rows[0].manuallyWaiting, false);
		assert.equal(armedWaiting.rows[0].ownArmedFollowups, 1);
		await db
			.update(outbox)
			.set({ state: "cancelled" })
			.where(eq(outbox.userId, userId));
		assert.equal(
			(
				(
					await queryConversationList(db, userId, {
						mailboxId,
						allFolders: true,
						work: "waiting",
					})
				).data as ConversationList
			).counts.total,
			0,
		);
		assert.equal(
			(
				(
					await queryConversationList(db, otherId, {
						mailboxId,
						allFolders: true,
						work: "waiting",
					})
				).data as ConversationList
			).counts.total,
			1,
		);

		// Stored work survives copy replacement, complete disappearance and exact reimport.
		await db.delete(mailMessages).where(eq(mailMessages.id, sourceId));
		await add("root");
		await cycle();
		assert.equal((await read(group)).counts.clear, 2);
		await db.delete(mailMessages).where(eq(mailMessages.mailboxId, mailboxId));
		await cycle();
		assert.equal(
			(await conversationWorkOperation(db, actor, mailboxId, group)).status,
			404,
		);
		assert.equal(
			(
				(
					await queryConversationList(db, userId, {
						mailboxId,
						allFolders: true,
						work: "waiting",
					})
				).data as ConversationList
			).counts.total,
			0,
		);
		await add("root");
		await add("reply", ["root@example.test"]);
		await cycle();
		assert.equal((await read(group)).counts.clear, 2);
		// New members are unset. A stale clear cannot silently apply to them.
		const stale = view.revision;
		await add("new", ["root@example.test"]);
		await cycle();
		view = await read(group);
		assert.equal(view.counts.unset, 1);
		assert.notEqual(view.revision, stale);
		assert.equal(
			(
				await conversationWorkOperation(db, actor, mailboxId, group, {
					id: randomUUID(),
					revision: stale,
					state: "clear",
				})
			).status,
			409,
		);
		await db
			.update(conversationState)
			.set({ status: "ambiguous" })
			.where(eq(conversationState.mailboxId, mailboxId));
		assert.equal(
			(
				await conversationWorkOperation(db, actor, mailboxId, group, {
					id: randomUUID(),
					revision: view.revision,
					state: "waiting",
				})
			).status,
			200,
		);
		assert.equal(
			(
				await db
					.select()
					.from(conversationWork)
					.where(eq(conversationWork.mailboxId, mailboxId))
			).length,
			3,
		);
		assert.equal(
			(
				await conversationWorkOperation(
					db,
					{ ...actor, organizationId: randomUUID() },
					mailboxId,
					group,
				)
			).status,
			404,
		);
		await db
			.update(conversationState)
			.set({ status: "pending" })
			.where(eq(conversationState.mailboxId, mailboxId));
		view = await read(group);
		assert.equal(view.complete, false);
		assert.equal(
			(
				await conversationWorkOperation(db, actor, mailboxId, group, {
					id: randomUUID(),
					revision: view.revision,
					state: "needs_reply",
				})
			).status,
			200,
		);
		view = await read(group);
		const beforeLimit = await db
			.select()
			.from(conversationWork)
			.where(eq(conversationWork.mailboxId, mailboxId));
		const extras = Array.from({ length: 1001 }, (_, i) => ({
			...scope,
			id: randomUUID(),
			conversationId: view.conversationId,
			contentHash: createHash("sha256").update(`bounded-${i}`).digest("hex"),
			size: 100,
		}));
		await db.insert(conversationMessages).values(extras);
		assert.equal(
			(
				await conversationWorkOperation(db, actor, mailboxId, group, {
					id: randomUUID(),
					revision: view.revision,
					state: "clear",
				})
			).status,
			422,
		);
		assert.deepEqual(
			await db
				.select()
				.from(conversationWork)
				.where(eq(conversationWork.mailboxId, mailboxId)),
			beforeLimit,
		);
		await db.delete(conversationMessages).where(
			inArray(
				conversationMessages.id,
				extras.map((m) => m.id),
			),
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.userId, userId));
		assert.equal((await read(group)).canEdit, false);
		assert.equal(
			(await conversationWorkOperation(db, actor, mailboxId, group, setNeeds))
				.status,
			404,
		);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		assert.equal(
			(await conversationWorkOperation(db, actor, mailboxId, group)).status,
			404,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await db.delete(users).where(eq(users.id, otherId));
		await pool.end();
	}
});
