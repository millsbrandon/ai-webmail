import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversationState,
	conversations,
	mailboxes,
	mailFolders,
	mailMessages,
	organizations,
	type ThreadHeaderEvidence,
} from "@ai-webmail/db/schema";
import { and, eq } from "drizzle-orm";
import { reconcileConversations } from "./conversation-store";

async function fixture() {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const scope = { organizationId: randomUUID(), mailboxId: randomUUID() };
	const address = `${randomUUID()}@example.test`;
	await db
		.insert(organizations)
		.values({ id: scope.organizationId, name: "Conversation fixture" });
	await db.insert(mailboxes).values({
		id: scope.mailboxId,
		organizationId: scope.organizationId,
		address,
		displayName: "Fixture",
	});
	await db.insert(mailFolders).values(
		["INBOX", "Sent"].map((path) => ({
			...scope,
			path,
			uidValidity: 1,
			uidNext: 1000,
			revision: 1,
		})),
	);
	const expected = ["INBOX", "Sent"].map((path) => ({ path, revision: 1 }));
	const evidence = (
		name: string,
		references: string[] = [],
	): ThreadHeaderEvidence => ({
		source: "mime",
		complete: true,
		invalid: false,
		truncated: false,
		messageId: `${name}@example.test`,
		inReplyTo: references.at(-1) ?? null,
		references,
	});
	let uid = 0;
	const add = async (
		name: string,
		refs: string[] = [],
		options: {
			path?: string;
			hash?: string;
			evidence?: ThreadHeaderEvidence | null;
		} = {},
	) => {
		const id = randomUUID();
		await db.insert(mailMessages).values({
			...scope,
			id,
			path: options.path ?? "INBOX",
			uidValidity: 1,
			uid: ++uid,
			contentHash:
				options.hash ?? createHash("sha256").update(name).digest("hex"),
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: "Synthetic",
			sender: "fixture@example.test",
			receivedAt: new Date(),
			body: "Synthetic",
			truncated: false,
			attachmentCount: 0,
			attachments: [],
			replyHeaders: {
				messageId: `${name}@example.test`,
				replyTo: [],
				to: [],
				cc: [],
				references: refs,
				...(options.evidence === null
					? {}
					: { threadEvidence: options.evidence ?? evidence(name, refs) }),
			},
		});
		return id;
	};
	const run = () => reconcileConversations(db, scope, address, expected);
	const identities = () =>
		db
			.select()
			.from(conversationMessages)
			.where(eq(conversationMessages.mailboxId, scope.mailboxId));
	const cleanup = async () => {
		await db
			.delete(organizations)
			.where(eq(organizations.id, scope.organizationId));
		await pool.end();
	};
	return {
		db,
		pool,
		scope,
		address,
		expected,
		evidence,
		add,
		run,
		identities,
		cleanup,
	};
}

test("durable logical identity groups copies and replies, survives deletion/reimport, and is idempotent", async () => {
	const f = await fixture();
	try {
		const parent = await f.add("parent");
		const copy = await f.add("parent", [], { path: "Sent" });
		await f.add("reply", ["parent@example.test"]);
		const first = await f.run();
		assert.equal(first.status, "complete");
		const ids = await f.identities();
		assert.equal(ids.length, 2);
		assert.equal(new Set(ids.map((row) => row.conversationId)).size, 1);
		const copies = await f.db
			.select()
			.from(conversationCopies)
			.where(eq(conversationCopies.mailboxId, f.scope.mailboxId));
		assert.equal(copies.length, 3);
		assert.equal(
			copies.find((row) => row.messageId === parent)?.logicalMessageId,
			copies.find((row) => row.messageId === copy)?.logicalMessageId,
		);
		assert.equal((await f.run()).revision, first.revision);
		await f.db.delete(mailMessages).where(eq(mailMessages.id, parent));
		await f.db.delete(mailMessages).where(eq(mailMessages.id, copy));
		await f.run();
		assert.equal((await f.identities()).length, 2);
		const restored = await f.add("parent", [], { path: "Sent" });
		await f.run();
		const [restoredCopy] = await f.db
			.select()
			.from(conversationCopies)
			.where(eq(conversationCopies.messageId, restored));
		assert.equal(
			restoredCopy.logicalMessageId,
			copies.find((row) => row.messageId === parent)?.logicalMessageId,
		);
		assert.deepEqual(
			(await f.identities()).map((row) => row.id).sort(),
			ids.map((row) => row.id).sort(),
		);
	} finally {
		await f.cleanup();
	}
});

test("late ancestry merges canonical IDs with aliases, but conflicting IDs remain separate", async () => {
	const f = await fixture();
	try {
		await f.add("left");
		await f.add("right");
		await f.run();
		const before = await f.identities();
		assert.equal(new Set(before.map((row) => row.conversationId)).size, 2);
		await f.add("bridge", ["left@example.test", "right@example.test"]);
		await f.run();
		const after = await f.identities();
		assert.equal(new Set(after.map((row) => row.conversationId)).size, 1);
		const all = await f.db
			.select()
			.from(conversations)
			.where(eq(conversations.mailboxId, f.scope.mailboxId));
		assert.equal(all.filter((row) => row.mergedIntoId !== null).length, 2);
		assert(
			all
				.filter((row) => row.mergedIntoId !== null)
				.every((row) => row.mergedIntoId === after[0].conversationId),
		);
		await f.add("collision", [], {
			evidence: f.evidence("left"),
			hash: "b".repeat(64),
		});
		assert.equal((await f.run()).status, "ambiguous");
		assert.equal(
			new Set((await f.identities()).map((row) => row.conversationId)).size,
			2,
		);
	} finally {
		await f.cleanup();
	}
});

test("sealed groups reject bridges, unknown evidence preserves membership, and stale scope/revisions fail", async () => {
	const f = await fixture();
	try {
		await f.add("left");
		await f.add("right");
		await f.run();
		await f.db
			.update(conversations)
			.set({ sealed: true })
			.where(eq(conversations.mailboxId, f.scope.mailboxId));
		await f.add("bridge", ["left@example.test", "right@example.test"]);
		assert.equal((await f.run()).status, "ambiguous");
		assert.equal(
			new Set((await f.identities()).map((row) => row.conversationId)).size,
			3,
		);
		await f.add("unknown", [], { evidence: null });
		assert.equal((await f.run()).status, "pending");
		assert.equal(
			new Set((await f.identities()).map((row) => row.conversationId)).size,
			4,
		);
		await assert.rejects(
			reconcileConversations(f.db, f.scope, "wrong@example.test", f.expected),
			/Mailbox unavailable/,
		);
		await assert.rejects(
			reconcileConversations(
				f.db,
				{ ...f.scope, organizationId: randomUUID() },
				f.address,
				f.expected,
			),
			/Mailbox unavailable/,
		);
		await assert.rejects(
			reconcileConversations(f.db, f.scope, f.address, [
				{ path: "INBOX", revision: 2 },
				{ path: "Sent", revision: 1 },
			]),
			/Stale/,
		);
		await f.db
			.update(mailboxes)
			.set({ status: "disabled" })
			.where(eq(mailboxes.id, f.scope.mailboxId));
		await assert.rejects(f.run(), /Mailbox unavailable/);
	} finally {
		await f.cleanup();
	}
});

test("database scopes prevent foreign copies and mailbox deletion removes retained metadata", async () => {
	const f = await fixture(),
		other = await fixture();
	try {
		const messageId = await f.add("same");
		await f.run();
		await other.add("same");
		await other.run();
		const [identity] = await other.identities();
		await assert.rejects(
			f.db
				.update(conversationCopies)
				.set({ logicalMessageId: identity.id })
				.where(eq(conversationCopies.messageId, messageId)),
		);
		await f.db.delete(mailboxes).where(eq(mailboxes.id, f.scope.mailboxId));
		assert.equal((await f.identities()).length, 0);
		assert.equal(
			(
				await f.db
					.select()
					.from(conversationState)
					.where(
						and(
							eq(conversationState.mailboxId, f.scope.mailboxId),
							eq(conversationState.organizationId, f.scope.organizationId),
						),
					)
			).length,
			0,
		);
		assert.equal((await other.identities()).length, 1);
	} finally {
		await f.cleanup();
		await other.cleanup();
	}
});

test("bounded identity batches resume and concurrent reconciliations are idempotent", async () => {
	const f = await fixture();
	try {
		for (let i = 0; i < 101; i++) await f.add(`batch-${i}`);
		assert.equal((await f.run()).status, "pending");
		assert.equal((await f.identities()).length, 100);
		const results = await Promise.all([f.run(), f.run()]);
		assert(results.every((result) => result.status === "complete"));
		assert.equal(results[0].revision, results[1].revision);
		assert.equal((await f.identities()).length, 101);
	} finally {
		await f.cleanup();
	}
});

test("aggregate header metadata is bounded before materialization and limited input leaves membership intact", async () => {
	const f = await fixture();
	try {
		const id = await f.add("before");
		await f.run();
		const before = await f.identities();
		// Deliberately corrupted synthetic metadata exercises the database-side
		// byte guard before JavaScript attempts to validate or copy this JSON.
		await f.db
			.update(mailMessages)
			.set({
				replyHeaders: {
					messageId: "before@example.test",
					replyTo: [],
					to: [],
					cc: [],
					references: [],
					threadEvidence: {
						...f.evidence("before"),
						references: ["x".repeat(8 * 1024 * 1024)],
					},
				},
			})
			.where(eq(mailMessages.id, id));
		assert.equal((await f.run()).status, "limited");
		assert.deepEqual(
			(await f.identities()).map((row) => [row.id, row.conversationId]),
			before.map((row) => [row.id, row.conversationId]),
		);
	} finally {
		await f.cleanup();
	}
});

test("unlinked deleted unknown evidence is quarantined while identity and boundaries survive reimport", async () => {
	const f = await fixture();
	try {
		const id = await f.add("unknown", [], { evidence: null });
		assert.equal((await f.run()).status, "pending");
		const [before] = await f.identities();
		await f.db
			.update(conversations)
			.set({ sealed: true })
			.where(eq(conversations.id, before.conversationId));
		await f.db.delete(mailMessages).where(eq(mailMessages.id, id));
		assert.equal((await f.run()).status, "complete");
		assert.equal((await f.identities())[0].id, before.id);
		await f.add("unknown");
		assert.equal((await f.run()).status, "complete");
		const [after] = await f.identities();
		assert.equal(after.id, before.id);
		assert.equal(after.conversationId, before.conversationId);
		const [group] = await f.db
			.select()
			.from(conversations)
			.where(eq(conversations.id, after.conversationId));
		assert.equal(group.sealed, true);
	} finally {
		await f.cleanup();
	}
});

test("historical bridges and incomplete matching owners are included before any merge", async () => {
	const f = await fixture();
	try {
		const bridge = await f.add("old-bridge", [
			"left@example.test",
			"right@example.test",
		]);
		await f.run();
		const [old] = await f.identities();
		await f.db.delete(mailMessages).where(eq(mailMessages.id, bridge));
		await f.add("left");
		await f.add("right");
		assert.equal((await f.run()).status, "complete");
		assert.equal(
			new Set((await f.identities()).map((row) => row.conversationId)).size,
			1,
		);
		const unknown = await f.add("unknown", [], { evidence: null });
		await f.run();
		await f.db.delete(mailMessages).where(eq(mailMessages.id, unknown));
		assert.equal((await f.run()).status, "complete");
		await f.add("new-reply", ["unknown@example.test"]);
		assert.equal((await f.run()).status, "pending");
		assert((await f.identities()).some((row) => row.id === old.id));
	} finally {
		await f.cleanup();
	}
});

test("full existing membership retains an inactive unknown member and its sealed policy", async () => {
	const f = await fixture();
	try {
		await f.add("active");
		const unknown = await f.add("unknown", [], { evidence: null });
		await f.run();
		const identities = await f.identities();
		const active = identities.find((row) => row.headerEvidence?.complete);
		const inactive = identities.find((row) => !row.headerEvidence);
		assert(active && inactive);
		await f.db
			.update(conversationMessages)
			.set({ conversationId: active.conversationId })
			.where(eq(conversationMessages.id, inactive.id));
		await f.db
			.update(conversations)
			.set({ sealed: true })
			.where(eq(conversations.id, active.conversationId));
		await f.db.delete(mailMessages).where(eq(mailMessages.id, unknown));
		assert.equal((await f.run()).status, "pending");
		assert.equal(
			(await f.identities()).find((row) => row.id === inactive.id)
				?.conversationId,
			active.conversationId,
		);
	} finally {
		await f.cleanup();
	}
});

test("unrelated lifetime history does not consume closure capacity; a linked oversized union remains limited", async () => {
	const f = await fixture();
	try {
		const archivedGroup = randomUUID();
		await f.db
			.insert(conversations)
			.values({ ...f.scope, id: archivedGroup, sealed: true });
		for (let offset = 0; offset < 10001; offset += 500) {
			await f.db.insert(conversationMessages).values(
				Array.from({ length: Math.min(500, 10001 - offset) }, (_, i) => {
					const name = `archived-${offset + i}`;
					return {
						...f.scope,
						conversationId: archivedGroup,
						contentHash: createHash("sha256").update(name).digest("hex"),
						size: 100,
						headerEvidence: f.evidence(name),
						linkKeys: [`${name}@example.test`],
					};
				}),
			);
		}
		await f.add("current");
		assert.equal((await f.run()).status, "complete");
		const [before] = await f.db
			.select()
			.from(conversationMessages)
			.where(
				and(
					eq(conversationMessages.mailboxId, f.scope.mailboxId),
					eq(
						conversationMessages.contentHash,
						createHash("sha256").update("current").digest("hex"),
					),
				),
			);
		await f.add("bridge", ["current@example.test", "archived-0@example.test"]);
		assert.equal((await f.run()).status, "limited");
		const [after] = await f.db
			.select()
			.from(conversationMessages)
			.where(eq(conversationMessages.id, before.id));
		assert.equal(after.conversationId, before.conversationId);
		assert.notEqual(after.conversationId, archivedGroup);
	} finally {
		await f.cleanup();
	}
});
