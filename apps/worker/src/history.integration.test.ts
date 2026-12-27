import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailFolders,
	mailMessages,
	organizations,
} from "@ai-webmail/db/schema";
import { importInbox } from "@ai-webmail/domain/inbox-import";
import { eq } from "drizzle-orm";
import type { ImapFlow } from "imapflow";
import { readInbox } from "./read-inbox";

test("history fills bounded newest-first batches, survives restart and skips oversized mail", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID();
	const scope = { organizationId, mailboxId };
	const ids = new Set(Array.from({ length: 503 }, (_, i) => i + 1));
	let failUid = 0;
	let seen = false;
	const downloads: number[] = [];
	const raw = (uid: number) =>
		Buffer.from(
			`From: sender@example.test\r\nTo: fixture@example.test\r\nSubject: Fixture ${uid}\r\nMessage-ID: <${uid}@example.test>\r\n\r\nBody ${uid}.\r\n`,
		);
	const box = {
		exists: ids.size,
		uidNext: 504,
		uidValidity: 1n,
		readOnly: true,
	};
	const client = {
		mailboxOpen: async (path: string) => {
			assert.equal(path, "INBOX");
			box.exists = ids.size;
			return box;
		},
		fetchAll: async () =>
			[...ids].map((uid) => ({
				uid,
				size: uid === 503 ? 51 * 1024 * 1024 : raw(uid).length,
				flags: new Set(seen ? ["\\Seen"] : []),
				internalDate: new Date(2026, 0, 1),
				envelope: {
					subject: `Fixture ${uid}`,
					from: [{ address: "sender@example.test" }],
				},
			})),
		fetchOne: async (uidText: string) => {
			const uid = Number(uidText);
			assert.notEqual(uid, 503, "Oversized source must not be downloaded");
			downloads.push(uid);
			return uid === failUid ? false : { uid, source: raw(uid) };
		},
	} as unknown as ImapFlow;
	const sync = () =>
		importInbox(db, scope, "fixture@example.test", (previous) =>
			readInbox(client, previous),
		);
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "History fixture" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "fixture@example.test",
			displayName: "History",
		});
		await sync();
		let rows = await db
			.select()
			.from(mailMessages)
			.where(eq(mailMessages.mailboxId, mailboxId));
		assert.equal(rows.length, 503);
		assert.equal(rows.filter((r) => r.contentHash !== null).length, 100);
		assert.deepEqual(
			downloads,
			Array.from({ length: 100 }, (_, i) => 502 - i),
		);
		assert.match(
			rows.find((r) => r.uid === 503)?.body ?? "",
			/exceeds the 50 MiB/,
		);
		assert.equal(rows.find((r) => r.uid === 1)?.contentHash, null);
		// The next call reconstructs state entirely from the database, as after restart.
		downloads.length = 0;
		for (let batch = 0; batch < 5; batch++) await sync();
		rows = await db
			.select()
			.from(mailMessages)
			.where(eq(mailMessages.mailboxId, mailboxId));
		assert.deepEqual(
			downloads,
			Array.from({ length: 402 }, (_, i) => 402 - i),
		);
		assert.equal(rows.filter((r) => r.contentHash !== null).length, 502);
		assert.equal(rows.find((r) => r.uid === 1)?.body, "Body 1.\n");
		assert.equal(
			rows.find((r) => r.uid === 1)?.importReason,
			"initial_history",
		);
		downloads.length = 0;
		seen = true;
		ids.delete(2);
		await sync();
		rows = await db
			.select()
			.from(mailMessages)
			.where(eq(mailMessages.mailboxId, mailboxId));
		assert.equal(rows.length, 502);
		assert.ok(rows.every((r) => r.flags.includes("\\seen")));
		assert.deepEqual(downloads, []);
		const [before] = await db
			.select()
			.from(mailFolders)
			.where(eq(mailFolders.mailboxId, mailboxId));
		ids.add(504);
		box.uidNext = 505;
		failUid = 504;
		await assert.rejects(sync(), /Incomplete message/);
		const [after] = await db
			.select()
			.from(mailFolders)
			.where(eq(mailFolders.mailboxId, mailboxId));
		assert.equal(after.revision, before.revision);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await pool.end();
	}
});
