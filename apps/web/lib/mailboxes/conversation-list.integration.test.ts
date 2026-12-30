import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversations,
	mailboxes,
	mailboxLabels,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	messageAssignments,
	messageLabels,
	organizationMemberships,
	organizations,
	readMarks,
	users,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	listAccessibleMailboxes,
} from "@ai-webmail/domain/mailbox-access";
import { and, eq, inArray } from "drizzle-orm";
import {
	type ConversationList,
	parseConversationListQuery,
	queryConversationList,
} from "./conversation-list";

test("unified conversation counts and rows share authorized matching-copy semantics across tenants", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const orgA = randomUUID(),
		orgB = randomUUID(),
		userId = randomUUID(),
		ownerId = randomUUID(),
		otherId = randomUUID(),
		boxA = randomUUID(),
		boxB = randomUUID(),
		hidden = randomUUID(),
		groupA = randomUUID(),
		groupB = randomUUID();
	const organizationIds = [orgA, orgB],
		userIds = [userId, ownerId, otherId];
	try {
		await db
			.insert(organizations)
			.values(organizationIds.map((id) => ({ id, name: "Unified fixture" })));
		await db.insert(users).values(
			userIds.map((id) => ({
				id,
				email: `${id}@example.test`,
				userHandle: randomUUID(),
				displayName: "Fixture",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values([
			{ organizationId: orgA, userId, role: "member" },
			{ organizationId: orgB, userId, role: "member" },
			{ organizationId: orgA, userId: ownerId, role: "owner" },
			{ organizationId: orgA, userId: otherId, role: "member" },
		]);
		await db.insert(mailboxes).values([
			{
				id: boxA,
				organizationId: orgA,
				address: "a@example.test",
				displayName: "A",
			},
			{
				id: boxB,
				organizationId: orgB,
				address: "b@example.test",
				displayName: "B",
			},
			{
				id: hidden,
				organizationId: orgA,
				address: "hidden@example.test",
				displayName: "Hidden",
			},
		]);
		await db.insert(mailboxMemberships).values([
			{ organizationId: orgA, mailboxId: boxA, userId, role: "viewer" },
			{ organizationId: orgB, mailboxId: boxB, userId, role: "responder" },
			{
				organizationId: orgA,
				mailboxId: boxA,
				userId: otherId,
				role: "viewer",
			},
		]);
		await db.insert(mailFolders).values(
			[
				{ organizationId: orgA, mailboxId: boxA },
				{ organizationId: orgB, mailboxId: boxB },
				{ organizationId: orgA, mailboxId: hidden },
			].flatMap((scope) =>
				["INBOX", "Sent"].map((path) => ({
					...scope,
					path,
					uidValidity: 1,
					uidNext: 100,
					revision: 1,
				})),
			),
		);
		await db.insert(conversations).values([
			{ id: groupA, organizationId: orgA, mailboxId: boxA },
			{ id: groupB, organizationId: orgB, mailboxId: boxB },
		]);
		const make = (
			index: number,
			mailboxId = boxA,
			organizationId = orgA,
			path = "INBOX",
			hashIndex = index,
		) => ({
			id: randomUUID(),
			organizationId,
			mailboxId,
			path,
			uidValidity: 1,
			uid: index + 1,
			size: 100,
			flags: index === 0 ? [] : ["\\seen"],
			contentHash: createHash("sha256")
				.update(`unified-${hashIndex}`)
				.digest("hex"),
			importReason: "initial_history" as const,
			sender: "sender@example.test",
			subject: `Synthetic ${index}`,
			receivedAt: new Date(Date.UTC(2026, 11, 28, 12, index)),
			body: index === 1 ? "private needle evidence" : "private body",
			truncated: false,
			attachmentCount: 0,
			attachments: [],
		});
		const first = make(0),
			second = {
				...make(1, boxA, orgA, "Sent"),
				flags: ["\\seen", "\\flagged"],
			},
			duplicate = make(2, boxA, orgA, "Sent", 0),
			pending = make(3),
			cross = make(0, boxB, orgB),
			secret = make(0, hidden);
		await db
			.insert(mailMessages)
			.values([first, second, duplicate, pending, cross, secret]);
		const logical0 = randomUUID(),
			logical1 = randomUUID(),
			logicalB = randomUUID();
		await db.insert(conversationMessages).values([
			{
				id: logical0,
				organizationId: orgA,
				mailboxId: boxA,
				conversationId: groupA,
				contentHash: first.contentHash,
				size: 100,
			},
			{
				id: logical1,
				organizationId: orgA,
				mailboxId: boxA,
				conversationId: groupA,
				contentHash: second.contentHash,
				size: 100,
			},
			{
				id: logicalB,
				organizationId: orgB,
				mailboxId: boxB,
				conversationId: groupB,
				contentHash: cross.contentHash,
				size: 100,
			},
		]);
		await db.insert(conversationCopies).values([
			{
				messageId: first.id,
				organizationId: orgA,
				mailboxId: boxA,
				logicalMessageId: logical0,
			},
			{
				messageId: duplicate.id,
				organizationId: orgA,
				mailboxId: boxA,
				logicalMessageId: logical0,
			},
			{
				messageId: second.id,
				organizationId: orgA,
				mailboxId: boxA,
				logicalMessageId: logical1,
			},
			{
				messageId: cross.id,
				organizationId: orgB,
				mailboxId: boxB,
				logicalMessageId: logicalB,
			},
		]);
		const read = async (input: object = {}, actor = userId) => {
			const result = await queryConversationList(db, actor, input);
			assert.equal(result.status, 200);
			return result.data as ConversationList;
		};
		assert.equal(
			await getAccessibleMailbox(db, { userId, organizationId: "" }, boxA),
			undefined,
		);
		assert.deepEqual(
			await listAccessibleMailboxes(db, { userId, organizationId: "" }),
			[],
		);
		let view = await read();
		assert.deepEqual(view.counts, { total: 3, unread: 2, pending: 1 });
		assert.equal(view.rows.length, 3);
		assert.equal(view.mailboxCount, 2);
		assert.deepEqual(
			new Set(view.rows.map((row) => row.mailboxId)),
			new Set([boxA, boxB]),
		);
		assert(!JSON.stringify(view).includes("private"));
		assert(!JSON.stringify(view).includes(hidden));
		view = await read({ allFolders: true });
		const group = view.rows.find((row) => row.conversationId === groupA);
		assert(group);
		assert.equal(group.logicalMessageCount, 2);
		assert.equal(group.matchingCopies, 3);
		assert.equal(group.starred, true);
		assert.equal(view.counts.total, 3);
		assert.equal((await read({ query: "needle" })).counts.total, 0);
		view = await read({ allFolders: true, query: "needle" });
		assert.equal(view.counts.total, 1);
		assert.equal(view.rows[0].messageId, second.id);
		assert.equal(view.rows[0].logicalMessageCount, 1);
		assert.equal((await read({ query: "%' OR 1=1 --" })).counts.total, 0);
		assert.equal(
			(await read({ allFolders: true, starredOnly: true })).rows[0].messageId,
			second.id,
		);
		await db
			.insert(readMarks)
			.values({ userId, messageId: first.id, unread: false });
		assert.equal((await read()).counts.unread, 1);
		assert.equal((await read({}, otherId)).counts.unread, 1);
		assert.equal((await read({ unreadOnly: true })).rows[0].mailboxId, boxB);
		const labelId = randomUUID();
		await db.insert(mailboxLabels).values({
			id: labelId,
			organizationId: orgA,
			mailboxId: boxA,
			name: "Review",
			nameKey: "review",
		});
		await db.insert(messageLabels).values({
			organizationId: orgA,
			mailboxId: boxA,
			messageId: second.id,
			labelId,
		});
		await db.insert(messageAssignments).values({
			organizationId: orgA,
			mailboxId: boxA,
			messageId: second.id,
			assigneeId: userId,
			version: 1,
		});
		assert.equal(
			(await read({ mailboxId: boxA, allFolders: true, labelId })).rows[0]
				.messageId,
			second.id,
		);
		assert.equal(
			(await read({ allFolders: true, assignedToMe: true })).rows[0].messageId,
			second.id,
		);
		assert.equal(
			(await read({ allFolders: true, assignedToMe: true }, otherId)).counts
				.total,
			0,
		);
		assert.equal(
			(await queryConversationList(db, userId, { mailboxId: hidden })).status,
			404,
		);
		assert.equal((await read({}, ownerId)).counts.total, 0);
		assert.equal(
			(await queryConversationList(db, ownerId, { mailboxId: boxA })).status,
			404,
		);
		for (let start = 0; start < 10048; start += 500) {
			await db
				.insert(mailMessages)
				.values(
					Array.from({ length: Math.min(500, 10048 - start) }, (_, index) =>
						make(start + index + 10),
					),
				);
		}
		const started = performance.now();
		const page1 = await read();
		const firstPageMs = Math.round(performance.now() - started);
		const page2 = await read({ offset: 50 }),
			lastPage = await read({ offset: 10000 });
		assert.equal(page1.counts.total, 10051);
		assert.equal(page1.limited, true);
		assert.equal(page1.rows.length, 50);
		assert.equal(page2.rows.length, 50);
		assert.equal(
			new Set([...page1.rows, ...page2.rows].map((row) => row.messageId)).size,
			100,
		);
		assert.equal(page1.nextOffset, 50);
		assert.equal(lastPage.rows.length, 50);
		assert.equal(lastPage.nextOffset, null);
		console.log(
			JSON.stringify({
				synthetic_unified_matching_results: 10051,
				first_page_ms: firstPageMs,
				bounded_tail: true,
			}),
		);
		await db
			.delete(mailboxMemberships)
			.where(
				and(
					eq(mailboxMemberships.userId, userId),
					eq(mailboxMemberships.mailboxId, boxA),
				),
			);
		assert.equal((await read()).counts.total, 1);
		await db
			.update(mailboxes)
			.set({ status: "disabled" })
			.where(eq(mailboxes.id, boxB));
		assert.equal((await read()).counts.total, 0);
		await db
			.update(mailboxes)
			.set({ status: "active" })
			.where(eq(mailboxes.id, boxB));
		await db
			.delete(organizationMemberships)
			.where(
				and(
					eq(organizationMemberships.userId, userId),
					eq(organizationMemberships.organizationId, orgB),
				),
			);
		assert.equal((await read()).counts.total, 0);
		await db
			.update(users)
			.set({ status: "disabled" })
			.where(eq(users.id, otherId));
		assert.equal((await read({}, otherId)).counts.total, 0);
	} finally {
		await db
			.delete(organizations)
			.where(inArray(organizations.id, organizationIds));
		await db.delete(users).where(inArray(users.id, userIds));
		await pool.end();
	}
});

test("unified query bounds reject malformed scopes, offsets and filters", () => {
	for (const value of [
		null,
		[],
		{ offset: 51 },
		{ offset: 10050 },
		{ offset: -1 },
		{ mailboxId: "bad" },
		{ labelId: randomUUID() },
		{ allFolders: "true" },
		{ unreadOnly: 1 },
		{ starredOnly: null },
		{ assignedToMe: "false" },
		{ query: "a".repeat(201) },
		{ query: Array(21).fill("a").join(" ") },
		{ path: "" },
		{ path: "bad\0path" },
	])
		assert.equal(parseConversationListQuery(value), null);
	assert(parseConversationListQuery({}));
});
