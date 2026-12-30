import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	drafts,
	draftMirrorHeads as heads,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { eq, inArray } from "drizzle-orm";
import {
	beginDraftAppend,
	beginDraftRetirement,
	completeDraftAppend,
	completeDraftRetirement,
	prepareDraftMirror,
	queueDraftRetirement,
	reclaimDraftSnapshots,
	recordDraftAppend,
} from "./draft-ledger";
import { type DraftRetireClient, retireDraftCopy } from "./retire-draft";

test("draft preparation fences account, actor, generation and late receipts across revocation and removal", async () => {
	const { db, pool } = createDatabase(process.env.DATABASE_URL ?? "");
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		actorId = randomUUID(),
		viewerId = randomUUID();
	const account = {
		organizationId,
		mailboxId,
		user: `${mailboxId}@example.test`,
	};
	const now = new Date();
	const content = {
		format: "mail-v1",
		recipient: "owned@example.test",
		subject: "Synthetic draft",
		body: "Fixture only",
		attachments: [],
	};
	async function seed(editorId = actorId, recipient = content.recipient) {
		const id = randomUUID();
		await db.insert(drafts).values({
			id,
			organizationId,
			mailboxId,
			authorId: editorId,
			editorId,
			content: { ...content, recipient },
			updatedAt: new Date(now.getTime() - 10000),
		});
		return id;
	}
	async function attempt(id: string) {
		const [job] = await db.select().from(attempts).where(eq(attempts.id, id));
		assert.ok(job);
		return job;
	}
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Draft preparation fixture" });
		await db.insert(users).values(
			[actorId, viewerId].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Fixture",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values(
			[actorId, viewerId].map((userId) => ({
				organizationId,
				userId,
				role: "member" as const,
			})),
		);
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: account.user,
			displayName: "Fixture",
		});
		await db.insert(mailboxMemberships).values([
			{ organizationId, mailboxId, userId: actorId, role: "responder" },
			{ organizationId, mailboxId, userId: viewerId, role: "viewer" },
		]);
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "Drafts",
			uidValidity: 8,
			uidNext: 10,
			revision: 1,
		});
		const id = await seed();
		assert.equal(
			(
				await prepareDraftMirror(
					db,
					{ ...account, user: "other@example.test" },
					id,
					"Drafts",
					now,
				)
			).state,
			"unavailable",
		);
		assert.equal(
			(
				await prepareDraftMirror(
					db,
					account,
					await seed(viewerId),
					"Drafts",
					now,
				)
			).state,
			"unavailable",
		);
		assert.equal(
			(await prepareDraftMirror(db, account, id, "INBOX", now)).state,
			"unavailable",
		);
		assert.equal(
			(await prepareDraftMirror(db, account, id, "Missing", now)).state,
			"unavailable",
		);
		assert.equal(
			(
				await prepareDraftMirror(
					db,
					account,
					await seed(actorId, "unfinished@"),
					"Drafts",
					now,
				)
			).state,
			"incomplete_recipients",
		);
		const outcomes = await Promise.all([
			prepareDraftMirror(db, account, id, "Drafts", now),
			prepareDraftMirror(db, account, id, "Drafts", now),
		]);
		assert.deepEqual(outcomes.map((x) => x.state).sort(), [
			"existing",
			"ready",
		]);
		const result = outcomes[0];
		assert.ok("id" in result);
		const job = await attempt(result.id);
		assert.ok(job.raw);
		assert.ok(job.contentHash);
		assert.ok(job.size);
		assert.equal(job.mailboxAddress, account.user);
		const preflight = {
			path: "Drafts",
			uidValidity: 8,
			startUidNext: 10,
			size: job.size,
			contentHash: job.contentHash,
		};
		const copy = {
			path: "Drafts",
			uidValidity: 8,
			uid: 10,
			size: job.size,
			contentHash: job.contentHash,
		};
		assert.equal(
			await beginDraftAppend(
				db,
				account,
				{ ...job, actorId: viewerId },
				preflight,
			),
			false,
		);
		assert.equal((await attempt(job.id)).state, "queued");
		assert.equal(
			await beginDraftAppend(db, account, job, {
				...preflight,
				contentHash: "f".repeat(64),
			}),
			false,
		);
		assert.equal(await beginDraftAppend(db, account, job, preflight), true);
		assert.equal(await beginDraftAppend(db, account, job, preflight), false);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.userId, actorId));
		// The app removed its draft while APPEND was in flight. Its evidence remains.
		await db
			.update(heads)
			.set({ desiredState: "removed" })
			.where(eq(heads.draftId, id));
		await db.delete(drafts).where(eq(drafts.id, id));
		assert.equal(
			await recordDraftAppend(
				db,
				{ ...account, user: "other@example.test" },
				job.id,
				copy,
			),
			false,
		);
		assert.equal(await recordDraftAppend(db, account, job.id, copy), true);
		assert.equal(await recordDraftAppend(db, account, job.id, copy), true);
		assert.equal(
			await recordDraftAppend(db, account, job.id, { ...copy, uid: 11 }),
			false,
		);
		assert.equal(await completeDraftAppend(db, account, job.id, copy), true);
		assert.equal(await completeDraftAppend(db, account, job.id, copy), true);
		assert.equal(
			await queueDraftRetirement(db, account, id),
			false,
			"revocation does not create repeated cleanup attempts",
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(eq(mailboxMemberships.userId, actorId));
		assert.equal(await queueDraftRetirement(db, account, id), true);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.userId, actorId));

		const history = await db
			.select()
			.from(attempts)
			.where(eq(attempts.draftId, id));
		assert.equal(history.length, 2);
		const retire = history.find((row) => row.kind === "retire");
		assert.ok(retire);
		assert.equal(retire.state, "queued");
		assert.deepEqual(retire.targetCopy, copy);
		assert.equal(await beginDraftRetirement(db, account, retire, copy), false);
		assert.equal((await attempt(retire.id)).state, "cancelled");
		const [head] = await db.select().from(heads).where(eq(heads.draftId, id));
		assert.equal(head.desiredState, "removed");
		assert.equal(
			(await prepareDraftMirror(db, account, id, "Drafts", now)).state,
			"unavailable",
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(eq(mailboxMemberships.userId, actorId));
		const next = await seed();
		assert.equal(
			(await prepareDraftMirror(db, account, next, "Drafts", now)).state,
			"waiting",
		);
		const later = new Date(now.getTime() + 31000);
		const queued = await prepareDraftMirror(db, account, next, "Drafts", later);
		assert.equal(queued.state, "ready");
		assert.ok("id" in queued);
		const nextJob = await attempt(queued.id);
		assert.ok(nextJob.size);
		assert.ok(nextJob.contentHash);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.userId, actorId));
		assert.equal(
			await beginDraftAppend(db, account, nextJob, {
				...preflight,
				size: nextJob.size,
				contentHash: nextJob.contentHash,
			}),
			false,
		);
		assert.equal((await attempt(nextJob.id)).state, "cancelled");

		// Replacement APPEND accepted after discard must clean BOTH tracked copies.
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(eq(mailboxMemberships.userId, actorId));
		const replacementId = await seed();
		const firstResult = await prepareDraftMirror(
			db,
			account,
			replacementId,
			"Drafts",
			new Date(now.getTime() + 62000),
		);
		assert.ok("id" in firstResult);
		const first = await attempt(firstResult.id);
		assert.ok(first.size);
		assert.ok(first.contentHash);
		const firstPreflight = {
			...preflight,
			size: first.size,
			contentHash: first.contentHash,
			startUidNext: 20,
		};
		const firstCopy = {
			...copy,
			size: first.size,
			contentHash: first.contentHash,
			uid: 20,
		};
		assert.equal(
			await beginDraftAppend(db, account, first, firstPreflight),
			true,
		);
		assert.equal(
			await recordDraftAppend(db, account, first.id, firstCopy),
			true,
		);
		assert.equal(
			await completeDraftAppend(db, account, first.id, firstCopy),
			true,
		);
		await assert.rejects(
			db
				.update(attempts)
				.set({ raw: null, rawReclaimedAt: new Date() })
				.where(eq(attempts.id, first.id)),
		);
		await db
			.update(drafts)
			.set({ version: 2, content: { ...content, body: "Replacement" } })
			.where(eq(drafts.id, replacementId));
		const secondResult = await prepareDraftMirror(
			db,
			account,
			replacementId,
			"Drafts",
			new Date(now.getTime() + 93000),
		);
		assert.ok("id" in secondResult);
		const second = await attempt(secondResult.id);
		assert.ok(second.size);
		assert.ok(second.contentHash);
		assert.deepEqual(second.targetCopy, firstCopy);
		const secondPreflight = {
			...preflight,
			size: second.size,
			contentHash: second.contentHash,
			startUidNext: 21,
		};
		const secondCopy = {
			...copy,
			size: second.size,
			contentHash: second.contentHash,
			uid: 21,
		};
		assert.equal(
			await beginDraftAppend(db, account, second, secondPreflight),
			true,
		);
		await db
			.update(heads)
			.set({ desiredState: "removed" })
			.where(eq(heads.draftId, replacementId));
		await db.delete(drafts).where(eq(drafts.id, replacementId));
		assert.equal(
			await recordDraftAppend(db, account, second.id, secondCopy),
			true,
		);
		assert.equal(
			await completeDraftAppend(db, account, second.id, secondCopy),
			true,
		);
		for (const expected of [firstCopy, secondCopy]) {
			const rows = await db
				.select()
				.from(attempts)
				.where(eq(attempts.draftId, replacementId));
			const cleanup = rows.find(
				(row) => row.kind === "retire" && row.state === "queued",
			);
			assert.ok(cleanup);
			assert.deepEqual(cleanup.targetCopy, expected);
			assert.equal(
				await queueDraftRetirement(db, account, replacementId),
				false,
			);

			assert.equal(
				await completeDraftRetirement(db, account, cleanup.id, expected),
				false,
			);
			assert.equal(
				await beginDraftRetirement(
					db,
					account,
					{ ...cleanup, actorId: viewerId },
					expected,
				),
				false,
			);
			assert.equal(
				await beginDraftRetirement(db, account, cleanup, {
					...expected,
					uid: 99,
				}),
				false,
			);
			const absentClient: DraftRetireClient = {
				capabilities: new Map([["UIDPLUS", true]]),
				async list() {
					return [
						{ path: expected.path, listed: true, flags: new Set<string>() },
					];
				},
				async mailboxOpen(path, options) {
					return {
						path,
						readOnly: options.readOnly,
						uidValidity: BigInt(expected.uidValidity),
					};
				},
				async fetchOne() {
					return false;
				},
				async deleteExactUid() {
					throw Error("Already absent: no deletion permitted");
				},
			};
			assert.deepEqual(
				await retireDraftCopy(absentClient, expected, (copy) =>
					beginDraftRetirement(db, account, cleanup, copy),
				),
				{ state: "missing" },
			);
			assert.equal(
				await beginDraftRetirement(db, account, cleanup, expected),
				false,
			);
			await db
				.update(attempts)
				.set({ state: "unknown" })
				.where(eq(attempts.id, cleanup.id));
			if (expected.uid === 21)
				await db
					.update(mailboxes)
					.set({ status: "disabled" })
					.where(eq(mailboxes.id, mailboxId));
			// The adapter's exact-epoch absence proof completes even after disable.
			assert.equal(
				await completeDraftRetirement(db, account, cleanup.id, expected),
				true,
			);
			assert.equal(
				await completeDraftRetirement(db, account, cleanup.id, expected),
				true,
			);
			assert.equal(
				await queueDraftRetirement(db, account, replacementId),
				false,
			);
		}
		assert.equal(await reclaimDraftSnapshots(db, account, now), 0);
		assert.equal(
			await reclaimDraftSnapshots(
				db,
				account,
				new Date(now.getTime() + 8 * 86400000),
			),
			3,
		);
		assert.equal((await attempt(first.id)).raw, null);
		assert.deepEqual((await attempt(first.id)).acknowledged, firstCopy);
		assert.equal(
			(await attempt(second.id)).contentHash,
			secondCopy.contentHash,
		);
		assert.ok((await attempt(job.id)).raw, "unretired copy retains bytes");
		assert.equal(
			(await attempt(nextJob.id)).raw,
			null,
			"cancelled unsubmitted bytes are reclaimable",
		);
		await assert.rejects(
			db
				.update(attempts)
				.set({ raw: first.raw, rawReclaimedAt: null })
				.where(eq(attempts.id, first.id)),
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(inArray(users.id, [actorId, viewerId]));
		await pool.end();
	}
});
