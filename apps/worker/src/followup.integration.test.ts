import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	mailMoves,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { importInbox } from "@ai-webmail/domain/inbox-import";
import { eq, inArray } from "drizzle-orm";
import { correctConversation } from "../../web/lib/mailboxes/conversation-corrections";
import {
	type ConversationView,
	readConversation,
} from "../../web/lib/mailboxes/conversations";
import { draftOperation } from "../../web/lib/mailboxes/drafts";
import { previewFollowup } from "../../web/lib/mailboxes/followups";
import { outgoing, queueSend } from "../../web/lib/mailboxes/send";
import { livePoll } from "./live-poll";
import { sendNext } from "./send-outbox";
import type { deliverMessage } from "./transport";

test("conditional intents cancel on observed replies, hold on failed grouping and dispatch only after a post-due verified cycle", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const database = createDatabase(url.href),
		{ db, pool } = database;
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		sourceId = randomUUID();
	const scope = { organizationId, mailboxId },
		actor = { organizationId, userId },
		account = {
			...scope,
			user: "followup@example.test",
			pass: "unused",
			credential: "synthetic-unused",
		};
	const prior = process.env.MAIL_CONVERSATIONS_ENABLED;
	process.env.MAIL_CONVERSATIONS_ENABLED = "true";
	const revisions = [
		{ path: "INBOX", revision: 1 },
		{ path: "Sent", revision: 1 },
	];
	let submissions = 0;
	const deliver: typeof deliverMessage = async () => {
		submissions++;
		return "sent";
	};
	const state = async (id: string) =>
		(await db.select().from(outbox).where(eq(outbox.id, id)))[0];
	const cycle = async (
		reconcile?: NonNullable<Parameters<typeof livePoll>[2]>["reconcile"],
	) => {
		await db
			.update(mailboxConnections)
			.set({ nextPollAt: new Date(0) })
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		await livePoll(database, account, {
			sync: async () => revisions,
			reconcile,
		});
	};
	const message = (
		id: string,
		uid: number,
		reply = false,
		path = "INBOX",
	): typeof mailMessages.$inferInsert => ({
		...scope,
		id,
		path,
		uidValidity: 1,
		uid,
		size: 100,
		flags: [],
		importReason: "initial_history",
		subject: "Synthetic follow-up",
		sender: "sender@example.test",
		receivedAt: new Date(),
		body: "Synthetic",
		truncated: false,
		attachmentCount: 0,
		contentHash: createHash("sha256")
			.update(reply ? "reply" : "root")
			.digest("hex"),
		replyHeaders: {
			messageId: reply ? "reply@example.test" : "root@example.test",
			addressesComplete: true,
			from: ["sender@example.test"],
			to: [account.user],
			cc: [],
			replyTo: [],
			references: [],
			threadEvidence: {
				source: "mime",
				complete: true,
				invalid: false,
				truncated: false,
				messageId: reply ? "reply@example.test" : "root@example.test",
				inReplyTo: reply ? "root@example.test" : null,
				references: [],
			},
		},
	});
	const arm = async () => {
		const preview = await previewFollowup(db, actor, mailboxId, sourceId);
		assert.equal(preview.status, 200);
		const id = randomUUID();
		const content = {
			format: "mail-v1" as const,
			recipient: "sender@example.test",
			subject: "Reviewed follow-up",
			body: "Exact reviewed text",
			attachments: [],
			replyToMessageId: sourceId,
		};
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id,
					version: 0,
					content,
				})
			).status,
			200,
		);
		const operation = {
			kind: "send_draft" as const,
			id,
			version: 1,
			scheduledAt: new Date(Date.now() + 3600000).toISOString(),
			followup: { revision: (preview.data as { revision: string }).revision },
		};
		assert.equal(
			(await draftOperation(db, actor, mailboxId, operation)).status,
			200,
		);
		assert.equal((await state(id)).state, "waiting");
		assert.equal(
			(await draftOperation(db, actor, mailboxId, operation)).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					...operation,
					followup: null,
				})
			).status,
			409,
		);
		return id;
	};
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Conditional fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Fixture",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ ...actor, role: "member" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: account.user,
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ ...actor, mailboxId, role: "manager" });
		await db
			.insert(mailboxConnections)
			.values({ ...scope, credential: "synthetic-unused" });
		await db
			.insert(mailFolders)
			.values(
				revisions.map((f) => ({ ...scope, ...f, uidValidity: 1, uidNext: 10 })),
			);
		await db.insert(mailMessages).values(message(sourceId, 1));
		assert.equal(
			(await previewFollowup(db, actor, mailboxId, sourceId)).status,
			422,
		);
		await cycle();
		const first = await arm();
		await db
			.update(mailMessages)
			.set({ flags: ["\\seen"] })
			.where(eq(mailMessages.id, sourceId));
		const copyId = randomUUID();
		await db.insert(mailMessages).values(message(copyId, 1, false, "Sent"));
		await cycle();
		assert.equal((await state(first)).state, "waiting");

		await db.delete(mailMessages).where(eq(mailMessages.id, sourceId));
		await cycle();
		assert.equal((await state(first)).state, "waiting");
		await db.insert(mailMessages).values(message(sourceId, 1));
		await cycle();
		const replyId = randomUUID();
		await db.insert(mailMessages).values(message(replyId, 2, true));
		await cycle();
		assert.equal((await state(first)).state, "cancelled");
		assert.equal((await state(first)).followupReason, "conversation_changed");
		await db.delete(mailMessages).where(eq(mailMessages.id, replyId));
		await cycle();
		assert.equal((await state(first)).state, "cancelled");
		const due = await arm();
		await db
			.update(outbox)
			.set({
				scheduledAt: new Date(Date.now() - 1000),
				createdAt: new Date(Date.now() - 60000),
			})
			.where(eq(outbox.id, due));
		// Previous verified cycle started before the new due timestamp.
		await db
			.update(mailboxConnections)
			.set({
				conversationPollStartedAt: new Date(Date.now() - 5000),
				lastAttemptAt: new Date(Date.now() - 5000),
			})
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		await sendNext(database, account, deliver);
		assert.equal(submissions, 0);
		await cycle(async () => {
			throw new Error("Synthetic grouping failure");
		});
		await sendNext(database, account, deliver);
		assert.equal(submissions, 0);
		assert.equal((await state(due)).state, "waiting");
		const immediate = randomUUID();
		await queueSend(db, actor, mailboxId, {
			id: immediate,
			recipient: "sender@example.test",
			subject: "Ordinary send",
			body: "Fixture",
		});
		await db
			.update(outbox)
			.set({ createdAt: new Date(Date.now() - 20000) })
			.where(eq(outbox.id, immediate));
		await sendNext(database, account, deliver);
		assert.equal(submissions, 1);
		assert.equal((await state(immediate)).state, "sent");
		await db
			.update(mailboxConnections)
			.set({ nextPollAt: new Date(0) })
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		await livePoll(database, account, {
			sync: async () => {
				await db
					.update(mailboxConnections)
					.set({
						credential: "changed-fixture",
						conversationPollStartedAt: null,
						conversationPollRevision: null,
					})
					.where(eq(mailboxConnections.mailboxId, mailboxId));
				return revisions;
			},
		});
		await sendNext(database, account, deliver);
		assert.equal(submissions, 1);
		assert.equal((await state(due)).state, "waiting");
		assert.equal(
			(
				await db
					.select()
					.from(mailboxConnections)
					.where(eq(mailboxConnections.mailboxId, mailboxId))
			)[0].conversationPollStartedAt,
			null,
		);
		await db
			.update(mailboxConnections)
			.set({ credential: account.credential })
			.where(eq(mailboxConnections.mailboxId, mailboxId));

		await cycle();
		await db
			.update(mailboxConnections)
			.set({ credential: "legacy-web-rotation" })
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		await sendNext(
			database,
			{ ...account, credential: "legacy-web-rotation" },
			deliver,
		);
		assert.equal(submissions, 1);
		assert.equal((await state(due)).state, "waiting");
		await db
			.update(mailboxConnections)
			.set({ credential: account.credential })
			.where(eq(mailboxConnections.mailboxId, mailboxId));

		process.env.MAIL_CONVERSATIONS_ENABLED = "false";
		await sendNext(database, account, deliver);
		assert.equal(submissions, 1);
		assert.equal((await state(due)).state, "waiting");
		process.env.MAIL_CONVERSATIONS_ENABLED = "true";

		await Promise.all([
			sendNext(database, account, deliver),
			sendNext(database, account, deliver),
		]);
		assert.equal(submissions, 2);
		assert.equal((await state(due)).state, "sent");
		const cancel = await arm();
		await db
			.update(outbox)
			.set({ followupReason: "evidence_unavailable" })
			.where(eq(outbox.id, cancel));
		assert.deepEqual(await outgoing(db, actor, mailboxId, cancel), {
			cancelled: true,
		});
		assert.deepEqual(await outgoing(db, actor, mailboxId, cancel), {
			cancelled: true,
		});
		assert.equal((await state(cancel)).followupReason, null);
		const disappear = await arm();
		await db.delete(mailMessages).where(eq(mailMessages.id, copyId));
		const moveId = randomUUID();
		await db.insert(mailMoves).values({
			id: moveId,
			...scope,
			actorId: userId,
			messageId: sourceId,
			source: "INBOX",
			destination: "Sent",
			uid: 1,
			uidValidity: 1,
			state: "unknown",
		});
		await db
			.update(outbox)
			.set({
				scheduledAt: new Date(Date.now() - 1000),
				createdAt: new Date(Date.now() - 60000),
			})
			.where(eq(outbox.id, disappear));
		const emptyPoll = async () => {
			const result = await importInbox(
				db,
				scope,
				account.user,
				async (previous) => {
					assert.ok(previous);
					return {
						inventory: { ...previous, complete: true, messages: [] },
						content: new Map(),
					};
				},
			);
			revisions[0].revision = result.revision;
		};
		await emptyPoll();
		assert.equal(
			(
				await db
					.select()
					.from(mailMessages)
					.where(eq(mailMessages.id, sourceId))
			).length,
			1,
		);
		await cycle();
		await sendNext(database, account, deliver);
		assert.equal(submissions, 2);
		assert.equal((await state(disappear)).state, "waiting");
		assert.equal(
			(await state(disappear)).followupReason,
			"evidence_unavailable",
		);
		await db
			.update(mailMoves)
			.set({ state: "cancelled" })
			.where(eq(mailMoves.id, moveId));
		await emptyPoll();
		await cycle();
		assert.equal((await state(disappear)).state, "cancelled");
		assert.equal((await state(disappear)).followupReason, "source_unavailable");
		await db
			.insert(mailMessages)
			.values([message(sourceId, 1), message(replyId, 2, true)]);
		await cycle();
		const revoked = await arm();
		await db
			.update(outbox)
			.set({
				scheduledAt: new Date(Date.now() - 1000),
				createdAt: new Date(Date.now() - 60000),
			})
			.where(eq(outbox.id, revoked));
		await db
			.update(users)
			.set({ status: "disabled" })
			.where(eq(users.id, userId));
		await sendNext(database, account, deliver);
		assert.equal((await state(revoked)).state, "cancelled");
		assert.equal((await state(revoked)).followupReason, "access_changed");
		await db
			.update(users)
			.set({ status: "active" })
			.where(eq(users.id, userId));

		const capped = await arm();
		const saved = await state(capped);
		assert.ok(saved.followupCondition && saved.scheduledAt);
		const extra = Array.from({ length: 99 }, () => randomUUID());
		await db.insert(outbox).values(
			extra.map((id) => ({
				id,
				...actor,
				mailboxId,
				recipient: "sender@example.test",
				subject: "Capacity fixture",
				body: "Synthetic",
				state: "waiting",
				scheduledAt: saved.scheduledAt,
				followupCondition: saved.followupCondition,
			})),
		);
		assert.equal(
			(await previewFollowup(db, actor, mailboxId, sourceId)).status,
			422,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id: capped,
					version: 1,
					scheduledAt: saved.scheduledAt.toISOString(),
					followup: { revision: saved.followupCondition.reviewRevision },
				})
			).status,
			200,
		);
		await assert.rejects(
			db.update(outbox).set({ state: "queued" }).where(eq(outbox.id, capped)),
		);
		await db
			.update(outbox)
			.set({ state: "cancelled" })
			.where(inArray(outbox.id, [capped, ...extra]));
		const corrected = await arm();
		const view = (await readConversation(db, actor, mailboxId, { sourceId }))
			.data as ConversationView;
		const root = view.rows.find((row) => row.messageId === sourceId);
		assert.ok(root && view.conversationId);
		const correction = await correctConversation(db, actor, mailboxId, {
			kind: "split",
			operationId: randomUUID(),
			sourceId: view.conversationId,
			logicalId: root.logicalId,
			revision: view.revision,
		});
		assert.equal(correction.status, 200);
		assert.equal((await state(corrected)).state, "cancelled");
		assert.equal(
			(await state(corrected)).followupReason,
			"conversation_changed",
		);
		assert.equal(submissions, 2);
	} finally {
		if (prior === undefined) delete process.env.MAIL_CONVERSATIONS_ENABLED;
		else process.env.MAIL_CONVERSATIONS_ENABLED = prior;
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
