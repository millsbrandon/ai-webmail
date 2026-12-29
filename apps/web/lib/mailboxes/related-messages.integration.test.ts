import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { eq } from "drizzle-orm";
import { relatedMessages } from "./related-messages";

test("bounded reference navigation crosses only authorized folders, handles cycles/duplicates/missing parents and limits", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		mailboxId = randomUUID(),
		otherBox = randomUUID();
	const actor = { organizationId, userId };
	let uid = 0;
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Related fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Reader",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ ...actor, role: "member" });
		await db.insert(mailboxes).values(
			[mailboxId, otherBox].map((id) => ({
				id,
				organizationId,
				address: `${id}@example.test`,
				displayName: "Fixture",
			})),
		);
		await db
			.insert(mailboxMemberships)
			.values({ ...actor, mailboxId, role: "viewer" });
		for (const box of [mailboxId, otherBox])
			for (const path of ["INBOX", "Sent"])
				await db.insert(mailFolders).values({
					organizationId,
					mailboxId: box,
					path,
					uidValidity: 1,
					uidNext: 1000,
					revision: 1,
				});
		async function message(
			wireId: string | null,
			references: string[] = [],
			path = "INBOX",
			box = mailboxId,
		) {
			const id = randomUUID();
			uid++;
			await db.insert(mailMessages).values({
				id,
				organizationId,
				mailboxId: box,
				path,
				uidValidity: 1,
				uid,
				size: 100,
				flags: [],
				importReason: "initial_history",
				subject: "Same subject",
				sender: "sender@example.test",
				receivedAt: new Date(1700000000000 - uid * 1000),
				body: "private-body-not-for-related-response",
				truncated: false,
				attachmentCount: 0,
				attachments: [],
				replyHeaders: wireId
					? { messageId: wireId, replyTo: [], to: [], cc: [], references }
					: null,
			});
			return id;
		}
		const child = await message("Child@example.test", ["Parent@example.test"]);
		const parent = await message("Parent@example.test");
		const grandchild = await message(
			"Grandchild@example.test",
			["Child@example.test"],
			"Sent",
		);
		const copy = await message("Parent@example.test", [], "Sent");
		const unrelated = await message("Unrelated@example.test");
		const hidden = await message(
			"Hidden@example.test",
			["Parent@example.test"],
			"INBOX",
			otherBox,
		);
		const result = await relatedMessages(db, actor, mailboxId, parent);
		assert.equal(result.status, 200);
		assert.ok(result.data.rows);
		assert.deepEqual(
			new Set(result.data.rows.map((r) => r.id)),
			new Set([parent, child, grandchild, copy]),
		);
		assert.equal(result.data.limited, false);
		assert.ok(!JSON.stringify(result.data).includes("private-body"));
		assert.ok(
			!result.data.rows.some(
				(row) => row.id === unrelated || row.id === hidden,
			),
		);
		assert.equal(
			(await relatedMessages(db, actor, otherBox, hidden)).status,
			404,
		);
		assert.equal(
			(await relatedMessages(db, actor, mailboxId, hidden)).data.missingMessage,
			true,
		);
		const a = await message("SiblingA@example.test", ["Missing@example.test"]),
			b = await message("SiblingB@example.test", ["Missing@example.test"]);
		assert.deepEqual(
			new Set(
				(await relatedMessages(db, actor, mailboxId, a)).data.rows?.map(
					(r) => r.id,
				),
			),
			new Set([a, b]),
		);
		const x = await message("CycleX@example.test", ["CycleY@example.test"]),
			y = await message("CycleY@example.test", ["CycleX@example.test"]);
		assert.deepEqual(
			new Set(
				(await relatedMessages(db, actor, mailboxId, x)).data.rows?.map(
					(r) => r.id,
				),
			),
			new Set([x, y]),
		);
		const long = `${Array.from({ length: 900 }, (_, i) => String.fromCodePoint(0x400 + i)).join("")}@example.test`;
		const longParent = await message(long),
			longChild = await message("LongChild@example.test", [long]);
		assert.deepEqual(
			new Set(
				(
					await relatedMessages(db, actor, mailboxId, longParent)
				).data.rows?.map((r) => r.id),
			),
			new Set([longParent, longChild]),
		);
		const pending = await message(null);
		assert.equal(
			(await relatedMessages(db, actor, mailboxId, pending)).data
				.headersPending,
			true,
		);
		const capped = await message("Capped@example.test");
		for (let i = 0; i < 55; i++)
			await message(`Cap${i}@example.test`, ["Capped@example.test"]);
		const bounded = await relatedMessages(db, actor, mailboxId, capped);
		assert.equal(bounded.data.rows?.length, 50);
		assert.equal(bounded.data.limited, true);
		assert.ok(bounded.data.rows.some((r) => r.id === capped));
		const chain = await message("Chain0@example.test");
		for (let i = 1; i < 8; i++)
			await message(`Chain${i}@example.test`, [`Chain${i - 1}@example.test`]);
		const deep = await relatedMessages(db, actor, mailboxId, chain);
		assert.equal(deep.data.limited, true);
		assert.ok((deep.data.rows?.length ?? 0) < 8);
		const keys = await message("Keys@example.test");
		for (let i = 0; i < 5; i++)
			await message(`KeyChild${i}@example.test`, [
				"Keys@example.test",
				...Array.from({ length: 49 }, (_, n) => `Unique${i}-${n}@example.test`),
			]);
		assert.equal(
			(await relatedMessages(db, actor, mailboxId, keys)).data.limited,
			true,
		);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		const revoked = await relatedMessages(db, actor, mailboxId, parent);
		assert.equal(revoked.status, 404);
		assert.deepEqual(revoked.data, {});
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
