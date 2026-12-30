import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createDatabase } from "@ai-webmail/db/client";
import {
	knowledgeOperations,
	knowledgeRevisions,
	knowledgeSources,
	mailboxes,
	mailboxMemberships,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { eq, inArray } from "drizzle-orm";
import { changeKnowledge, retrieveKnowledge } from "./knowledge";

test("approved scoped knowledge revisions, expiry, rollback, retries and revocation remain disconnected", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const applicationName = `knowledge-${randomUUID()}`;
	url.searchParams.set("application_name", applicationName);
	const { db, pool } = createDatabase(url.href);
	const org = randomUUID(),
		otherOrg = randomUUID(),
		owner = randomUUID(),
		reader = randomUUID(),
		ungranted = randomUUID(),
		box = randomUUID(),
		otherBox = randomUUID();
	const actor = { organizationId: org, userId: owner };
	const sourceId = randomUUID();
	const from = new Date(Date.now() - 86400000).toISOString(),
		until = new Date(Date.now() + 30 * 86400000).toISOString();
	const content = (body: string) => ({
		title: "Synthetic locker price",
		body,
		evidence: "Explicit synthetic shared FAQ; no customer or real venue policy",
		validFrom: from,
		validUntil: until,
	});
	const create = {
		operationId: randomUUID(),
		sourceId,
		expectedVersion: 0,
		reason: "Synthetic owner source",
		action: "create",
		kind: "faq",
		content: content("Default 15 USD"),
	};
	const read = (who = actor, mailbox = box, q = "locker") =>
		retrieveKnowledge(db, who, mailbox, q);
	const change = (v: object, who = actor, mailbox = box) =>
		changeKnowledge(db, who, mailbox, v);
	const approve = (version: number, revisionId: string) => ({
		operationId: randomUUID(),
		sourceId,
		expectedVersion: version,
		reason: "Explicit synthetic policy approval",
		action: "approve",
		revisionId,
		approvedUntil: until,
	});
	const originalFetch = globalThis.fetch;
	let fetches = 0;
	globalThis.fetch = async () => {
		fetches++;
		throw Error("No network is allowed in knowledge foundation");
	};
	try {
		await db.insert(organizations).values([
			{ id: org, name: "Knowledge fixture" },
			{ id: otherOrg, name: "Separate fixture" },
		]);
		await db.insert(users).values(
			[owner, reader, ungranted].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Synthetic",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values([
			{ organizationId: org, userId: owner, role: "owner" },
			{ organizationId: org, userId: reader, role: "member" },
			{ organizationId: org, userId: ungranted, role: "owner" },
			{ organizationId: otherOrg, userId: owner, role: "owner" },
		]);
		await db.insert(mailboxes).values([
			{
				id: box,
				organizationId: org,
				displayName: "Synthetic",
				address: `${box}@example.test`,
			},
			{
				id: otherBox,
				organizationId: otherOrg,
				displayName: "Other",
				address: `${otherBox}@example.test`,
			},
		]);
		await db.insert(mailboxMemberships).values([
			{ organizationId: org, mailboxId: box, userId: owner, role: "manager" },
			{ organizationId: org, mailboxId: box, userId: reader, role: "viewer" },
			{
				organizationId: otherOrg,
				mailboxId: otherBox,
				userId: owner,
				role: "manager",
			},
		]);
		assert.equal(
			(await change(create, { organizationId: org, userId: reader })).status,
			404,
		);
		assert.equal(
			(await change(create, { organizationId: org, userId: ungranted })).status,
			404,
		);
		const created = await change(create);
		assert.equal(created.status, 200);
		assert.equal(created.version, 1);
		assert.deepEqual(await change(create), created);
		assert.equal(
			(await change({ ...create, content: content("Changed retry") })).status,
			409,
		);
		assert.deepEqual((await read()).rows, []);
		assert(created.revisionId);
		const approval = approve(1, created.revisionId);
		assert.equal((await change(approval)).status, 200);
		assert.equal((await read()).rows?.[0].body, "Default 15 USD");
		assert.equal((await read()).rows?.[0].approvedBy, owner);
		assert.equal(
			(
				await db
					.select()
					.from(knowledgeOperations)
					.where(eq(knowledgeOperations.id, approval.operationId))
			)[0].approvedUntil?.toISOString(),
			until,
		);
		assert.equal(
			(await read({ organizationId: org, userId: reader })).rows?.length,
			1,
		);
		assert.equal(
			(await read({ organizationId: org, userId: ungranted })).status,
			404,
		);
		assert.equal(
			(await read({ organizationId: otherOrg, userId: owner }, otherBox)).rows
				?.length,
			0,
		);
		assert.equal(
			(
				await change(
					{ ...approval, sourceId: randomUUID() },
					{ organizationId: otherOrg, userId: owner },
					otherBox,
				)
			).status,
			409,
		);
		const revised = await change({
			...create,
			operationId: randomUUID(),
			action: "revise",
			expectedVersion: 2,
			content: content("Default 20 USD"),
		});
		assert.equal(revised.status, 200);
		assert.equal((await read()).rows?.[0].body, "Default 15 USD");
		assert(revised.revisionId);
		const races = await Promise.all([
			change(approve(3, revised.revisionId)),
			change(approve(3, revised.revisionId)),
		]);
		assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
		assert.equal((await read()).rows?.[0].body, "Default 20 USD");
		assert.equal((await read(actor, box, "15")).rows?.length, 0);
		// Explicit rollback is a new reviewed decision; no revision is overwritten.
		assert.equal((await change(approve(4, created.revisionId))).status, 200);
		assert.equal((await read()).rows?.[0].body, "Default 15 USD");
		assert.equal(
			(
				await db
					.select()
					.from(knowledgeRevisions)
					.where(eq(knowledgeRevisions.sourceId, sourceId))
			).length,
			2,
		);
		assert.equal(
			(
				await db
					.select()
					.from(knowledgeOperations)
					.where(eq(knowledgeOperations.sourceId, sourceId))
			).length,
			5,
		);
		await db
			.update(knowledgeSources)
			.set({ approvedUntil: new Date(Date.now() - 1) })
			.where(eq(knowledgeSources.id, sourceId));
		assert.deepEqual((await read()).rows, []);
		assert.equal((await change(approve(5, revised.revisionId))).status, 200);
		await db
			.update(knowledgeRevisions)
			.set({ validUntil: new Date(Date.now() - 1) })
			.where(eq(knowledgeRevisions.id, revised.revisionId));
		assert.deepEqual(
			(await read()).rows,
			[],
			"Expired current revision must not fall back to historical price",
		);
		const future = await change({
			...create,
			operationId: randomUUID(),
			action: "revise",
			expectedVersion: 6,
			content: {
				...content("Future price"),
				validFrom: new Date(Date.now() + 86400000).toISOString(),
			},
		});
		assert.equal(future.status, 200);
		assert(future.revisionId);
		assert.equal((await change(approve(7, future.revisionId))).status, 200);
		assert.deepEqual((await read()).rows, []);
		assert.equal(
			(
				await change({
					operationId: randomUUID(),
					sourceId,
					expectedVersion: 8,
					action: "revoke",
					reason: "Synthetic source withdrawn",
				})
			).status,
			200,
		);
		assert.deepEqual((await read()).rows, []);
		assert.equal((await change(approve(9, created.revisionId))).status, 409);
		assert.deepEqual(
			await change(create),
			created,
			"Receipt replay never reactivates source",
		);

		// Results are bounded after scoped filtering; SQL wildcard characters are literal text.
		const boundedIds: string[] = [];
		for (let i = 0; i < 11; i++) {
			const id = randomUUID();
			boundedIds.push(id);
			const candidate = {
				...create,
				sourceId: id,
				operationId: randomUUID(),
				content: { ...content("Reserved 100%_literal"), title: `Bounded ${i}` },
			};
			const result = await change(candidate);
			assert.equal(result.status, 200);
			assert(result.revisionId);
			assert.equal(
				(await change({ ...approve(1, result.revisionId), sourceId: id }))
					.status,
				200,
			);
		}
		const limited = await read(actor, box, "100%_literal");
		assert.equal(limited.rows?.length, 10);
		assert.equal(limited.limited, true);
		assert.equal(
			(await read(actor, box, "100%_missing' OR true")).rows?.length,
			0,
		);
		assert.equal((await read(actor, box, "x".repeat(201))).status, 400);
		const wrongSource = await change({
			...approve(2, created.revisionId),
			sourceId: boundedIds[0],
		});
		assert.equal(wrongSource.status, 422);
		assert.equal(
			(
				await change({
					...approve(2, created.revisionId),
					sourceId: boundedIds[0],
					approvedUntil: new Date(Date.now() + 100 * 86400000).toISOString(),
				})
			).status,
			422,
		);
		await assert.rejects(
			pool.query(
				"update app.knowledge_sources set approved_revision_id=$1 where id=$2",
				[created.revisionId, boundedIds[0]],
			),
			(error: unknown) =>
				!!error &&
				typeof error === "object" &&
				"code" in error &&
				error.code === "23503",
		);
		const validTarget = (
			await db
				.select()
				.from(knowledgeSources)
				.where(eq(knowledgeSources.id, boundedIds[0]))
		)[0].approvedRevisionId;
		assert(validTarget);
		for (const badUntil of [
			new Date(Date.now() - 1).toISOString(),
			new Date(Date.now() + 100 * 86400000).toISOString(),
		]) {
			assert.equal(
				(
					await change({
						...approve(2, validTarget),
						sourceId: boundedIds[0],
						approvedUntil: badUntil,
					})
				).status,
				422,
			);
		}
		const beforeVersion = (
			await db
				.select()
				.from(knowledgeSources)
				.where(eq(knowledgeSources.id, boundedIds[0]))
		)[0].version;
		assert.equal(beforeVersion, 2);
		// Revision capacity is all-or-nothing and history is not silently trimmed.
		await db.insert(knowledgeRevisions).values(
			Array.from({ length: 999 }, () => ({
				id: randomUUID(),
				organizationId: org,
				mailboxId: box,
				sourceId: boundedIds[0],
				title: "Synthetic cap",
				body: "Synthetic",
				evidence: "Fixture",
				validFrom: new Date(from),
				validUntil: new Date(until),
				authorId: owner,
			})),
		);
		assert.equal(
			(
				await change({
					...create,
					sourceId: boundedIds[0],
					operationId: randomUUID(),
					action: "revise",
					expectedVersion: 2,
				})
			).status,
			409,
		);
		assert.equal(
			(
				await db
					.select()
					.from(knowledgeSources)
					.where(eq(knowledgeSources.id, boundedIds[0]))
			)[0].version,
			2,
		);
		await db.insert(knowledgeSources).values(
			Array.from({ length: 988 }, () => ({
				id: randomUUID(),
				organizationId: org,
				mailboxId: box,
				kind: "faq",
				version: 1,
				createdBy: owner,
			})),
		);
		assert.equal(
			(
				await change({
					...create,
					sourceId: randomUUID(),
					operationId: randomUUID(),
				})
			).status,
			422,
		);
		// Wait until the mutation is actually blocked, then revoke authority before release.
		for (const loss of ["owner", "mailbox"]) {
			const blocker = await pool.connect();
			let pending: ReturnType<typeof change> | undefined;
			try {
				await blocker.query("begin");
				await blocker.query(
					"select id from app.mailboxes where id=$1 for update",
					[box],
				);
				pending = change(create);
				let waiting = false;
				for (let i = 0; i < 100; i++) {
					const r = await pool.query(
						"select count(*)::int as n from pg_stat_activity where application_name=$1 and wait_event_type='Lock'",
						[applicationName],
					);
					if (r.rows[0].n > 0) {
						waiting = true;
						break;
					}
					await setTimeout(10);
				}
				assert(waiting, "Mutation must reach mailbox lock before revocation");
				if (loss === "owner")
					await blocker.query(
						"update app.organization_memberships set role='member' where organization_id=$1 and user_id=$2",
						[org, owner],
					);
				else
					await blocker.query(
						"delete from app.mailbox_memberships where organization_id=$1 and mailbox_id=$2 and user_id=$3",
						[org, box, owner],
					);
				await blocker.query("commit");
				assert.equal((await pending).status, 404);
			} finally {
				await blocker.query("rollback");
				blocker.release();
				await pending;
			}
			if (loss === "owner") {
				assert.equal(
					(await read()).status,
					200,
					"Demotion alone preserves explicitly granted manual reading",
				);
				await db
					.update(organizationMemberships)
					.set({ role: "owner" })
					.where(eq(organizationMemberships.userId, owner));
			}
		}
		assert.equal((await change(create)).status, 404);
		assert.equal((await read()).status, 404);

		assert.equal(fetches, 0);
	} finally {
		globalThis.fetch = originalFetch;
		await db
			.delete(organizations)
			.where(inArray(organizations.id, [org, otherOrg]));
		await db.delete(users).where(inArray(users.id, [owner, reader, ungranted]));
		await pool.end();
	}
});
