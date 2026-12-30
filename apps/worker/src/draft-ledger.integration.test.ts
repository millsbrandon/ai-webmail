import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	drafts,
	draftMirrorHeads as heads,
	mailboxes,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";

test("draft ledger preserves immutable attempts across concurrent queueing, tombstones and draft deletion", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		otherOrg = randomUUID(),
		mailboxId = randomUUID(),
		draftId = randomUUID(),
		actorId = randomUUID();
	const scope = { organizationId, mailboxId, draftId };
	const raw = Buffer.from(
		"From: fixture@example.test\r\n\r\nSynthetic draft\r\n",
	);
	const contentHash = createHash("sha256").update(raw).digest("hex");
	const payload = {
		...scope,
		kind: "append" as const,
		version: 1,
		actorId,
		mailboxAddress: `${mailboxId}@example.test`,
		path: "Drafts",
		raw,
		contentHash,
		size: raw.length,
	};
	const copy = {
		path: "Drafts",
		uid: 10,
		uidValidity: 8,
		size: raw.length,
		contentHash,
	};
	const preflight = {
		path: "Drafts",
		uidValidity: 8,
		startUidNext: 10,
		size: raw.length,
		contentHash,
	};
	try {
		await db.insert(organizations).values(
			[organizationId, otherOrg].map((id) => ({
				id,
				name: "Mirror fixture",
			})),
		);
		await db.insert(users).values({
			id: actorId,
			userHandle: randomUUID(),
			email: `${actorId}@example.test`,
			displayName: "Fixture",
			passwordHash: "unused",
		});
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: `${mailboxId}@example.test`,
			displayName: "Fixture",
		});
		await db.insert(drafts).values({
			id: draftId,
			organizationId,
			mailboxId,
			authorId: actorId,
			editorId: actorId,
			content: {
				format: "mail-v1",
				recipient: "",
				subject: "",
				body: "",
				attachments: [],
			},
		});
		await db.insert(heads).values({
			...scope,
			path: "Drafts",
			desiredVersion: 1,
			desiredActorId: actorId,
		});
		await assert.rejects(
			db.insert(heads).values({
				...scope,
				draftId: randomUUID(),
				organizationId: otherOrg,
				path: "Drafts",
				desiredVersion: 1,
				desiredActorId: actorId,
			}),
		);
		await assert.rejects(
			db
				.insert(attempts)
				.values({ ...payload, id: randomUUID(), organizationId: otherOrg }),
		);
		await assert.rejects(
			db
				.insert(attempts)
				.values({ ...payload, id: randomUUID(), size: raw.length + 1 }),
		);
		await assert.rejects(
			db
				.insert(attempts)
				.values({ ...payload, id: randomUUID(), state: "submitting" }),
		);
		await assert.rejects(
			db.insert(attempts).values({
				...payload,
				id: randomUUID(),
				targetCopy: {} as typeof copy,
			}),
		);

		for (const patch of [
			{ path: "Other" },
			{ mailboxAddress: null },
			{ mailboxAddress: "wrong@example.test" },
			{ version: 2 },
			{ actorId: randomUUID() },
			{ state: "unknown" as const, preflight },
			{ state: "completed" as const, preflight, acknowledged: copy },
		]) {
			await assert.rejects(
				db.insert(attempts).values({ ...payload, id: randomUUID(), ...patch }),
			);
		}
		await assert.rejects(
			db.insert(attempts).values({
				...scope,
				id: randomUUID(),
				kind: "retire",
				version: 1,
				actorId,
				mailboxAddress: `${mailboxId}@example.test`,
				path: "Drafts",
				targetCopy: copy,
			}),
		);
		const ids = [randomUUID(), randomUUID()];
		const results = await Promise.allSettled(
			ids.map((id) => db.insert(attempts).values({ ...payload, id })),
		);
		assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
		const [queued] = await db
			.select()
			.from(attempts)
			.where(eq(attempts.draftId, draftId));
		assert.ok(queued);
		assert.deepEqual(queued.raw, raw);
		for (const patch of [
			{ raw: Buffer.from("different") },
			{ actorId: randomUUID() },
			{ version: 2 },
			{ path: "Other" },
			{ mailboxAddress: null },
			{ mailboxAddress: "wrong@example.test" },
			{ targetCopy: copy },
		]) {
			await assert.rejects(
				db.update(attempts).set(patch).where(eq(attempts.id, queued.id)),
			);
		}
		await db
			.update(heads)
			.set({ desiredVersion: 2, desiredActorId: randomUUID() })
			.where(eq(heads.draftId, draftId));
		const [unchanged] = await db
			.select()
			.from(attempts)
			.where(eq(attempts.id, queued.id));
		assert.equal(unchanged.version, 1);
		assert.equal(unchanged.actorId, actorId);
		assert.deepEqual(unchanged.raw, raw);
		for (const invalid of [
			{ ...preflight, startUidNext: 0 },
			{ ...preflight, uidValidity: null },
			{ ...preflight, path: "Other" },
			{ ...preflight, contentHash: "0".repeat(64) },
			{},
		]) {
			await assert.rejects(
				db
					.update(attempts)
					.set({ state: "submitting", preflight: invalid as typeof preflight })
					.where(eq(attempts.id, queued.id)),
			);
		}
		await db
			.update(attempts)
			.set({ state: "submitting", preflight })
			.where(eq(attempts.id, queued.id));
		await assert.rejects(
			db
				.update(attempts)
				.set({ preflight: { ...preflight, startUidNext: 11 } })
				.where(eq(attempts.id, queued.id)),
		);
		for (const invalid of [
			{ ...copy, uid: 9 },
			{ ...copy, uid: 10.5 },
			{ ...copy, uidValidity: 9 },
			{ ...copy, size: 1 },
			{ ...copy, path: "Other" },
			{},
		]) {
			await assert.rejects(
				db
					.update(attempts)
					.set({
						state: "verification_pending",
						acknowledged: invalid as typeof copy,
					})
					.where(eq(attempts.id, queued.id)),
			);
		}
		await db
			.update(attempts)
			.set({ state: "verification_pending", acknowledged: copy })
			.where(eq(attempts.id, queued.id));
		await assert.rejects(
			db
				.update(attempts)
				.set({ acknowledged: { ...copy, uid: 11 } })
				.where(eq(attempts.id, queued.id)),
		);
		await db.transaction(async (tx) => {
			await tx.delete(drafts).where(eq(drafts.id, draftId));
			await tx
				.update(heads)
				.set({ desiredState: "removed" })
				.where(eq(heads.draftId, draftId));
		});
		await db
			.update(attempts)
			.set({ state: "completed" })
			.where(eq(attempts.id, queued.id));
		const [tombstone] = await db
			.select()
			.from(heads)
			.where(eq(heads.draftId, draftId));
		assert.equal(tombstone.desiredState, "removed");
		assert.equal(tombstone.desiredVersion, 2);
		const [preserved] = await db
			.select()
			.from(attempts)
			.where(eq(attempts.id, queued.id));
		assert.deepEqual(preserved.acknowledged, copy);
		assert.deepEqual(preserved.raw, raw);
		await assert.rejects(
			db
				.update(heads)
				.set({ desiredState: "present" })
				.where(eq(heads.draftId, draftId)),
		);
		await assert.rejects(
			db
				.update(heads)
				.set({ desiredVersion: 1 })
				.where(eq(heads.draftId, draftId)),
		);
		await assert.rejects(
			db
				.update(attempts)
				.set({ state: "queued" })
				.where(eq(attempts.id, queued.id)),
		);
		const retireId = randomUUID();
		await db.insert(attempts).values({
			...scope,
			id: retireId,
			kind: "retire",
			version: 1,
			actorId,
			mailboxAddress: `${mailboxId}@example.test`,
			path: "Drafts",
			targetCopy: copy,
		});
		await db
			.update(attempts)
			.set({ state: "submitting" })
			.where(eq(attempts.id, retireId));
		await db
			.update(attempts)
			.set({ state: "unknown" })
			.where(eq(attempts.id, retireId));
		await assert.rejects(
			db
				.update(attempts)
				.set({ state: "queued" })
				.where(eq(attempts.id, retireId)),
		);
		await assert.rejects(
			db.insert(attempts).values({ ...payload, id: randomUUID(), version: 2 }),
		);
		await db
			.update(attempts)
			.set({ state: "completed" })
			.where(eq(attempts.id, retireId));

		await assert.rejects(
			db.insert(attempts).values({ ...payload, id: randomUUID(), version: 2 }),
		);
		await assert.rejects(
			db.insert(attempts).values({
				...scope,
				id: randomUUID(),
				kind: "retire",
				version: 1,
				actorId,
				mailboxAddress: `${mailboxId}@example.test`,
				path: "Drafts",
				targetCopy: copy,
			}),
		);

		// PostgreSQL preserves JSON numeric scale; 10 and 10.0 are one provider UID.
		const decimalCopy = JSON.stringify(copy)
			.replace('"uid":10', '"uid":10.0')
			.replace('"uidValidity":8', '"uidValidity":8.0');
		await assert.rejects(
			db.execute(
				sql`INSERT INTO app.draft_mirror_attempts(id,organization_id,mailbox_id,draft_id,kind,version,actor_id,mailbox_address,path,target_copy) VALUES (${randomUUID()},${organizationId},${mailboxId},${draftId},'retire',1,${actorId},${`${mailboxId}@example.test`},'Drafts',${decimalCopy}::jsonb)`,
			),
			(error) => {
				const cause = (error as { cause?: { code?: string } }).cause;
				return cause?.code === "23505";
			},
		);
		const stale = await db
			.update(attempts)
			.set({ state: "submitting" })
			.where(and(eq(attempts.id, retireId), eq(attempts.state, "queued")))
			.returning({ id: attempts.id });
		assert.equal(stale.length, 0);
	} finally {
		await db
			.delete(organizations)
			.where(inArray(organizations.id, [organizationId, otherOrg]));
		await db.delete(users).where(eq(users.id, actorId));
		await pool.end();
	}
});
