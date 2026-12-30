import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	authSessions,
	mailboxes,
	mailboxMemberships,
	manualReviewProofs,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { eq, sql } from "drizzle-orm";
import {
	createManuallyReviewedIntent,
	manualIntentFingerprint,
} from "./manual-review-proof";

test("manual review proof is atomic with new intent, binds bytes/session/sender and never backfills legacy rows", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const org = randomUUID(),
		box = randomUUID(),
		user = randomUUID(),
		session = randomUUID();
	const actor = { organizationId: org, userId: user },
		scope = { organizationId: org, mailboxId: box };
	const sender = `${box}@example.test`;
	const content = {
		recipient: "customer@example.test",
		cc: "staff@example.test",
		bcc: "private@example.test",
		subject: "Synthetic final reviewed reply",
		body: "Reviewed fixture only",
		attachments: [
			{
				name: "fixture.txt",
				type: "text/plain",
				size: 7,
				data: Buffer.from("fixture").toString("base64"),
			},
		],
		replyHeaders: {
			inReplyTo: "question@example.test",
			references: ["root@example.test"],
		},
		replySourceLogicalId: null,
	};
	const fingerprint = manualIntentFingerprint(content, sender);
	assert(fingerprint);
	const enqueue = (
		id: string,
		digest = fingerprint.digest,
		body = content.body,
	) =>
		createManuallyReviewedIntent(
			db,
			actor,
			session,
			box,
			{ ...content, id, body },
			digest,
		);

	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic review proof" });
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
		await db
			.insert(mailboxes)
			.values({ ...scope, id: box, address: sender, displayName: "Synthetic" });
		await db
			.insert(mailboxMemberships)
			.values({ ...scope, userId: user, role: "responder" });
		await db.insert(authSessions).values({
			id: session,
			userId: user,
			tokenHash: randomUUID(),
			csrfTokenHash: randomUUID(),
			idleExpiresAt: new Date(Date.now() + 3600000),
			absoluteExpiresAt: new Date(Date.now() + 86400000),
		});
		const intent = randomUUID();
		const concurrent = await Promise.all([enqueue(intent), enqueue(intent)]);
		assert(concurrent.every((r) => r.status === 200));
		const proof = concurrent[0].proof;
		assert(proof);
		assert.equal(proof.origin, "manual_reviewed");
		assert.equal(proof.sender, sender);
		assert.deepEqual(proof.envelope, [
			"customer@example.test",
			"staff@example.test",
			"private@example.test",
		]);
		assert.equal(proof.sessionId, session);
		assert.equal(
			(
				await db
					.select()
					.from(manualReviewProofs)
					.where(eq(manualReviewProofs.intentId, intent))
			).length,
			1,
		);
		// Different new intents on the same mailbox must not deadlock during FK/share locking.
		assert(
			(await Promise.all([enqueue(randomUUID()), enqueue(randomUUID())])).every(
				(r) => r.status === 200,
			),
		);
		const rolledBack = randomUUID();
		await assert.rejects(
			db.transaction(async (tx) => {
				assert.equal(
					(
						await createManuallyReviewedIntent(
							tx,
							actor,
							session,
							box,
							{ ...content, id: rolledBack },
							fingerprint.digest,
						)
					).status,
					200,
				);
				throw new Error("Synthetic outer transaction rollback");
			}),
			/Synthetic outer transaction rollback/,
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, rolledBack))).length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(manualReviewProofs)
					.where(eq(manualReviewProofs.intentId, rolledBack))
			).length,
			0,
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.mailboxId, box));
		assert.equal((await enqueue(intent)).status, 404);
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(eq(mailboxMemberships.mailboxId, box));
		const expiringIntent = randomUUID(),
			expiringSession = randomUUID();
		await db.insert(authSessions).values({
			id: expiringSession,
			userId: user,
			tokenHash: randomUUID(),
			csrfTokenHash: randomUUID(),
			idleExpiresAt: sql`clock_timestamp() + interval '2 seconds'`,
			absoluteExpiresAt: sql`clock_timestamp() + interval '1 hour'`,
		});
		const blocker = await pool.connect();
		try {
			await blocker.query("begin");
			await blocker.query(
				`insert into app.outbox (id, organization_id, mailbox_id, user_id, recipient, subject, body) values ($1,$2,$3,$4,'fixture@example.test','fixture','fixture')`,
				[expiringIntent, org, box, user],
			);
			const pending = createManuallyReviewedIntent(
				db,
				actor,
				expiringSession,
				box,
				{ ...content, id: expiringIntent },
				fingerprint.digest,
			);
			let waiting = false;
			for (let i = 0; i < 100; i++) {
				const result = await blocker.query(
					`select 1 from pg_locks waiting join pg_locks held on waiting.transactionid=held.transactionid where not waiting.granted and held.granted and held.pid=pg_backend_pid() and waiting.locktype='transactionid'`,
				);
				if (result.rowCount) {
					waiting = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			// Hold the conflicting insert until the checked session has expired.
			await blocker.query(
				"select pg_sleep(greatest(0, extract(epoch from (idle_expires_at-clock_timestamp()))) + 0.02) from app.auth_sessions where id=$1",
				[expiringSession],
			);
			await blocker.query("rollback");
			const expiredResult = await pending;
			assert(waiting, "constructor must actually wait on the competing insert");
			assert.equal(expiredResult.status, 404);
		} finally {
			await blocker.query("rollback");
			blocker.release();
		}
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, expiringIntent)))
				.length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(manualReviewProofs)
					.where(eq(manualReviewProofs.intentId, expiringIntent))
			).length,
			0,
		);
		const delayedIntent = randomUUID();
		const delayBlocker = await pool.connect();
		try {
			await delayBlocker.query("begin");
			await delayBlocker.query(
				`insert into app.outbox (id, organization_id, mailbox_id, user_id, recipient, subject, body) values ($1,$2,$3,$4,'fixture@example.test','fixture','fixture')`,
				[delayedIntent, org, box, user],
			);
			const pending = enqueue(delayedIntent);
			let waiting = false;
			for (let i = 0; i < 100; i++) {
				const result = await delayBlocker.query(
					`select 1 from pg_locks waiting join pg_locks held on waiting.transactionid=held.transactionid where not waiting.granted and held.granted and held.pid=pg_backend_pid() and waiting.locktype='transactionid'`,
				);
				if (result.rowCount) {
					waiting = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			await delayBlocker.query("select pg_sleep(0.05)");
			const release = await delayBlocker.query(
				"select clock_timestamp() as now",
			);
			await delayBlocker.query("rollback");
			const delayed = await pending;
			assert(waiting);
			assert.equal(delayed.status, 200);
			const [row] = await db
				.select()
				.from(outbox)
				.where(eq(outbox.id, delayedIntent));
			assert(row.createdAt >= release.rows[0].now);
			assert.equal(
				row.createdAt.getTime(),
				delayed.proof?.reviewedAt.getTime(),
			);
			const replayed = await enqueue(delayedIntent);
			assert.equal(
				replayed.proof?.reviewedAt.getTime(),
				delayed.proof?.reviewedAt.getTime(),
			);
		} finally {
			await delayBlocker.query("rollback");
			delayBlocker.release();
		}
		const altered = randomUUID();
		assert.equal(
			(await enqueue(altered, fingerprint.digest, "Edited after review"))
				.status,
			409,
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, altered))).length,
			0,
		);
		const wrongSender = manualIntentFingerprint(content, "other@example.test");
		assert(wrongSender);
		assert.equal((await enqueue(randomUUID(), wrongSender.digest)).status, 409);
		const modifiedFile = manualIntentFingerprint(
			{
				...content,
				attachments: [
					{
						...content.attachments[0],
						data: Buffer.from("changed").toString("base64"),
					},
				],
			},
			sender,
		);
		assert(modifiedFile);
		assert.notEqual(modifiedFile.digest, fingerprint.digest);
		const legacy = randomUUID();
		await db
			.insert(outbox)
			.values({ ...scope, ...content, id: legacy, userId: user });
		assert.equal(
			(
				await db.transaction((tx) =>
					createManuallyReviewedIntent(
						tx,
						actor,
						session,
						box,
						{ ...content, id: legacy },
						fingerprint.digest,
					),
				)
			).status,
			409,
		);
		assert.equal(
			(
				await db
					.select()
					.from(manualReviewProofs)
					.where(eq(manualReviewProofs.intentId, legacy))
			).length,
			0,
		);
		// A row inserted after our transaction began and updated here is still legacy.
		// Transaction IDs/timestamps cannot establish ownership of the INSERT.
		const concurrentLegacy = randomUUID();
		await db.transaction(async (tx) => {
			await tx.execute(sql`select transaction_timestamp()`);
			await db.insert(outbox).values({
				...scope,
				...content,
				id: concurrentLegacy,
				userId: user,
				createdAt: sql`clock_timestamp()`,
			});
			await tx
				.update(outbox)
				.set({ body: content.body })
				.where(eq(outbox.id, concurrentLegacy));
			assert.equal(
				(
					await createManuallyReviewedIntent(
						tx,
						actor,
						session,
						box,
						{ ...content, id: concurrentLegacy },
						fingerprint.digest,
					)
				).status,
				409,
			);
		});
		assert.equal(
			(
				await db
					.select()
					.from(manualReviewProofs)
					.where(eq(manualReviewProofs.intentId, concurrentLegacy))
			).length,
			0,
		);
		const changedReply = manualIntentFingerprint(
			{
				...content,
				replyHeaders: {
					...content.replyHeaders,
					inReplyTo: "different@example.test",
				},
			},
			sender,
		);
		assert(changedReply);
		assert.notEqual(changedReply.digest, fingerprint.digest);
		const invalid = randomUUID();
		await db.transaction(async (tx) => {
			await tx.insert(outbox).values({
				...scope,
				...content,
				id: invalid,
				userId: user,
				state: "submitting",
				createdAt: sql`clock_timestamp()`,
			});
			assert.equal(
				(
					await createManuallyReviewedIntent(
						tx,
						actor,
						session,
						box,
						{ ...content, id: invalid },
						fingerprint.digest,
					)
				).status,
				409,
			);
		});
		await db
			.update(outbox)
			.set({ body: "Later mutation" })
			.where(eq(outbox.id, intent));
		const replay = await db.transaction((tx) =>
			createManuallyReviewedIntent(
				tx,
				actor,
				session,
				box,
				{ ...content, id: intent },
				fingerprint.digest,
			),
		);
		assert.equal(replay.proof?.payloadDigest, proof.payloadDigest);
		assert.equal(
			replay.proof?.reviewedAt.getTime(),
			proof.reviewedAt.getTime(),
		);
		await db.delete(outbox).where(eq(outbox.id, intent));
		assert.equal(
			(
				await db.transaction((tx) =>
					createManuallyReviewedIntent(
						tx,
						actor,
						session,
						box,
						{ ...content, id: intent },
						fingerprint.digest,
					),
				)
			).proof?.intentId,
			intent,
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, intent))).length,
			0,
		);
		await db
			.update(authSessions)
			.set({ revokedAt: new Date() })
			.where(eq(authSessions.id, session));
		assert.equal(
			(
				await db.transaction((tx) =>
					createManuallyReviewedIntent(
						tx,
						actor,
						session,
						box,
						{ ...content, id: intent },
						fingerprint.digest,
					),
				)
			).status,
			404,
		);
		await db.delete(authSessions).where(eq(authSessions.id, session));
		assert.equal(
			(
				await db
					.select()
					.from(manualReviewProofs)
					.where(eq(manualReviewProofs.intentId, intent))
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
