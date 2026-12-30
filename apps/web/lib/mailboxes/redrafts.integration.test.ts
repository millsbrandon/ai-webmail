import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationState,
	drafts,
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
import { reconcileConversations } from "@ai-webmail/domain/conversation-store";
import { followupContext } from "@ai-webmail/domain/followup-store";
import { eq } from "drizzle-orm";
import { draftOperation } from "./drafts";
import { redraftCancelled } from "./redrafts";

test("cancelled redrafts serialize, preserve exact content/edits, fence receipt scope and never resurrect terminal drafts", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		other = randomUUID(),
		sourceId = randomUUID(),
		op = randomUUID();
	const actor = { organizationId, userId };
	const content = {
		format: "mail-v1" as const,
		recipient: "to@example.test",
		cc: "copy@example.test",
		bcc: "private@example.test",
		subject: "Cancelled exact fixture",
		body: "Reviewed\ntext",
		attachments: [
			{ name: "proof.txt", type: "text/plain", size: 3, data: "YWJj" },
		],
	};
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Redraft fixture" });
		await db.insert(users).values(
			[userId, other].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Fixture",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values(
			[userId, other].map((userId) => ({
				organizationId,
				userId,
				role: "member" as const,
			})),
		);
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "fixture@example.test",
			displayName: "Fixture",
		});
		await db.insert(mailboxMemberships).values(
			[userId, other].map((userId) => ({
				organizationId,
				mailboxId,
				userId,
				role: "responder" as const,
			})),
		);
		const { format: _, ...payload } = content;
		await db.insert(outbox).values({
			id: sourceId,
			organizationId,
			mailboxId,
			userId,
			...payload,
			state: "cancelled",
			scheduledAt: new Date(Date.now() + 86400000),
			replyHeaders: {
				inReplyTo: "missing@example.test",
				references: ["missing@example.test"],
			},
		});
		const results = await Promise.all(
			[op, op, randomUUID()].map((operation) =>
				redraftCancelled(db, actor, mailboxId, sourceId, operation),
			),
		);
		const ids = results.map((r) => {
			assert.equal(r.status, 200);
			assert("id" in r.data);
			assert.match(String(r.data.notice), /new message/);
			return r.data.id as string;
		});
		assert.equal(new Set(ids).size, 1);
		assert.notEqual(ids[0], sourceId);
		const saved = (
			await db.select().from(drafts).where(eq(drafts.id, ids[0]))
		)[0];
		assert.deepEqual(saved.content, content);
		assert.equal(saved.version, 1);
		assert.equal(saved.leaseActorId, null);
		assert.equal(
			(
				await redraftCancelled(
					db,
					{ ...actor, userId: other },
					mailboxId,
					sourceId,
					op,
				)
			).status,
			404,
		);
		assert.equal(
			(
				await redraftCancelled(
					db,
					{ ...actor, organizationId: randomUUID() },
					mailboxId,
					sourceId,
					op,
				)
			).status,
			404,
		);
		const alternate = randomUUID();
		await db.insert(outbox).values({
			id: alternate,
			...actor,
			mailboxId,
			...payload,
			state: "cancelled",
		});
		assert.equal(
			(await redraftCancelled(db, actor, mailboxId, alternate, op)).status,
			409,
		);
		const changed = { ...content, body: "Human edited after restore" };
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id: ids[0],
					version: 1,
					content: changed,
				})
			).status,
			200,
		);
		const lease = randomUUID();
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "acquire_draft",
					id: ids[0],
					version: 2,
					leaseToken: lease,
					leaseRevision: saved.leaseRevision,
				})
			).status,
			200,
		);
		const before = (
			await db.select().from(drafts).where(eq(drafts.id, ids[0]))
		)[0];
		assert.equal(
			(await redraftCancelled(db, actor, mailboxId, sourceId, op)).status,
			200,
		);
		assert.equal(
			(await redraftCancelled(db, actor, mailboxId, sourceId, randomUUID()))
				.status,
			200,
		);
		assert.deepEqual(
			(await db.select().from(drafts).where(eq(drafts.id, ids[0])))[0],
			before,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "discard_draft",
					id: ids[0],
					version: 2,
					leaseToken: lease,
				})
			).status,
			200,
		);
		assert.equal(
			(await redraftCancelled(db, actor, mailboxId, sourceId, op)).status,
			409,
		);
		const nextOp = randomUUID();
		const next = await redraftCancelled(db, actor, mailboxId, sourceId, nextOp);
		assert.equal(next.status, 200);
		assert("id" in next.data);
		const nextId = next.data.id as string;
		assert.notEqual(nextId, ids[0]);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id: nextId,
					version: 1,
				})
			).status,
			200,
		);
		assert.equal(
			(await redraftCancelled(db, actor, mailboxId, sourceId, nextOp)).status,
			409,
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, nextId)))[0]
				.scheduledAt,
			null,
		);
		for (const state of [
			"queued",
			"submitting",
			"sent",
			"delivery_unknown",
			"partially_sent",
		]) {
			await db.update(outbox).set({ state }).where(eq(outbox.id, alternate));
			assert.equal(
				(await redraftCancelled(db, actor, mailboxId, alternate, randomUUID()))
					.status,
				404,
			);
		}
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.userId, userId));
		assert.equal(
			(await redraftCancelled(db, actor, mailboxId, sourceId, op)).status,
			404,
		);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		assert.equal(
			(await redraftCancelled(db, actor, mailboxId, sourceId, nextOp)).status,
			404,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await db.delete(users).where(eq(users.id, other));
		await pool.end();
	}
});

test("redrafts retain only verified logical source copies, hold uncertain moves and disclose unavailable threading", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		messageId = randomUUID();
	const actor = { organizationId, userId },
		scope = { organizationId, mailboxId };
	const content = {
		format: "mail-v1" as const,
		replyToMessageId: messageId,
		recipient: "sender@example.test",
		subject: "Reply",
		body: "Reviewed",
		attachments: [],
	};
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Logical redraft" });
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
			address: "owned@example.test",
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ ...actor, mailboxId, role: "manager" });
		const revisions = [{ path: "INBOX", revision: 1 }];
		await db.insert(mailFolders).values({
			...scope,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 3,
			revision: 1,
		});
		const message = {
			...scope,
			id: messageId,
			path: "INBOX",
			uidValidity: 1,
			uid: 1,
			contentHash: "a".repeat(64),
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: "Question",
			sender: "sender@example.test",
			receivedAt: new Date(),
			body: "Original",
			truncated: false,
			attachmentCount: 0,
			replyHeaders: {
				messageId: "logical@example.test",
				threadEvidence: {
					source: "mime" as const,
					complete: true,
					invalid: false,
					truncated: false,
					messageId: "logical@example.test",
					inReplyTo: null,
					references: [],
				},
				replyTo: [],
				cc: [],
				from: ["sender@example.test"],
				to: ["owned@example.test"],
				references: [],
				addressesComplete: true,
			},
		};
		await db.insert(mailMessages).values(message);
		await reconcileConversations(db, scope, "owned@example.test", revisions);
		const enqueue = async () => {
			const id = randomUUID();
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
			assert.equal(
				(
					await draftOperation(db, actor, mailboxId, {
						kind: "send_draft",
						id,
						version: 1,
					})
				).status,
				200,
			);
			await db
				.update(outbox)
				.set({ state: "cancelled" })
				.where(eq(outbox.id, id));
			return id;
		};
		const first = await enqueue();
		const source = (
			await db.select().from(outbox).where(eq(outbox.id, first))
		)[0];
		assert(source.replySourceLogicalId);
		const restore = async (id: string) => {
			const op = randomUUID();
			const response = await redraftCancelled(db, actor, mailboxId, id, op);
			assert.equal(response.status, 200);
			assert("id" in response.data);
			const draft = (
				await db
					.select()
					.from(drafts)
					.where(eq(drafts.id, response.data.id as string))
			)[0];
			return { response, draft, op };
		};
		assert.equal(
			(await followupContext(db, scope)).complete,
			true,
			"Fixture grouping complete",
		);
		const initial = await restore(first);
		assert.equal(
			(initial.draft.content as typeof content).replyToMessageId,
			messageId,
		);
		const second = await enqueue();
		const copyId = randomUUID();
		await db.insert(mailMessages).values({ ...message, id: copyId, uid: 2 });
		await reconcileConversations(db, scope, "owned@example.test", revisions);
		await db.delete(mailMessages).where(eq(mailMessages.id, messageId));
		await reconcileConversations(db, scope, "owned@example.test", revisions);
		const replacement = await restore(second);
		assert.equal(
			(replacement.draft.content as typeof content).replyToMessageId,
			copyId,
		);
		// Retained logical identity alone is insufficient when current copy evidence is absent.
		const third = randomUUID();
		await db
			.insert(outbox)
			.values({ ...source, id: third, createdAt: new Date() });
		await db.delete(mailMessages).where(eq(mailMessages.id, copyId));
		await reconcileConversations(db, scope, "owned@example.test", revisions);
		const missing = await restore(third);
		assert.equal(
			(missing.draft.content as typeof content).replyToMessageId,
			undefined,
		);
		assert.match(
			String(missing.response.data.notice),
			/original reply source could not be verified/,
		);
		const retry = await redraftCancelled(
			db,
			actor,
			mailboxId,
			third,
			missing.op,
		);
		assert.match(
			String("notice" in retry.data && retry.data.notice),
			/without reply threading/,
		);
		// Reinstating a current exact copy cannot override incomplete grouping or an unresolved move.
		await db.insert(mailMessages).values(message);
		await reconcileConversations(db, scope, "owned@example.test", revisions);
		const logical = (
			await db
				.select()
				.from(conversationCopies)
				.where(eq(conversationCopies.messageId, messageId))
		)[0].logicalMessageId;
		const fourth = randomUUID();
		await db.insert(outbox).values({
			...source,
			id: fourth,
			replySourceLogicalId: logical,
			createdAt: new Date(),
		});
		await db
			.update(conversationState)
			.set({ status: "ambiguous" })
			.where(eq(conversationState.mailboxId, mailboxId));
		assert.equal(
			((await restore(fourth)).draft.content as typeof content)
				.replyToMessageId,
			undefined,
		);
		await reconcileConversations(db, scope, "owned@example.test", revisions);
		const fifth = randomUUID();
		await db.insert(outbox).values({
			...source,
			id: fifth,
			replySourceLogicalId: logical,
			createdAt: new Date(),
		});
		await db.insert(mailMoves).values({
			...scope,
			id: randomUUID(),
			actorId: userId,
			messageId,
			source: "INBOX",
			uidValidity: 1,
			uid: 1,
			destination: "Archive",

			state: "unknown",
		});
		assert.equal(
			((await restore(fifth)).draft.content as typeof content).replyToMessageId,
			undefined,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
