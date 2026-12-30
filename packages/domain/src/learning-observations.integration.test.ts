import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createDatabase } from "@ai-webmail/db/client";
import {
	learningObservationReceipts,
	learningObservations,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { eq, inArray } from "drizzle-orm";
import {
	type ObservationRequest,
	recordLearningObservation,
} from "./learning-observations";

test("evidence-only observations preserve scope, source changes, canonical identity and exact actor receipts", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const applicationName = `observe-${randomUUID()}`;
	url.searchParams.set("application_name", applicationName);
	const { db, pool } = createDatabase(url.href);
	const org = randomUUID(),
		box = randomUUID(),
		otherBox = randomUUID(),
		a = randomUUID(),
		b = randomUUID(),
		ungranted = randomUUID(),
		message = randomUUID(),
		intent = randomUUID();
	const actor = { organizationId: org, userId: a },
		scope = { organizationId: org, mailboxId: box };
	const observe = (r: ObservationRequest, who = actor, mailbox = box) =>
		recordLearningObservation(db, who, mailbox, r);
	const request: ObservationRequest = {
		id: randomUUID(),
		sourceType: "observed_message",
		sourceId: message,
	};
	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic observation" });
		await db.insert(users).values(
			[a, b, ungranted].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Synthetic",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values(
			[a, b, ungranted].map((userId) => ({
				organizationId: org,
				userId,
				role: userId === ungranted ? ("owner" as const) : ("member" as const),
			})),
		);
		await db.insert(mailboxes).values(
			[box, otherBox].map((id) => ({
				id,
				organizationId: org,
				address: `${id}@example.test`,
				displayName: "Synthetic",
			})),
		);
		await db.insert(mailboxMemberships).values([
			{ ...scope, userId: a, role: "manager" },
			{ ...scope, userId: b, role: "viewer" },
			{ organizationId: org, mailboxId: otherBox, userId: a, role: "viewer" },
		]);
		await db.insert(mailFolders).values({
			...scope,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		await db.insert(mailMessages).values({
			...scope,
			id: message,
			path: "INBOX",
			uidValidity: 1,
			uid: 1,
			contentHash: "a".repeat(64),
			size: 12,
			flags: [],
			importReason: "initial_history",
			subject: "Private synthetic subject",
			sender: "synthetic@example.test",
			receivedAt: new Date("2026-01-01T00:00:00.000Z"),
			body: "Synthetic",
			truncated: false,
			attachmentCount: 0,
		});
		assert.equal(
			(await observe(request, { organizationId: org, userId: ungranted }))
				.status,
			404,
		);
		const results = await Promise.all([observe(request), observe(request)]);
		assert(results.every((r) => r.status === 200));
		const original = results[0].observation;
		assert(original);
		assert.equal(results[1].observation?.id, original.id);
		assert.equal(original.outcome, "evidence_only");
		assert.equal(original.metadata.humanReviewVerified, false);
		assert(!JSON.stringify(original.metadata).includes("Private synthetic"));
		const otherRequest = { ...request, id: randomUUID() };
		const other = await observe(otherRequest, {
			organizationId: org,
			userId: b,
		});
		assert.equal(other.observation?.id, original.id);
		assert.equal(other.observation?.observedBy, a);
		const [otherReceipt] = await db
			.select()
			.from(learningObservationReceipts)
			.where(eq(learningObservationReceipts.id, otherRequest.id));
		assert.equal(otherReceipt.actorId, b);
		assert.equal(
			(await observe(request, { organizationId: org, userId: b })).status,
			409,
		);
		assert.equal((await observe(request, actor, otherBox)).status, 409);
		assert.equal(
			(await observe({ ...request, sourceId: randomUUID() })).status,
			409,
		);
		await db
			.update(mailMessages)
			.set({ flags: ["\\Seen"] })
			.where(eq(mailMessages.id, message));
		const changed = await observe({ ...request, id: randomUUID() });
		assert.equal(changed.status, 200);
		assert.notEqual(
			changed.observation?.snapshotDigest,
			original.snapshotDigest,
		);
		assert.equal((await observe(request)).observation?.id, original.id);
		await db
			.update(mailMessages)
			.set({ flags: ["x".repeat(16385)] })
			.where(eq(mailMessages.id, message));
		assert.equal((await observe({ ...request, id: randomUUID() })).status, 422);
		await db.delete(mailMessages).where(eq(mailMessages.id, message));
		assert.equal((await observe(request)).observation?.id, original.id);
		assert.equal((await observe({ ...request, id: randomUUID() })).status, 404);
		await db.insert(outbox).values({
			...scope,
			id: intent,
			userId: a,
			recipient: "owned@example.test",
			subject: "Synthetic",
			body: "Exact final body",
			attachments: [
				{
					name: "fixture.txt",
					type: "text/plain",
					size: 7,
					data: Buffer.from("fixture").toString("base64"),
				},
			],
		});
		const outgoing: ObservationRequest = {
			id: randomUUID(),
			sourceType: "outbox_snapshot",
			sourceId: intent,
		};
		assert.equal(
			(await observe(outgoing, { organizationId: org, userId: b })).status,
			404,
		);
		const queued = await observe(outgoing);
		assert.equal(queued.observation?.metadata.sourceState, "queued");
		assert.equal(queued.observation?.metadata.acceptedAt, null);
		await db
			.update(outbox)
			.set({
				state: "sent_copy_failed",
				submissionStartedAt: new Date("2026-01-01T00:00:00.000Z"),
				deliveryResult: {
					accepted: ["owned@example.test"],
					rejected: [],
					sentCopySaved: false,
				},
			})
			.where(eq(outbox.id, intent));
		const accepted = await observe({ ...outgoing, id: randomUUID() });
		assert.equal(accepted.observation?.metadata.acceptedCount, 1);
		assert.equal(accepted.observation?.metadata.acceptedAt, null);
		assert.equal(accepted.observation?.metadata.senderIdentityVerified, false);
		assert.equal(accepted.observation?.outcome, "evidence_only");
		assert.notEqual(accepted.observation?.id, queued.observation?.id);
		await db
			.update(outbox)
			.set({ body: "Changed bytes" })
			.where(eq(outbox.id, intent));
		const edited = await observe({ ...outgoing, id: randomUUID() });
		assert.notEqual(
			edited.observation?.snapshotDigest,
			accepted.observation?.snapshotDigest,
		);
		await db
			.update(outbox)
			.set({ body: "x".repeat(400001) })
			.where(eq(outbox.id, intent));
		assert.equal(
			(await observe({ ...outgoing, id: randomUUID() })).status,
			422,
		);
		await db
			.update(outbox)
			.set({ body: "Changed bytes" })
			.where(eq(outbox.id, intent));
		await db
			.update(outbox)
			.set({
				replyHeaders: {
					inReplyTo: "synthetic@example.test",
					references: Array.from({ length: 600 }, () => "x".repeat(500)),
				},
			})
			.where(eq(outbox.id, intent));
		assert.equal(
			(await observe({ ...outgoing, id: randomUUID() })).status,
			422,
		);
		await db
			.update(outbox)
			.set({ replyHeaders: null })
			.where(eq(outbox.id, intent));
		// Canonical source snapshot digest is independent of the caller session timezone.
		const tzUrl = new URL(url);
		tzUrl.searchParams.set("options", "-c timezone=Pacific/Auckland");
		const alternate = createDatabase(tzUrl.href);
		try {
			assert.equal(
				(
					await recordLearningObservation(alternate.db, actor, box, {
						...outgoing,
						id: randomUUID(),
					})
				).observation?.id,
				edited.observation?.id,
			);
		} finally {
			await alternate.pool.end();
		}
		const timeBlocker = await pool.connect();
		let delayed: ReturnType<typeof observe> | undefined;
		const delayedRequest = { ...outgoing, id: randomUUID() };
		try {
			await timeBlocker.query("begin");
			await timeBlocker.query(
				"select id from app.mailboxes where id=$1 for update",
				[box],
			);
			delayed = observe(delayedRequest);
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
			assert(waiting);
			const transition = await timeBlocker.query(
				"update app.outbox set body='Transition during locked observation' where id=$1 returning clock_timestamp() as changed_at",
				[intent],
			);
			await timeBlocker.query("commit");
			const observed = await delayed;
			assert.equal(observed.status, 200);
			assert(observed.observation);
			assert(
				observed.observation.observedAt.getTime() >=
					transition.rows[0].changed_at.getTime(),
			);
			const [receipt] = await db
				.select()
				.from(learningObservationReceipts)
				.where(eq(learningObservationReceipts.id, delayedRequest.id));
			assert(receipt.createdAt >= observed.observation.observedAt);
		} finally {
			await timeBlocker.query("rollback");
			timeBlocker.release();
			await delayed;
		}
		const [before] = await db
			.select({ id: learningObservations.id })
			.from(learningObservations)
			.where(eq(learningObservations.id, original.id));
		assert(before);
		const count = await pool.query(
			"select count(*)::int as n from app.learning_observation_receipts where mailbox_id=$1",
			[box],
		);
		await pool.query(
			"insert into app.learning_observation_receipts(id,organization_id,mailbox_id,actor_id,source_type,source_id,observation_id) select gen_random_uuid(),$1,$2,$3,'outbox_snapshot',$4,$5 from generate_series(1,$6)",
			[org, box, a, intent, edited.observation?.id, 10000 - count.rows[0].n],
		);
		assert.equal(
			(await observe({ ...outgoing, id: randomUUID() })).status,
			422,
		);
		assert.equal((await observe(outgoing)).status, 200);
		// Recheck access after an actual mailbox-lock wait, before even exact receipt replay.
		const blocker = await pool.connect();
		let pending: ReturnType<typeof observe> | undefined;
		try {
			await blocker.query("begin");
			await blocker.query(
				"select id from app.mailboxes where id=$1 for update",
				[box],
			);
			pending = observe(outgoing);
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
			assert(waiting);
			await blocker.query(
				"delete from app.mailbox_memberships where organization_id=$1 and mailbox_id=$2 and user_id=$3",
				[org, box, a],
			);
			await blocker.query("commit");
			assert.equal((await pending).status, 404);
		} finally {
			await blocker.query("rollback");
			blocker.release();
			await pending;
		}
		assert.equal((await observe(outgoing)).status, 404);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, org));
		await db.delete(users).where(inArray(users.id, [a, b, ungranted]));
		await pool.end();
	}
});
