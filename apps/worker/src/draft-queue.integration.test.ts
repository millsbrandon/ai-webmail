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
import type { DraftAppendClient } from "./append-draft";
import {
	beginDraftAppend,
	prepareDraftMirror,
	queueDraftRetirement,
} from "./draft-ledger";
import { type DraftWorkerClient, draftMirrorNext } from "./draft-queue";
import type { PollAccount } from "./live-poll";
import type { DraftRetireClient } from "./retire-draft";

test("draft worker serializes submissions, observes lost acknowledgements without replay and makes no idle provider calls", async () => {
	const database = createDatabase(process.env.DATABASE_URL ?? "");
	const { db, pool } = database;
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		actorId = randomUUID();
	const account: PollAccount = {
		organizationId,
		mailboxId,
		user: `${mailboxId}@example.test`,
		pass: "synthetic-only",
	};
	const now = new Date();
	const at = (seconds: number) => new Date(now.getTime() + seconds * 1000);
	let connections = 0,
		appends = 0,
		deletions = 0,
		nextUid = 10,
		loseAppend = false,
		loseDelete = false,
		failVerification = false;
	const copies = new Map<number, Buffer>();
	const provider: DraftAppendClient & DraftRetireClient = {
		capabilities: new Map([["UIDPLUS", true]]),
		async list() {
			return [{ path: "Drafts", listed: true, flags: new Set<string>() }];
		},
		async mailboxOpen(path, options) {
			return {
				path,
				readOnly: options.readOnly,
				uidValidity: 8n,
				uidNext: nextUid,
			};
		},
		async fetchOne(uid) {
			if (failVerification) {
				failVerification = false;
				throw Error("lost verification");
			}
			const raw = copies.get(Number(uid));
			return raw
				? {
						uid: Number(uid),
						size: raw.length,
						source: raw,
						flags: new Set(["\\Draft", "\\Seen"]),
					}
				: false;
		},
		async append(path, raw) {
			appends++;
			const uid = nextUid++;
			copies.set(uid, Buffer.from(raw));
			if (loseAppend) {
				loseAppend = false;
				throw Error("lost APPEND response");
			}
			return { destination: path, uid, uidValidity: 8n };
		},
		async deleteExactUid(uid) {
			deletions++;
			copies.delete(Number(uid));
			if (loseDelete) {
				loseDelete = false;
				throw Error("lost deletion response");
			}
			return true;
		},
	};
	const connect = async (
		_account: PollAccount,
		operation: (client: DraftWorkerClient) => Promise<void>,
	) => {
		connections++;
		await operation({ append: provider, retirement: provider });
	};
	async function seed(seconds: number) {
		const id = randomUUID();
		await db.insert(drafts).values({
			id,
			organizationId,
			mailboxId,
			authorId: actorId,
			editorId: actorId,
			content: {
				format: "mail-v1",
				recipient: "owned@example.test",
				subject: "Synthetic",
				body: "Fixture",
				attachments: [],
			},
			updatedAt: new Date(now.getTime() - 10000),
		});
		const ready = await prepareDraftMirror(
			db,
			account,
			id,
			"Drafts",
			at(seconds),
		);
		assert.equal(ready.state, "ready");
		assert.ok("id" in ready);
		return { draftId: id, id: ready.id };
	}
	async function job(id: string) {
		const [row] = await db.select().from(attempts).where(eq(attempts.id, id));
		assert.ok(row);
		return row;
	}
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Draft worker fixture" });
		await db.insert(users).values({
			id: actorId,
			userHandle: randomUUID(),
			email: `${actorId}@example.test`,
			displayName: "Fixture",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId: actorId, role: "member" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: account.user,
			displayName: "Fixture",
		});
		await db.insert(mailboxMemberships).values({
			organizationId,
			mailboxId,
			userId: actorId,
			role: "responder",
		});
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "Drafts",
			uidValidity: 8,
			uidNext: 10,
			revision: 1,
		});
		await db.insert(mailboxConnections).values({
			organizationId,
			mailboxId,
			credential: "synthetic-unused",
			draftMirrorEnabled: true,
			draftMirrorPath: "Drafts",
		});
		const first = await seed(0);
		await db
			.update(mailboxConnections)
			.set({ draftMirrorEnabled: false })
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		await draftMirrorNext(database, account, connect, at(0));
		assert.equal(connections, 0);
		assert.equal((await job(first.id)).state, "queued");
		await db
			.update(mailboxConnections)
			.set({ draftMirrorEnabled: true })
			.where(eq(mailboxConnections.mailboxId, mailboxId));

		await Promise.all([
			draftMirrorNext(database, account, connect, at(0)),
			draftMirrorNext(database, account, connect, at(0)),
		]);
		assert.equal(appends, 1);
		assert.equal((await job(first.id)).state, "completed");
		const beforeIdle = connections;
		for (let i = 0; i < 120; i++)
			await draftMirrorNext(database, account, connect, at(i));
		assert.equal(connections, beforeIdle);
		const lost = await seed(31);
		loseAppend = true;
		await draftMirrorNext(database, account, connect, at(31));
		assert.equal((await job(lost.id)).state, "unknown");
		assert.equal(appends, 2);
		await draftMirrorNext(database, account, connect, at(100));
		assert.equal(appends, 2);
		assert.equal(connections, beforeIdle + 1);
		const pending = await seed(62);
		failVerification = true;
		await draftMirrorNext(database, account, connect, at(62));
		assert.equal((await job(pending.id)).state, "verification_pending");
		assert.equal(appends, 3);
		await draftMirrorNext(database, account, connect, at(121));
		assert.equal((await job(pending.id)).state, "verification_pending");
		await draftMirrorNext(database, account, connect, at(122));
		assert.equal((await job(pending.id)).state, "completed");
		assert.equal(appends, 3);
		await db
			.update(heads)
			.set({ desiredState: "removed" })
			.where(eq(heads.draftId, first.draftId));
		await db.delete(drafts).where(eq(drafts.id, first.draftId));
		assert.equal(await queueDraftRetirement(db, account, first.draftId), true);
		loseDelete = true;
		await draftMirrorNext(database, account, connect, at(123));
		assert.equal(deletions, 1);
		const history = await db
			.select()
			.from(attempts)
			.where(eq(attempts.draftId, first.draftId));
		const retirement = history.find((row) => row.kind === "retire");
		assert.ok(retirement);
		assert.equal(retirement.state, "unknown");
		await draftMirrorNext(database, account, connect, at(183));
		assert.equal((await job(retirement.id)).state, "completed");
		assert.equal(deletions, 1);
		const restarted = await seed(184);
		const submitted = await job(restarted.id);
		assert.ok(submitted.size);
		assert.ok(submitted.contentHash);
		assert.equal(
			await beginDraftAppend(db, account, submitted, {
				path: "Drafts",
				uidValidity: 8,
				startUidNext: nextUid,
				size: submitted.size,
				contentHash: submitted.contentHash,
			}),
			true,
		);
		const beforeRestart = connections;
		await draftMirrorNext(database, account, connect, at(184));
		assert.equal((await job(restarted.id)).state, "unknown");
		assert.equal(connections, beforeRestart);
		assert.equal(appends, 3);
		const denied = await seed(215);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.userId, actorId));
		await draftMirrorNext(database, account, connect, at(215));
		assert.equal((await job(denied.id)).state, "cancelled");
		assert.equal(connections, beforeRestart);
		assert.equal(
			copies.size,
			2,
			"lost APPEND is preserved and never duplicated",
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, actorId));
		await pool.end();
	}
});
