import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	conversationState,
	conversations,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	readMarks,
	users,
} from "@ai-webmail/db/schema";
import { reconcileConversations } from "@ai-webmail/domain/conversation-store";
import { and, eq, isNotNull } from "drizzle-orm";
import { type ConversationView, readConversation } from "./conversations";
import { queryInbox } from "./inbox";

test("conversation pages aggregate copies, preserve scoped details, resolve aliases and fence stale pagination", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		ownerId = randomUUID();
	const scope = { organizationId, mailboxId },
		actor = { organizationId, userId };
	const address = `${mailboxId}@example.test`;
	const ids: string[] = [];
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Conversation reader fixture" });
		await db.insert(users).values(
			[userId, ownerId].map((id) => ({
				id,
				email: `${id}@example.test`,
				userHandle: randomUUID(),
				displayName: "Synthetic reader",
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
			.values({ ...actor, mailboxId, role: "viewer" });
		await db.insert(mailFolders).values(
			["INBOX", "Sent"].map((path) => ({
				...scope,
				path,
				uidValidity: 1,
				uidNext: 100,
				revision: 1,
			})),
		);
		const attachment = {
			name: "synthetic.txt",
			type: "text/plain",
			size: 1024 * 1024,
			data: Buffer.alloc(1024 * 1024, 65).toString("base64"),
		};
		const add = async (i: number, path = "INBOX") => {
			const id = randomUUID();
			ids.push(id);
			await db.insert(mailMessages).values({
				...scope,
				id,
				path,
				uidValidity: 1,
				uid: i + 1,
				size: 100,
				contentHash: createHash("sha256").update(String(i)).digest("hex"),
				flags: ["\\seen"],
				importReason: "initial_history",
				subject: `Synthetic ${i}`,
				sender: "unknown-external@example.test",
				receivedAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
				body: `Synthetic body ${i}`,
				truncated: false,
				attachmentCount: i === 0 ? 1 : 0,
				attachments: i === 0 ? [attachment] : [],
				replyHeaders: {
					addressesComplete: true,
					from: ["unknown-external@example.test"],
					to: [address],
					cc: ["copy@example.test"],
					replyTo: ["reply@example.test"],
					messageId: `${i}@example.test`,
					references: i ? ["0@example.test"] : [],
					threadEvidence: {
						source: "mime",
						complete: true,
						invalid: false,
						truncated: false,
						messageId: `${i}@example.test`,
						inReplyTo: i ? "0@example.test" : null,
						references: i ? ["0@example.test"] : [],
					},
				},
			});
			return id;
		};
		for (let i = 0; i < 52; i++) await add(i);
		const copy = await add(0, "Sent");
		await db
			.insert(readMarks)
			.values({ userId, messageId: copy, unread: true });
		assert.equal(
			(await readConversation(db, actor, mailboxId, { sourceId: ids[0] }))
				.status,
			200,
		);
		await reconcileConversations(db, scope, address, [
			{ path: "INBOX", revision: 1 },
			{ path: "Sent", revision: 1 },
		]);
		const result = await readConversation(db, actor, mailboxId, {
			sourceId: ids[51],
		});
		assert.equal(result.status, 200);
		const first = result.data as ConversationView;
		assert.equal(first.total, 52);
		assert.equal(first.rows.length, 50);
		assert.equal(first.nextOffset, 50);
		assert.equal(first.readiness, "complete");
		assert.equal(first.rows[0].messageId, ids[51]);
		assert(!JSON.stringify(first).includes("Synthetic body"));
		const second = (
			await readConversation(db, actor, mailboxId, {
				sourceId: ids[51],
				offset: 50,
				revision: first.revision,
			})
		).data as ConversationView;
		assert.equal(second.rows.length, 2);
		assert.equal(second.nextOffset, null);
		assert.equal(
			new Set([...first.rows, ...second.rows].map((row) => row.logicalId)).size,
			52,
		);
		const parent = second.rows.find((row) => row.subject === "Synthetic 0");
		assert(parent);
		assert.equal(parent.copyCount, 2);
		assert.equal(parent.copies.length, 2);
		assert.equal(parent.unread, true);
		assert(parent.copies.some((row) => row.path === "Sent" && row.unread));
		assert(parent.copies.some((row) => row.path === "INBOX" && !row.unread));
		const detail = await queryInbox(db, actor, mailboxId, {
			kind: "detail",
			id: ids[0],
		});
		assert(detail && "message" in detail && detail.message);
		assert.deepEqual(detail.message.recipients.to, [address]);
		assert.deepEqual(detail.message.recipients.cc, ["copy@example.test"]);
		assert(JSON.stringify(detail).length < 5000);
		assert(!JSON.stringify(detail).includes(attachment.data));
		const [alias] = await db
			.select()
			.from(conversations)
			.where(
				and(
					eq(conversations.mailboxId, mailboxId),
					isNotNull(conversations.mergedIntoId),
				),
			);
		const resolved = (
			await readConversation(db, actor, mailboxId, { conversationId: alias.id })
		).data as ConversationView;
		assert.equal(resolved.conversationId, first.conversationId);
		assert.equal(
			(
				await readConversation(
					db,
					{ organizationId, userId: ownerId },
					mailboxId,
					{ conversationId: first.conversationId as string },
				)
			).status,
			404,
		);
		assert.equal(
			(await readConversation(db, actor, randomUUID(), { sourceId: ids[0] }))
				.status,
			404,
		);
		assert.equal(
			(
				await readConversation(db, actor, mailboxId, {
					conversationId: randomUUID(),
				})
			).status,
			404,
		);
		await db
			.update(mailFolders)
			.set({ revision: 2 })
			.where(eq(mailFolders.mailboxId, mailboxId));
		assert.equal(
			(
				(await readConversation(db, actor, mailboxId, { sourceId: ids[0] }))
					.data as ConversationView
			).readiness,
			"pending",
		);
		assert.equal(
			(
				await readConversation(db, actor, mailboxId, {
					sourceId: ids[0],
					offset: 50,
					revision: first.revision,
				})
			).status,
			409,
		);
		await reconcileConversations(db, scope, address, [
			{ path: "INBOX", revision: 2 },
			{ path: "Sent", revision: 2 },
		]);
		await db
			.update(conversationState)
			.set({ checkedAt: new Date(0) })
			.where(eq(conversationState.mailboxId, mailboxId));
		assert.equal(
			(
				(await readConversation(db, actor, mailboxId, { sourceId: ids[0] }))
					.data as ConversationView
			).readiness,
			"pending",
		);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		assert.equal(
			(await readConversation(db, actor, mailboxId, { sourceId: ids[0] }))
				.status,
			404,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await db.delete(users).where(eq(users.id, ownerId));
		await pool.end();
	}
});
