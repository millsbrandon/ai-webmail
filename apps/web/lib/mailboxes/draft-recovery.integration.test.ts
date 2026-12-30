import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	auditEvents,
	drafts,
	draftMirrorHeads as heads,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import {
	completeDraftAppend,
	prepareDraftMirror,
	queueDraftRetirement,
	reclaimDraftSnapshots,
	recordDraftAppend,
} from "../../../worker/src/draft-ledger";
import { draftMirrorNext } from "../../../worker/src/draft-queue";
import { scheduleDraftMirrors } from "../../../worker/src/draft-schedule";
import { createSession } from "../auth/sessions";
import { ownerOperation } from "../owner";
import { draftOperation } from "./drafts";

test("owner detachment preserves uncertain evidence and provider copies while allowing idempotent reviewed app sends", async () => {
	const database = createDatabase(process.env.DATABASE_URL ?? "");
	const { db, pool } = database;
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		owner = randomUUID(),
		member = randomUUID(),
		draftId = randomUUID(),
		id = randomUUID();
	const actor = { organizationId, userId: owner },
		account = {
			organizationId,
			mailboxId,
			user: `${mailboxId}@example.test`,
			pass: "synthetic-unused",
		};
	const raw = Buffer.from(
			"From: fixture@example.test\r\n\r\nPreserve provider copy\r\n",
		),
		contentHash = createHash("sha256").update(raw).digest("hex");
	const copy = {
		path: "Drafts",
		uidValidity: 8,
		uid: 10,
		size: raw.length,
		contentHash,
	};
	const content = {
		format: "mail-v1" as const,
		recipient: "owned@example.test",
		subject: "Reviewed app draft",
		body: "App version",
		attachments: [],
	};
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Detachment fixture" });
		await db.insert(users).values(
			[owner, member].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Fixture",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values([
			{ organizationId, userId: owner, role: "owner" },
			{ organizationId, userId: member, role: "member" },
		]);
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: account.user,
			displayName: "Fixture",
		});
		await db.insert(mailboxConnections).values({
			organizationId,
			mailboxId,
			credential: "synthetic-unused",
			draftMirrorEnabled: true,
			draftMirrorPath: "Drafts",
		});
		await db.insert(drafts).values({
			id: draftId,
			organizationId,
			mailboxId,
			authorId: owner,
			editorId: owner,
			content,
		});
		await db.insert(heads).values({
			organizationId,
			mailboxId,
			draftId,
			path: "Drafts",
			desiredVersion: 1,
			desiredActorId: owner,
		});
		const job = {
			id,
			organizationId,
			mailboxId,
			draftId,
			kind: "append" as const,
			version: 1,
			actorId: owner,
			mailboxAddress: account.user,
			path: "Drafts",
			raw,
			size: raw.length,
			contentHash,
		};
		await db.insert(attempts).values(job);
		await db
			.update(attempts)
			.set({ state: "submitting", preflight: { ...copy, startUidNext: 10 } })
			.where(eq(attempts.id, id));
		await db
			.update(attempts)
			.set({ state: "unknown" })
			.where(eq(attempts.id, id));
		const session = await createSession(db, owner),
			other = await createSession(db, member);
		const request = {
			kind: "draft_sync_detach",
			mailboxId,
			draftId,
			version: 1,
			requestId: randomUUID(),
			confirmPreserveCopies: true,
		};
		const detach = (patch = {}) =>
			ownerOperation(db, session.sessionToken, organizationId, {
				...request,
				...patch,
			});
		await assert.rejects(
			ownerOperation(db, other.sessionToken, organizationId, request),
			/Owner access/,
		);
		await assert.rejects(detach(), /Mailbox unavailable/);
		const hidden = await ownerOperation(
			db,
			session.sessionToken,
			organizationId,
			{ kind: "overview" },
		);
		assert.ok("draftRecovery" in hidden);
		assert.deepEqual(hidden.draftRecovery, []);
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId: owner, role: "manager" });
		await assert.rejects(detach({ confirmPreserveCopies: false }), /confirm/);
		await assert.rejects(
			detach({ mailboxId: randomUUID() }),
			/Mailbox unavailable/,
		);
		await assert.rejects(detach({ version: 2 }), /draft changed/);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id: draftId,
					version: 1,
				})
			).status,
			409,
		);
		const lock = await pool.connect();
		try {
			await lock.query("select pg_advisory_lock(hashtextextended($1,0))", [
				`mail-poll:${mailboxId}`,
			]);
			await assert.rejects(detach(), /operation is running/);
		} finally {
			await lock.query("select pg_advisory_unlock(hashtextextended($1,0))", [
				`mail-poll:${mailboxId}`,
			]);
			lock.release();
		}
		await detach();
		await detach();
		await assert.rejects(
			detach({ requestId: randomUUID() }),
			/already detached/,
		);
		await assert.rejects(detach({ version: 2 }), /already detached/);
		const audit = await db
			.select()
			.from(auditEvents)
			.where(
				and(
					eq(auditEvents.organizationId, organizationId),
					eq(auditEvents.action, "draft.mirror_detached"),
				),
			);
		assert.equal(audit.length, 1);
		const [unchanged] = await db
			.select()
			.from(attempts)
			.where(eq(attempts.id, id));
		assert.equal(unchanged.state, "unknown");
		assert.deepEqual(unchanged.raw, raw);
		await assert.rejects(
			db
				.update(heads)
				.set({
					detachedAt: null,
					detachedBy: null,
					detachRequestId: null,
					detachVersion: null,
				})
				.where(eq(heads.draftId, draftId)),
			(error: unknown) =>
				error instanceof Error &&
				error.cause instanceof Error &&
				/immutable/.test(error.cause.message),
		);
		await assert.rejects(
			db.insert(attempts).values({ ...job, id: randomUUID() }),
			(error: unknown) =>
				error instanceof Error &&
				error.cause instanceof Error &&
				/Detached drafts/.test(error.cause.message),
		);
		const status = await draftOperation(db, actor, mailboxId, {
			kind: "draft_sync",
			id: draftId,
		});
		assert.deepEqual(status.data, {
			version: 1,
			sync: { state: "detached", blockSend: false },
		});
		let connections = 0;
		for (let n = 0; n < 3; n++) {
			const now = new Date(Date.now() + (n + 1) * 61000);
			await scheduleDraftMirrors(database, account, now);
			await draftMirrorNext(
				database,
				account,
				async () => {
					connections++;
					throw Error("No provider access allowed");
				},
				now,
			);
		}
		assert.equal(connections, 0);
		await prepareDraftMirror(
			db,
			account,
			draftId,
			"Drafts",
			new Date(Date.now() + 300000),
		);
		assert.equal(await queueDraftRetirement(db, account, draftId), false);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id: draftId,
					version: 1,
					content: { ...content, body: "Final reviewed app version" },
				})
			).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id: draftId,
					version: 1,
				})
			).status,
			409,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id: draftId,
					version: 2,
				})
			).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id: draftId,
					version: 2,
				})
			).status,
			200,
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, draftId))).length,
			1,
		);
		// A callback already in flight may retain observed evidence after detachment.
		assert.equal(await recordDraftAppend(db, account, id, copy), true);
		assert.equal(await completeDraftAppend(db, account, id, copy), true);
		assert.equal(
			(await db.select().from(attempts).where(eq(attempts.draftId, draftId)))
				.length,
			1,
		);
		await reclaimDraftSnapshots(
			db,
			account,
			new Date(Date.now() + 30 * 86400000),
		);
		const [retained] = await db
			.select()
			.from(attempts)
			.where(eq(attempts.id, id));
		assert.deepEqual(retained.raw, raw);
		assert.deepEqual(retained.acknowledged, copy);
		await detach(); // Exact retry remains safe after the app draft has been sent.
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, owner));
		await assert.rejects(detach(), /Mailbox unavailable/);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(inArray(users.id, [owner, member]));
		await pool.end();
	}
});
