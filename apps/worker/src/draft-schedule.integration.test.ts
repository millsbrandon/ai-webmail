import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	drafts,
	draftMirrorHeads as heads,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { eq } from "drizzle-orm";
import { scheduleDraftMirrors } from "./draft-schedule";

test("draft scheduling is opt-in, bounded and advances past incomplete drafts without provider access", async () => {
	const database = createDatabase(process.env.DATABASE_URL ?? "");
	const { db, pool } = database;
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		prefix = randomUUID().slice(0, 24);
	const now = new Date(),
		account = {
			organizationId,
			mailboxId,
			user: `${mailboxId}@example.test`,
			pass: "synthetic-unused",
		};
	const ids = Array.from(
		{ length: 11 },
		(_, i) => prefix + String(i).padStart(12, "0"),
	);
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Draft scheduler fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Fixture",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "member" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: account.user,
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId, role: "responder" });
		await db.insert(mailboxConnections).values({
			organizationId,
			mailboxId,
			credential: "synthetic-unused",
			nextDraftMirrorAt: now,
		});
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "Drafts",
			uidValidity: 8,
			uidNext: 10,
			revision: 1,
		});
		await db.insert(drafts).values(
			ids.map((id, i) => ({
				id,
				organizationId,
				mailboxId,
				authorId: userId,
				editorId: userId,
				updatedAt: new Date(now.getTime() - 10000),
				content: {
					format: "mail-v1",
					recipient: i === 10 ? "owned@example.test" : "unfinished@",
					subject: "Synthetic",
					body: "Fixture",
					attachments: [],
				},
			})),
		);
		await scheduleDraftMirrors(database, account, now);
		assert.equal(
			(await db.select().from(heads).where(eq(heads.mailboxId, mailboxId)))
				.length,
			0,
		);
		await db
			.update(mailboxConnections)
			.set({ draftMirrorEnabled: true, draftMirrorPath: "Drafts" })
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		await scheduleDraftMirrors(database, account, now);
		const incomplete = await db
			.select()
			.from(heads)
			.where(eq(heads.mailboxId, mailboxId));
		assert.equal(incomplete.length, 10);
		assert.ok(
			incomplete.every((row) => row.prepareState === "incomplete_recipients"),
		);
		await scheduleDraftMirrors(
			database,
			account,
			new Date(now.getTime() + 30000),
		);
		assert.equal(
			(
				await db
					.select()
					.from(attempts)
					.where(eq(attempts.mailboxId, mailboxId))
			).length,
			0,
		);
		await scheduleDraftMirrors(
			database,
			account,
			new Date(now.getTime() + 60000),
		);
		const prepared = await db
			.select()
			.from(attempts)
			.where(eq(attempts.mailboxId, mailboxId));
		assert.equal(prepared.length, 1);
		assert.equal(prepared[0].draftId, ids[10]);
		assert.equal(prepared[0].state, "queued");
		const [setting] = await db
			.select()
			.from(mailboxConnections)
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		assert.equal(setting.draftMirrorCursor, null);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
