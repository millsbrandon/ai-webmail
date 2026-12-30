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
import { syncFolders } from "./sync-folders";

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

test("folder sync isolates equal UIDs, reconciles moves and resets, and preserves caches on failed discovery", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID();
	const scope = { organizationId, mailboxId };
	let paths = ["INBOX", "Sent", "Archive"];
	let selected = "",
		failList = false,
		failFolder = "";
	const inventory = new Map(
		paths.map((path) => [path, { uidValidity: 1n, uids: [1] }]),
	);
	function item(path: string) {
		const entry = inventory.get(path);
		assert.ok(entry);
		return entry;
	}
	const client = {
		list: async () => {
			if (failList) throw Error("Discovery failed");
			return paths.map((path) => ({ path, listed: true, flags: new Set() }));
		},
		mailboxOpen: async (path: string, options: { readOnly: boolean }) => {
			assert.equal(options.readOnly, true);
			selected = path;
			if (path === failFolder) throw Error("Folder failed");
			const data = item(path);
			return {
				exists: data.uids.length,
				uidNext: 10,
				uidValidity: data.uidValidity,
				readOnly: true,
			};
		},
		fetchAll: async () =>
			item(selected).uids.map((uid) => ({
				uid,
				size: raw(selected, uid).length,
				flags: new Set(),
				internalDate: new Date(2026, 0, 1),
			})),
		fetchOne: async (id: string) => ({
			uid: Number(id),
			source: raw(selected, Number(id)),
		}),
	} as unknown as ImapFlow;
	function raw(path: string, uid: number) {
		return Buffer.from(
			`From: fixture@example.test\r\nSubject: ${path} ${uid}\r\nMessage-ID: <same@example.test>\r\n\r\n${path} content`,
		);
	}
	const sync = () => syncFolders(db, scope, "folders@example.test", client);
	const rows = () =>
		db.select().from(mailMessages).where(eq(mailMessages.mailboxId, mailboxId));
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Folders fixture" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "folders@example.test",
			displayName: "Folders",
		});
		await sync();
		assert.equal((await rows()).length, 3);
		assert.equal(new Set((await rows()).map((row) => row.id)).size, 3);
		assert.ok(
			(await rows()).every((row) => row.body.trim() === `${row.path} content`),
		);
		const originalSent = (await rows()).find((row) => row.path === "Sent")?.id;
		item("INBOX").uids = [];
		item("Archive").uids.push(2);
		await sync();
		assert.equal(
			(await rows()).filter((row) => row.path === "INBOX").length,
			0,
		);
		assert.equal(
			(await rows()).filter((row) => row.path === "Archive").length,
			2,
		);
		assert.equal(
			(await rows()).find((row) => row.path === "Sent")?.id,
			originalSent,
		);
		item("Sent").uidValidity = 2n;
		await sync();
		assert.notEqual(
			(await rows()).find((row) => row.path === "Sent")?.id,
			originalSent,
		);
		assert.equal(
			(await rows()).find((row) => row.path === "Sent")?.importReason,
			"uid_reset",
		);
		paths = ["INBOX", "Sent"];
		failFolder = "Sent";
		await assert.rejects(sync(), /Folder failed/);
		assert.equal(
			(await rows()).filter((row) => row.path === "Archive").length,
			2,
		);
		failFolder = "";
		failList = true;
		await assert.rejects(sync(), /Discovery failed/);
		assert.equal((await rows()).length, 3);
		failList = false;
		await sync();
		assert.deepEqual(
			(await rows()).map((row) => row.path),
			["Sent"],
		);
		paths = ["Sent"];
		await assert.rejects(sync(), /Invalid folder inventory/);
		assert.equal((await rows()).length, 1);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await pool.end();
	}
});

test("legacy reply metadata backfill shares a bounded budget without downloading known bodies", async () => {
	const messages = Array.from({ length: 150 }, (_, i) => ({
		uid: i + 1,
		size: 200,
		flags: [],
		messageId: `${i}@example.test`,
		contentHash: "a".repeat(64),
		importReason: "initial_history" as const,
		replyHeaders: null,
	}));
	const client = {
		mailboxOpen: async () => ({
			exists: 150,
			uidNext: 151,
			uidValidity: 1n,
			readOnly: true,
		}),
		fetchAll: async () =>
			messages.map((m) => ({
				...m,
				flags: new Set(),
				envelope: {
					messageId: `<Case${m.uid}@Example.test>`,
					replyTo: [{ address: "Reply@Example.test" }],
					to: [{ address: "box@example.test" }],
				},
			})),
		fetchOne: async () => {
			throw Error("Known bodies must not be downloaded");
		},
	} as unknown as ImapFlow;
	const budget = { bytes: 0, downloads: 0, headers: 0, threadHeaders: 20 };
	const previous = { path: "INBOX", uidValidity: 1, uidNext: 151, messages };
	const first = await readInbox(client, previous, "INBOX", budget);
	assert.equal(first.headerUpdates?.size, 100);
	assert.equal(first.content.size, 0);
	assert.equal(budget.downloads, 0);
	assert.equal(
		first.headerUpdates?.get(150)?.messageId,
		"Case150@Example.test",
	);
	assert.deepEqual(first.headerUpdates?.get(150)?.replyTo, [
		"Reply@example.test",
	]);
	const second = await readInbox(
		client,
		{ ...previous, path: "Sent" },
		"Sent",
		budget,
	);
	assert.equal(second.headerUpdates?.size, 0);
});

test("legacy address backfill preserves full MIME references and explicit parent evidence", async () => {
	const evidence = {
		source: "mime" as const,
		complete: true,
		invalid: false,
		truncated: false,
		messageId: "Child@x",
		inReplyTo: "Parent@x",
		references: ["Root@x", "Older@x"],
	};
	const previous = {
		path: "INBOX",
		uidValidity: 1,
		uidNext: 2,
		messages: [
			{
				uid: 1,
				size: 100,
				flags: [],
				messageId: "child@x",
				contentHash: "a".repeat(64),
				importReason: "initial_history" as const,
				replyHeaders: {
					messageId: "Child@x",
					from: [],
					replyTo: [],
					to: [],
					cc: [],
					references: ["Root@x", "Older@x"],
					threadEvidence: evidence,
				},
			},
		],
	};
	const client = {
		mailboxOpen: async () => ({
			exists: 1,
			uidNext: 2,
			uidValidity: 1n,
			readOnly: true,
		}),
		fetchAll: async () => [
			{
				uid: 1,
				size: 100,
				flags: new Set(),
				envelope: {
					messageId: "<Child@x>",
					inReplyTo: "<Parent@x>",
					from: [{ address: "sender@example.test" }],
				},
			},
		],
		fetchOne: async () => {
			throw Error("No body download permitted");
		},
	} as unknown as ImapFlow;
	const result = await readInbox(client, previous);
	assert.deepEqual(result.headerUpdates?.get(1)?.references, [
		"Root@x",
		"Older@x",
	]);
	assert.deepEqual(result.headerUpdates?.get(1)?.threadEvidence, evidence);
	assert.equal(result.headerUpdates?.get(1)?.addressesComplete, true);
});

test("historical header recovery shares its cap across folders and never re-fetches recorded evidence", async () => {
	const messages = Array.from({ length: 25 }, (_, i) => ({
		uid: i + 1,
		size: 100,
		flags: [],
		messageId: `${i}@x`,
		contentHash: "a".repeat(64),
		importReason: "initial_history" as const,
		replyHeaders: {
			addressesComplete: true,
			messageId: `${i}@x`,
			replyTo: [],
			to: [],
			cc: [],
			references: [],
		},
	}));
	let fetched = 0;
	const client = {
		mailboxOpen: async () => ({
			exists: 25,
			uidNext: 26,
			uidValidity: 1n,
			readOnly: true,
		}),
		fetchAll: async () => messages.map((row) => ({ ...row, flags: new Set() })),
		fetchOne: async (
			uid: string,
			query: { source?: unknown; bodyParts?: unknown },
		) => {
			assert.equal(query.source, undefined);
			assert(query.bodyParts);
			fetched++;
			return {
				uid: Number(uid),
				headers:
					Number(uid) === 25
						? Buffer.alloc(65537, 65)
						: Buffer.from(`Message-ID: <${uid}@x>\r\n\r\n`),
			};
		},
	} as unknown as ImapFlow;
	const previous = { path: "INBOX", uidValidity: 1, uidNext: 26, messages };
	const budget = { bytes: 0, downloads: 0, headers: 0, threadHeaders: 0 };
	const first = await readInbox(client, previous, "INBOX", budget);
	assert.equal(fetched, 20);
	assert.equal(first.headerUpdates?.size, 20);
	assert.equal(first.headerUpdates?.get(25)?.threadEvidence?.truncated, true);
	assert.equal(budget.bytes, 0);
	assert.equal(budget.downloads, 0);
	const nextFolder = await readInbox(
		client,
		{ ...previous, path: "Sent" },
		"Sent",
		budget,
	);
	assert.equal(nextFolder.headerUpdates?.size, 0);
	assert.equal(fetched, 20);
	const updated = {
		...previous,
		messages: messages.map((row) => ({
			...row,
			replyHeaders: first.headerUpdates?.get(row.uid) ?? row.replyHeaders,
		})),
	};
	const next = await readInbox(client, updated);
	assert.equal(next.headerUpdates?.size, 5);
	assert.equal(fetched, 25);
});
