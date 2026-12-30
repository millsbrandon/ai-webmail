import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	authSessions,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	manualReviewProofs,
	organizationMemberships,
	organizations,
	outbox,
	reviewedSubmissionAttempts,
	submissionAcknowledgements,
	users,
} from "@ai-webmail/db/schema";
import {
	createManuallyReviewedIntent,
	manualIntentFingerprint,
} from "@ai-webmail/domain/manual-review-proof";
import { eq, sql } from "drizzle-orm";
import {
	acknowledgementPartition,
	prepareReviewedSubmission,
	recordSubmissionAcknowledgement,
} from "./reviewed-submission";

test("adapter partition requires exact complete disjoint envelope coverage", () => {
	const env = ["one@example.test", "two@example.test"];
	assert.equal(acknowledgementPartition(env, env, [])?.state, "accepted");
	assert.equal(acknowledgementPartition(env, [], env)?.state, "rejected");
	assert.equal(
		acknowledgementPartition(env, [env[0]], [env[1]])?.state,
		"partial",
	);
	for (const [accepted, rejected] of [
		[[], []],
		[[env[0]], []],
		[[env[0]], [env[0]]],
		[[env[0], "unexpected@example.test"], []],
		[[{ address: env[0] }, env[1]], []],
		[undefined, []],
		[env, null],
	])
		assert.equal(acknowledgementPartition(env, accepted, rejected), null);
	assert.equal(
		acknowledgementPartition([env[0], env[0]], [env[0]], [env[0]]),
		null,
	);
});
test("reviewed submission is a one-time claim with immutable MIME and late exact acknowledgement evidence", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const org = randomUUID(),
		box = randomUUID(),
		user = randomUUID(),
		session = randomUUID();
	const scope = { organizationId: org, mailboxId: box },
		actor = { organizationId: org, userId: user };
	const account = {
		...scope,
		user: `${box}@example.test`,
		pass: "unused-synthetic",
		credential: "synthetic-binding",
	};
	const content = {
		recipient: "customer@example.test",
		cc: "copy@example.test",
		bcc: "hidden@example.test",
		subject: "Reviewed fixture",
		body: "Final reviewed text",
		attachments: [
			{
				name: "fixture.txt",
				type: "text/plain",
				size: 7,
				data: Buffer.from("fixture").toString("base64"),
			},
		],
		replyHeaders: null,
		replySourceLogicalId: null,
	};
	const fp = manualIntentFingerprint(content, account.user);
	assert(fp);
	const enqueue = async (age = true) => {
		const id = randomUUID();
		assert.equal(
			(
				await createManuallyReviewedIntent(
					db,
					actor,
					session,
					box,
					{ ...content, id },
					fp.digest,
				)
			).status,
			200,
		);
		if (age)
			await db
				.update(outbox)
				.set({ createdAt: sql`clock_timestamp()-interval '20 seconds'` })
				.where(eq(outbox.id, id));
		return id;
	};
	const state = async (id: string) =>
		(await db.select().from(outbox).where(eq(outbox.id, id)))[0];
	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic submission" });
		await db.insert(users).values({
			id: user,
			userHandle: randomUUID(),
			email: `${user}@example.test`,
			displayName: "Synthetic",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ ...actor, role: "member" });
		await db.insert(mailboxes).values({
			...scope,
			id: box,
			address: account.user,
			displayName: "Synthetic",
		});
		await db
			.insert(mailboxMemberships)
			.values({ ...scope, userId: user, role: "responder" });
		await db
			.insert(mailboxConnections)
			.values({ ...scope, credential: account.credential });
		await db.insert(authSessions).values({
			id: session,
			userId: user,
			tokenHash: randomUUID(),
			csrfTokenHash: randomUUID(),
			idleExpiresAt: new Date(Date.now() + 3600000),
			absoluteExpiresAt: new Date(Date.now() + 86400000),
		});
		const fresh = await enqueue(false);
		assert.equal(
			(await prepareReviewedSubmission(pool, account, fresh)).status,
			409,
		);
		assert.equal((await state(fresh)).state, "queued");
		const nestedId = await enqueue();
		await db.transaction(async (tx) => {
			assert.equal(
				(
					await prepareReviewedSubmission(
						tx as unknown as typeof pool,
						account,
						nestedId,
					)
				).status,
				400,
			);
		});
		assert.equal((await state(nestedId)).state, "queued");
		assert.equal(
			(
				await db
					.select()
					.from(reviewedSubmissionAttempts)
					.where(eq(reviewedSubmissionAttempts.intentId, nestedId))
			).length,
			0,
		);
		const expiringId = await enqueue();
		await db
			.update(manualReviewProofs)
			.set({ expiresAt: sql`clock_timestamp()+interval '2 seconds'` })
			.where(eq(manualReviewProofs.intentId, expiringId));
		let clockQueries = 0,
			pausedAfterRender = false;
		// Test-only pool proxy pauses the real final clock query; no renderer injection.
		const delayedPool = new Proxy(pool, {
			get(target, key) {
				if (key === "connect")
					return async () => {
						const client = await target.connect();
						return new Proxy(client, {
							get(connection, property) {
								if (property === "query")
									return async (...args: unknown[]) => {
										const first = args[0] as string | { text?: string };
										const text =
											typeof first === "string" ? first : first?.text;
										if (
											text === "select clock_timestamp() as now" &&
											++clockQueries === 2
										) {
											pausedAfterRender = true;
											await connection.query(
												"select pg_sleep(greatest(0,extract(epoch from (expires_at-clock_timestamp())))+0.02) from app.manual_review_proofs where intent_id=$1",
												[expiringId],
											);
										}
										return Reflect.apply(connection.query, connection, args);
									};
								const value = Reflect.get(connection, property);
								return typeof value === "function"
									? value.bind(connection)
									: value;
							},
						});
					};
				const value = Reflect.get(target, key);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		assert.equal(
			(await prepareReviewedSubmission(delayedPool, account, expiringId))
				.status,
			409,
		);
		assert(pausedAfterRender);
		assert.equal((await state(expiringId)).state, "queued");
		assert.equal(
			(
				await db
					.select()
					.from(reviewedSubmissionAttempts)
					.where(eq(reviewedSubmissionAttempts.intentId, expiringId))
			).length,
			0,
		);
		const id = await enqueue();
		const results = await Promise.all([
			prepareReviewedSubmission(pool, account, id),
			prepareReviewedSubmission(pool, account, id),
		]);
		const prepared = results.find((r) => r.status === 200);
		assert(prepared && prepared.status === 200);
		assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
		assert.equal((await state(id)).state, "submitting");
		assert.equal(
			prepared.attempt.mimeDigest,
			createHash("sha256").update(prepared.raw).digest("hex"),
		);
		assert.equal(prepared.attempt.payloadDigest, fp.digest);
		const wire = prepared.raw.toString("utf8");
		assert(!/^Bcc:/im.test(wire));
		assert(!wire.includes("hidden@example.test"));
		assert(wire.includes("fixture.txt"));
		assert(wire.includes("Final reviewed text"));
		assert.deepEqual(prepared.attempt.envelope, fp.envelope);
		const ack = {
			...scope,
			attemptId: prepared.attempt.id,
			sender: account.user,
			envelope: fp.envelope,
			raw: prepared.raw,
			accepted: fp.envelope,
			rejected: [],
			observedAt: new Date(),
		};
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...ack,
					raw: Buffer.from("wrong MIME"),
				})
			).status,
			409,
		);
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...ack,
					sender: "wrong@example.test",
				})
			).status,
			409,
		);
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...ack,
					mailboxId: randomUUID(),
				})
			).status,
			404,
		);
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...ack,
					attemptId: randomUUID(),
				})
			).status,
			404,
		);
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...ack,
					observedAt: new Date(prepared.attempt.preparedAt.getTime() - 1),
				})
			).status,
			409,
		);
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...ack,
					observedAt: new Date(Date.now() + 86400000),
				})
			).status,
			409,
		);
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...ack,
					accepted: [fp.envelope[0]],
				})
			).status,
			400,
		);
		const acks = await Promise.all([
			recordSubmissionAcknowledgement(db, ack),
			recordSubmissionAcknowledgement(db, ack),
		]);
		assert(acks.every((r) => r.status === 200));
		assert.equal(acks.filter((r) => r.status === 200 && !r.replayed).length, 1);
		const saved = acks[0];
		assert(saved.status === 200);
		assert.equal(saved.acknowledgement.state, "accepted");
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...ack,
					accepted: [],
					rejected: fp.envelope,
				})
			).status,
			409,
		);
		// Sent reconciliation is independent of already-observed SMTP acknowledgement.
		await db
			.update(outbox)
			.set({ state: "sent_copy_failed" })
			.where(eq(outbox.id, id));
		assert.equal((await recordSubmissionAcknowledgement(db, ack)).status, 200);
		for (const kind of ["partial", "rejected"] as const) {
			const item = await prepareReviewedSubmission(
				pool,
				account,
				await enqueue(),
			);
			assert(item.status === 200);
			const result = await recordSubmissionAcknowledgement(db, {
				...ack,
				attemptId: item.attempt.id,
				raw: item.raw,
				observedAt: new Date(),
				accepted: kind === "partial" ? [fp.envelope[0]] : [],
				rejected: kind === "partial" ? fp.envelope.slice(1) : fp.envelope,
			});
			assert(result.status === 200);
			assert.equal(result.acknowledgement.state, kind);
		}
		// A crash/persistence error never makes the already-prepared submission replayable.
		const crashedId = await enqueue(),
			crashed = await prepareReviewedSubmission(pool, account, crashedId);
		assert(crashed.status === 200);
		const crashAck = {
			...ack,
			attemptId: crashed.attempt.id,
			raw: crashed.raw,
			observedAt: new Date(),
		};
		await assert.rejects(
			db.transaction(async (tx) => {
				assert.equal(
					(await recordSubmissionAcknowledgement(tx, crashAck)).status,
					200,
				);
				throw new Error("synthetic storage rollback");
			}),
			/synthetic storage rollback/,
		);
		assert.equal(
			(
				await db
					.select()
					.from(submissionAcknowledgements)
					.where(eq(submissionAcknowledgements.attemptId, crashed.attempt.id))
			).length,
			0,
		);
		assert.equal(
			(await prepareReviewedSubmission(pool, account, crashedId)).status,
			409,
		);
		assert.equal((await state(crashedId)).state, "submitting");
		const blockedId = await enqueue();
		assert.equal(
			(
				await prepareReviewedSubmission(
					pool,
					{ ...account, credential: "different" },
					blockedId,
				)
			).status,
			404,
		);
		assert.equal(
			(
				await prepareReviewedSubmission(
					pool,
					{ ...account, user: "different@example.test" },
					blockedId,
				)
			).status,
			404,
		);
		await db
			.update(outbox)
			.set({ scheduledAt: new Date(Date.now() - 1000) })
			.where(eq(outbox.id, blockedId));
		assert.equal(
			(await prepareReviewedSubmission(pool, account, blockedId)).status,
			409,
		);
		await db
			.update(outbox)
			.set({ scheduledAt: null, state: "cancelled" })
			.where(eq(outbox.id, blockedId));
		assert.equal(
			(await prepareReviewedSubmission(pool, account, blockedId)).status,
			409,
		);
		await db
			.update(outbox)
			.set({ state: "queued", body: "changed" })
			.where(eq(outbox.id, blockedId));
		assert.equal(
			(await prepareReviewedSubmission(pool, account, blockedId)).status,
			409,
		);
		await db
			.update(outbox)
			.set({ body: content.body })
			.where(eq(outbox.id, blockedId));
		await db
			.update(manualReviewProofs)
			.set({ revokedAt: new Date() })
			.where(eq(manualReviewProofs.intentId, blockedId));
		assert.equal(
			(await prepareReviewedSubmission(pool, account, blockedId)).status,
			409,
		);
		await db
			.update(manualReviewProofs)
			.set({
				revokedAt: null,
				reviewedAt: sql`clock_timestamp()-interval '2 days'`,
				expiresAt: sql`clock_timestamp()-interval '1 day'`,
			})
			.where(eq(manualReviewProofs.intentId, blockedId));
		assert.equal(
			(await prepareReviewedSubmission(pool, account, blockedId)).status,
			409,
		);
		// Logout does not cancel an otherwise authorized queued intent; grant loss does.
		const logoutId = await enqueue();
		await db
			.update(authSessions)
			.set({ revokedAt: new Date() })
			.where(eq(authSessions.id, session));
		assert.equal(
			(await prepareReviewedSubmission(pool, account, logoutId)).status,
			200,
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.mailboxId, box));
		assert.equal(
			(await prepareReviewedSubmission(pool, account, fresh)).status,
			404,
		);
		await db
			.update(mailboxConnections)
			.set({ credential: "rotated" })
			.where(eq(mailboxConnections.mailboxId, box));
		await db.delete(outbox).where(eq(outbox.id, crashedId));
		// Record the earlier observed result after source deletion, logout, grant and credential changes.
		const late = await recordSubmissionAcknowledgement(db, crashAck);
		assert(late.status === 200);
		assert.equal(
			late.acknowledgement.observedAt.getTime(),
			crashAck.observedAt.getTime(),
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedSubmissionAttempts)
					.where(eq(reviewedSubmissionAttempts.id, crashed.attempt.id))
			).length,
			1,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, org));
		await db.delete(authSessions).where(eq(authSessions.userId, user));
		await db.delete(users).where(eq(users.id, user));
		await pool.end();
	}
});
