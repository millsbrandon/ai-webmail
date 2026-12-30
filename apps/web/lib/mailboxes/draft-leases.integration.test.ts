import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import * as schema from "@ai-webmail/db/schema";
import {
	drafts,
	mailboxes,
	mailboxMemberships,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { draftOperation } from "./drafts";

test("draft reservations fence tabs, expiry, delayed generations, scoped access and reviewed send retries", async () => {
	const { db, pool } = createDatabase(process.env.DATABASE_URL ?? "");
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		owner = randomUUID(),
		member = randomUUID(),
		stranger = randomUUID(),
		id = randomUUID();
	const actor = { organizationId, userId: owner },
		other = { organizationId, userId: member };
	const content = {
		format: "mail-v1" as const,
		recipient: "owned@example.test",
		subject: "Lease fixture",
		body: "Original",
		attachments: [],
	};
	const a = randomUUID(),
		b = randomUUID(),
		c = randomUUID();
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Lease fixture" });
		await db.insert(users).values(
			[owner, member, stranger].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Fixture",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values(
			[owner, member, stranger].map((userId) => ({
				organizationId,
				userId,
				role: "member" as const,
			})),
		);
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: `${mailboxId}@example.test`,
			displayName: "Fixture",
		});
		await db.insert(mailboxMemberships).values(
			[owner, member].map((userId) => ({
				organizationId,
				mailboxId,
				userId,
				role: "responder" as const,
			})),
		);
		const op = async (
			kind:
				| "acquire_draft"
				| "renew_draft"
				| "release_draft"
				| "send_draft"
				| "discard_draft",
			leaseToken: string,
			version = 1,
			who = actor,
		) => {
			const [current] = await db
				.select({ revision: drafts.leaseRevision })
				.from(drafts)
				.where(eq(drafts.id, id));
			return draftOperation(db, who, mailboxId, {
				kind,
				id,
				version,
				leaseToken,
				leaseRevision: current?.revision,
			});
		};
		const save = (
			leaseToken: string | undefined,
			version: number,
			who = actor,
		) =>
			draftOperation(db, who, mailboxId, {
				kind: "save_draft",
				id,
				version,
				leaseToken,
				content,
			});
		assert.equal((await save(a, 0)).status, 200);
		assert.equal((await op("acquire_draft", a)).status, 200); // same active request retry
		assert.equal((await op("acquire_draft", b)).status, 409); // same actor, different tab
		assert.equal((await op("acquire_draft", b, 1, other)).status, 409);
		assert.equal((await save(undefined, 1)).status, 409);
		assert.equal((await save(b, 1)).status, 409);
		assert.equal((await op("send_draft", b)).status, 409);
		assert.equal((await op("discard_draft", b)).status, 409);
		assert.equal(
			(await op("acquire_draft", b, 1, { organizationId, userId: stranger }))
				.status,
			404,
		);
		assert.equal(
			(
				await draftOperation(db, actor, randomUUID(), {
					kind: "acquire_draft",
					leaseRevision: randomUUID(),
					id,
					version: 1,
					leaseToken: b,
				})
			).status,
			404,
		);
		assert.equal((await op("renew_draft", a)).status, 200);
		const [originalLease] = await db
			.select()
			.from(drafts)
			.where(eq(drafts.id, id));
		await db
			.update(drafts)
			.set({ leaseExpiresAt: new Date(0) })
			.where(eq(drafts.id, id));
		assert.equal((await op("renew_draft", a)).status, 409);
		assert.equal((await op("acquire_draft", a)).status, 409); // expired generation cannot revive
		assert.equal((await save(a, 1)).status, 409);
		const competing = await Promise.all([
			op("acquire_draft", b, 1, other),
			op("acquire_draft", c, 1, other),
		]);
		assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409]);
		let winner = competing[0].status === 200 ? b : c;
		assert.equal((await op("release_draft", a)).status, 409); // delayed release cannot end new generation
		assert.equal((await save(a, 1)).status, 409); // delayed write, unchanged version
		assert.equal((await op("renew_draft", winner, 1, other)).status, 200);
		assert.equal((await op("release_draft", winner, 1, other)).status, 200);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "acquire_draft",
					id,
					version: 1,
					leaseToken: a,
					leaseRevision: originalLease.leaseRevision,
				})
			).status,
			409,
		);
		winner = randomUUID();
		assert.equal((await op("acquire_draft", winner, 1, other)).status, 200);
		assert.equal((await save(winner, 1, other)).status, 200);
		assert.equal((await save(winner, 1, other)).status, 409); // versions still authoritative
		assert.equal((await op("release_draft", winner, 2, other)).status, 200);
		assert.equal((await save(undefined, 2)).status, 409); // released row is still managed
		assert.equal((await op("acquire_draft", winner, 2, other)).status, 409);
		// A replay of A's original acquire must stay invalid after B released,
		// even though the original request was authorized and the token is different.
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "acquire_draft",
					id,
					version: 2,
					leaseToken: a,
					leaseRevision: originalLease.leaseRevision,
				})
			).status,
			409,
		);
		const next = randomUUID();
		assert.equal((await op("acquire_draft", next, 1)).status, 409); // comparison went stale
		assert.equal((await op("acquire_draft", next, 2)).status, 200);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, owner));
		assert.equal((await op("renew_draft", next, 2)).status, 404);
		assert.equal((await save(next, 2)).status, 404);
		assert.equal((await op("send_draft", next, 2)).status, 404);
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId: owner, role: "responder" });
		assert.equal((await op("send_draft", next, 2)).status, 200);
		assert.equal((await op("send_draft", next, 2)).status, 200);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, id))).length,
			1,
		);
		// Schema refuses partial leases; legacy rows can acquire before editing.
		const legacy = randomUUID(),
			legacyToken = randomUUID();
		await db.insert(drafts).values({
			id: legacy,
			organizationId,
			mailboxId,
			authorId: owner,
			editorId: owner,
			content: {
				...content,
				attachments: [
					{
						name: "large.txt",
						type: "text/plain",
						size: 1024 * 1024,
						data: Buffer.alloc(1024 * 1024, 65).toString("base64"),
					},
				],
			},
		});

		const leaseReads: { query: string; params: unknown[] }[] = [];
		const observedDb = drizzle(pool, {
			schema,
			logger: {
				logQuery(query, params) {
					if (
						query.includes('from "app"."drafts"') &&
						query.includes("for update")
					)
						leaseReads.push({ query, params });
				},
			},
		});
		await assert.rejects(
			db
				.update(drafts)
				.set({ leaseActorId: owner })
				.where(eq(drafts.id, legacy)),
			(error: unknown) =>
				error instanceof Error &&
				error.cause instanceof Error &&
				error.cause.message.includes("drafts_complete_lease"),
		);
		assert.equal(
			(
				await draftOperation(observedDb, actor, mailboxId, {
					kind: "acquire_draft",
					id: legacy,
					version: 1,
					leaseToken: legacyToken,
					leaseRevision: (
						await db.select().from(drafts).where(eq(drafts.id, legacy))
					)[0].leaseRevision,
				})
			).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id: legacy,
					version: 1,
					content,
				})
			).status,
			409,
		);
		for (const kind of ["renew_draft", "release_draft"] as const)
			assert.equal(
				(
					await draftOperation(observedDb, actor, mailboxId, {
						kind,
						id: legacy,
						version: 1,
						leaseToken: legacyToken,
					})
				).status,
				200,
			);
		assert.equal(leaseReads.length, 3);
		// Replay the actual recorded SELECT against this synthetic row to measure
		// its PostgreSQL result envelope, not just the HTTP response projection.
		for (const read of leaseReads) {
			const returned = await pool.query(read.query, read.params);
			assert.equal(returned.rowCount, 1);
			assert.ok(
				Buffer.byteLength(JSON.stringify(returned.rows)) < 2048,
				"Lease read must stay bounded independently of 1MiB attachment",
			);
		}
	} finally {
		await db.delete(outbox).where(eq(outbox.organizationId, organizationId));
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(inArray(users.id, [owner, member, stranger]));
		await pool.end();
	}
});
