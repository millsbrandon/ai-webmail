import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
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
import { eq, inArray } from "drizzle-orm";
import { draftOperation, type MailDraft } from "./drafts";

test("shared draft saves, sends and discards atomically preserve provider evidence and removal state", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		otherBox = randomUUID();
	const author = randomUUID(),
		teammate = randomUUID(),
		viewer = randomUUID(),
		owner = randomUUID();
	const actor = { organizationId, userId: author },
		otherActor = { organizationId, userId: teammate };
	const content: MailDraft = {
		format: "mail-v1",
		recipient: "owned@example.test",
		subject: "Synthetic",
		body: "Version one",
		attachments: [],
	};
	const raw = Buffer.from(
		"From: fixture@example.test\r\n\r\nSynthetic mirror bytes\r\n",
	);
	const contentHash = createHash("sha256").update(raw).digest("hex");
	const copy = {
		path: "Drafts",
		uid: 10,
		uidValidity: 8,
		size: raw.length,
		contentHash,
	};
	const preflight = {
		path: "Drafts",
		startUidNext: 10,
		uidValidity: 8,
		size: raw.length,
		contentHash,
	};
	async function seed() {
		const id = randomUUID();
		await db.insert(drafts).values({
			id,
			organizationId,
			mailboxId,
			authorId: author,
			editorId: author,
			content,
		});
		await db.insert(heads).values({
			draftId: id,
			organizationId,
			mailboxId,
			path: "Drafts",
			desiredVersion: 1,
			desiredActorId: author,
		});
		return id;
	}
	async function append(draftId: string, version = 1, actorId = author) {
		const id = randomUUID();
		await db.insert(attempts).values({
			id,
			organizationId,
			mailboxId,
			draftId,
			kind: "append",
			version,
			actorId,
			mailboxAddress: `${mailboxId}@example.test`,
			path: "Drafts",
			raw,
			size: raw.length,
			contentHash,
		});
		return id;
	}
	async function head(id: string) {
		const [row] = await db.select().from(heads).where(eq(heads.draftId, id));
		assert.ok(row);
		return row;
	}
	async function attempt(id: string) {
		const [row] = await db.select().from(attempts).where(eq(attempts.id, id));
		assert.ok(row);
		return row;
	}
	const previousDraftFlag = process.env.MAIL_DRAFTS_ENABLED;
	process.env.MAIL_DRAFTS_ENABLED = "true";
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Mirror transactions fixture" });
		await db.insert(users).values(
			[author, teammate, viewer, owner].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Fixture",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values(
			[author, teammate, viewer, owner].map((userId) => ({
				organizationId,
				userId,
				role: userId === owner ? ("owner" as const) : ("member" as const),
			})),
		);
		await db.insert(mailboxes).values(
			[mailboxId, otherBox].map((id) => ({
				id,
				organizationId,
				address: `${id}@example.test`,
				displayName: "Fixture",
			})),
		);
		await db.insert(mailboxMemberships).values([
			{ ...actor, mailboxId, role: "responder" },
			{ ...otherActor, mailboxId, role: "responder" },
			{ organizationId, userId: viewer, mailboxId, role: "viewer" },
		]);
		await db.insert(mailboxConnections).values({
			organizationId,
			mailboxId,
			credential: "synthetic-unused",
			draftMirrorEnabled: true,
			draftMirrorPath: "Drafts",
		});
		const id = await seed(),
			first = await append(id);

		assert.deepEqual(
			await draftOperation(db, actor, mailboxId, { kind: "draft_sync", id }),
			{
				status: 200,
				data: { version: 1, sync: { state: "waiting", blockSend: false } },
			},
		);
		await db
			.update(mailboxConnections)
			.set({ draftMirrorEnabled: false })
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		assert.deepEqual(
			(await draftOperation(db, actor, mailboxId, { kind: "draft_sync", id }))
				.data,
			{ version: 1, sync: { state: "paused", blockSend: false } },
		);
		await db
			.update(mailboxConnections)
			.set({ draftMirrorEnabled: true })
			.where(eq(mailboxConnections.mailboxId, mailboxId));

		for (const userId of [viewer, owner])
			assert.equal(
				(
					await draftOperation(db, { organizationId, userId }, mailboxId, {
						kind: "draft_sync",
						id,
					})
				).status,
				404,
			);
		assert.equal(
			(await draftOperation(db, actor, otherBox, { kind: "draft_sync", id }))
				.status,
			404,
		);
		for (const userId of [viewer, owner])
			assert.equal(
				(
					await draftOperation(db, { organizationId, userId }, mailboxId, {
						kind: "discard_draft",
						id,
						version: 1,
					})
				).status,
				404,
			);
		assert.equal(
			(
				await draftOperation(db, actor, otherBox, {
					kind: "discard_draft",
					id,
					version: 1,
				})
			).status,
			404,
		);
		assert.equal(
			(
				await draftOperation(db, otherActor, mailboxId, {
					kind: "save_draft",
					id,
					version: 1,
					content: { ...content, body: "Version two" },
				})
			).status,
			200,
		);
		assert.equal((await head(id)).desiredVersion, 2);
		assert.equal((await head(id)).desiredActorId, teammate);
		assert.equal((await attempt(first)).state, "cancelled");
		assert.equal((await attempt(first)).actorId, author);
		assert.deepEqual((await attempt(first)).raw, raw);
		const second = await append(id, 2, teammate);
		await db
			.update(attempts)
			.set({ state: "submitting", preflight })
			.where(eq(attempts.id, second));
		assert.equal(
			(
				await draftOperation(db, otherActor, mailboxId, {
					kind: "send_draft",
					id,
					version: 2,
				})
			).status,
			409,
		);

		assert.deepEqual(
			(await draftOperation(db, actor, mailboxId, { kind: "draft_sync", id }))
				.data,
			{ version: 2, sync: { state: "syncing", blockSend: true } },
		);
		process.env.MAIL_DRAFTS_ENABLED = "false";
		assert.deepEqual(
			(await draftOperation(db, actor, mailboxId, { kind: "draft_sync", id }))
				.data,
			{ version: 2, sync: { state: "paused_review", blockSend: true } },
		);
		process.env.MAIL_DRAFTS_ENABLED = "true";

		await db
			.update(attempts)
			.set({ state: "unknown" })
			.where(eq(attempts.id, second));
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id,
					version: 2,
					content: { ...content, body: "Version three" },
				})
			).status,
			200,
		);
		assert.equal((await attempt(second)).version, 2);
		assert.equal((await attempt(second)).actorId, teammate);
		assert.equal((await attempt(second)).state, "unknown");
		assert.deepEqual(
			(await draftOperation(db, actor, mailboxId, { kind: "draft_sync", id }))
				.data,
			{ version: 3, sync: { state: "review", blockSend: true } },
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id,
					version: 3,
				})
			).status,
			409,
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, id))).length,
			0,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "discard_draft",
					id,
					version: 3,
				})
			).status,
			200,
		);

		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "discard_draft",
					id,
					version: 3,
				})
			).status,
			200,
		);
		assert.equal((await head(id)).desiredState, "removed");
		assert.equal((await attempt(second)).state, "unknown");
		assert.deepEqual((await attempt(second)).raw, raw);
		assert.equal(
			(
				await draftOperation(db, otherActor, mailboxId, {
					kind: "discard_draft",
					id,
					version: 0,
				})
			).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, otherActor, mailboxId, {
					kind: "save_draft",
					id,
					version: 0,
					content,
				})
			).status,
			409,
		);
		assert.equal(
			(await db.select().from(drafts).where(eq(drafts.id, id))).length,
			0,
		);

		const sending = await seed(),
			queued = await append(sending);
		assert.equal(
			(
				await draftOperation(db, otherActor, mailboxId, {
					kind: "send_draft",
					id: sending,
					version: 1,
				})
			).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, otherActor, mailboxId, {
					kind: "send_draft",
					id: sending,
					version: 1,
				})
			).status,
			200,
		);
		assert.equal((await head(sending)).desiredState, "removed");
		assert.equal((await head(sending)).desiredActorId, teammate);
		assert.equal((await attempt(queued)).state, "cancelled");
		const sent = await db.select().from(outbox).where(eq(outbox.id, sending));
		assert.equal(sent.length, 1);
		assert.equal(sent[0].body, content.body);
		assert.equal(sent[0].userId, teammate);

		const cleanup = await seed(),
			accepted = await append(cleanup);
		await db
			.update(attempts)
			.set({ state: "submitting", preflight })
			.where(eq(attempts.id, accepted));
		await db
			.update(attempts)
			.set({ state: "verification_pending", acknowledged: copy })
			.where(eq(attempts.id, accepted));
		await db
			.update(attempts)
			.set({ state: "completed" })
			.where(eq(attempts.id, accepted));
		await draftOperation(db, otherActor, mailboxId, {
			kind: "save_draft",
			id: cleanup,
			version: 1,
			content: { ...content, body: "Updated" },
		});
		const retirement = randomUUID();
		await db.insert(attempts).values({
			id: retirement,
			organizationId,
			mailboxId,
			draftId: cleanup,
			kind: "retire",
			version: 1,
			actorId: author,
			mailboxAddress: `${mailboxId}@example.test`,
			path: "Drafts",
			targetCopy: copy,
		});
		assert.equal(
			(
				await draftOperation(db, otherActor, mailboxId, {
					kind: "send_draft",
					id: cleanup,
					version: 2,
				})
			).status,
			200,
		);
		assert.equal((await attempt(retirement)).state, "queued");

		const race = await seed();
		const [saved, submitted] = await Promise.all([
			draftOperation(db, actor, mailboxId, {
				kind: "save_draft",
				id: race,
				version: 1,
				content: { ...content, body: "Racing edit" },
			}),
			draftOperation(db, otherActor, mailboxId, {
				kind: "send_draft",
				id: race,
				version: 1,
			}),
		]);
		assert.deepEqual([saved.status, submitted.status].sort(), [200, 409]);
		const raceHead = await head(race),
			raceOutbox = await db.select().from(outbox).where(eq(outbox.id, race));
		assert.equal(
			raceHead.desiredState,
			submitted.status === 200 ? "removed" : "present",
		);
		assert.equal(raceHead.desiredVersion, saved.status === 200 ? 2 : 1);
		assert.equal(raceOutbox.length, submitted.status === 200 ? 1 : 0);
	} finally {
		if (previousDraftFlag === undefined) delete process.env.MAIL_DRAFTS_ENABLED;
		else process.env.MAIL_DRAFTS_ENABLED = previousDraftFlag;
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db
			.delete(users)
			.where(inArray(users.id, [author, teammate, viewer, owner]));
		await pool.end();
	}
});
