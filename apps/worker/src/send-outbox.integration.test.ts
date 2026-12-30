import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxMemberships,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { eq, sql } from "drizzle-orm";
import { draftOperation } from "../../web/lib/mailboxes/drafts";
import { outgoing, queueSend } from "../../web/lib/mailboxes/send";
import { sendNext } from "./send-outbox";
import type { deliverMessage } from "./transport";

test("scheduled intents wait, remain immutable, cancel atomically and never replay uncertain submissions", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const database = createDatabase(url.href);
	const { db, pool } = database;
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID();
	const actor = { organizationId, userId };
	const account = {
		organizationId,
		mailboxId,
		user: `${mailboxId}@example.test`,
		pass: "fixture-unused",
	};
	const submissions: Parameters<typeof deliverMessage>[] = [];
	const deliver: typeof deliverMessage = async (...args) => {
		submissions.push(args);
		return "sent";
	};
	const row = async (id: string) =>
		(await db.select().from(outbox).where(eq(outbox.id, id)))[0];
	const age = async (id: string) =>
		db
			.update(outbox)
			.set({ createdAt: sql`clock_timestamp() - interval '1 day'` })
			.where(eq(outbox.id, id));
	const input = () => ({
		id: randomUUID(),
		recipient: "recipient@example.test",
		cc: "copy@example.test",
		bcc: "hidden@example.test",
		subject: "Scheduled fixture",
		body: "Reviewed exact text",
		attachments: [
			{ name: "fixture.txt", type: "text/plain", size: 2, data: "b2s=" },
		],
	});
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Schedule fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Fixture",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ ...actor, role: "member" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: account.user,
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ ...actor, mailboxId, role: "responder" });
		const future = {
			...input(),
			scheduledAt: new Date(Date.now() + 3600000).toISOString(),
		};
		assert.ok(await queueSend(db, actor, mailboxId, future));
		await age(future.id);
		await sendNext(database, account, deliver);
		assert.equal(submissions.length, 0);
		assert.equal(
			await queueSend(db, actor, mailboxId, { ...future, scheduledAt: null }),
			null,
		);
		const immediate = input();
		assert.ok(await queueSend(db, actor, mailboxId, immediate));
		await sendNext(database, account, deliver);
		assert.equal(submissions.length, 0);
		await age(immediate.id);
		await Promise.all([
			sendNext(database, account, deliver),
			sendNext(database, account, deliver),
		]);
		assert.equal(submissions.length, 1);
		assert.equal((await row(immediate.id)).state, "sent");
		assert.equal(submissions[0][3], immediate.body);
		assert.deepEqual(submissions[0][5], immediate.attachments);
		assert.deepEqual(submissions[0][8], {
			cc: immediate.cc,
			bcc: immediate.bcc,
		});
		assert.deepEqual(await outgoing(db, actor, mailboxId, immediate.id), {
			cancelled: false,
		});
		assert.deepEqual(await outgoing(db, actor, mailboxId, future.id), {
			cancelled: true,
		});
		const overdue = input();
		await queueSend(db, actor, mailboxId, overdue);
		await age(overdue.id);
		const past = new Date(Date.now() - 1000);
		await db
			.update(outbox)
			.set({ scheduledAt: past })
			.where(eq(outbox.id, overdue.id));
		assert.ok(
			await queueSend(db, actor, mailboxId, {
				...overdue,
				scheduledAt: past.toISOString(),
			}),
		);
		assert.equal(
			await queueSend(db, actor, mailboxId, {
				...input(),
				scheduledAt: past.toISOString(),
			}),
			null,
		);
		let release!: () => void;
		let started!: () => void;
		const entered = new Promise<void>((resolve) => {
			started = resolve;
		});
		const wait = new Promise<void>((resolve) => {
			release = resolve;
		});
		const sending = sendNext(database, account, async (...args) => {
			submissions.push(args);
			started();
			await wait;
			throw new Error("ambiguous");
		});
		await entered;
		assert.equal((await row(overdue.id)).state, "submitting");
		assert.ok((await row(overdue.id)).submissionStartedAt);
		await sendNext(database, account, deliver); // old creation time must not expire a fresh submission
		assert.equal((await row(overdue.id)).state, "submitting");
		assert.deepEqual(await outgoing(db, actor, mailboxId, overdue.id), {
			cancelled: false,
		});
		release();
		await sending;
		assert.equal((await row(overdue.id)).state, "delivery_unknown");
		await sendNext(database, account, deliver);
		assert.equal(submissions.length, 2);
		for (const legacy of [false, true]) {
			const old = input();
			await queueSend(db, actor, mailboxId, old);
			await age(old.id);
			await db
				.update(outbox)
				.set({
					state: "submitting",
					submissionStartedAt: legacy ? null : new Date(Date.now() - 3600000),
				})
				.where(eq(outbox.id, old.id));
			await sendNext(database, account, deliver);
			assert.equal((await row(old.id)).state, "delivery_unknown");
		}
		const draftId = randomUUID();
		const content = {
			format: "mail-v1" as const,
			recipient: "recipient@example.test",
			subject: "Scheduled draft",
			body: "Exact draft",
			attachments: [],
		};
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id: draftId,
					version: 0,
					content,
				})
			).status,
			200,
		);
		const schedule = new Date(Date.now() + 3600000).toISOString();
		const operation = {
			kind: "send_draft" as const,
			id: draftId,
			version: 1,
			scheduledAt: schedule,
		};
		assert.equal(
			(await draftOperation(db, actor, mailboxId, operation)).status,
			200,
		);
		assert.equal((await row(draftId)).scheduledAt?.toISOString(), schedule);
		assert.equal(
			(await draftOperation(db, actor, mailboxId, operation)).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					...operation,
					scheduledAt: null,
				})
			).status,
			409,
		);
		await db
			.update(outbox)
			.set({ scheduledAt: past })
			.where(eq(outbox.id, draftId));
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					...operation,
					scheduledAt: past.toISOString(),
				})
			).status,
			200,
		);
		assert.deepEqual(await outgoing(db, actor, mailboxId, draftId), {
			cancelled: true,
		});

		const oldest = {
			...input(),
			scheduledAt: new Date(Date.now() + 86400000).toISOString(),
		};
		await queueSend(db, actor, mailboxId, oldest);
		await db
			.update(outbox)
			.set({ createdAt: new Date(Date.now() - 2 * 86400000) })
			.where(eq(outbox.id, oldest.id));
		await db.insert(outbox).values(
			Array.from({ length: 51 }, () => ({
				...input(),
				...actor,
				mailboxId,
				state: "cancelled",
			})),
		);
		let cursor: string | undefined;
		const seen = new Set<string>();
		for (let page = 0; page < 4; page++) {
			const result = await outgoing(db, actor, mailboxId, undefined, cursor);
			assert.ok(result?.rows);
			assert.ok(result.rows.length <= 50);
			for (const item of result.rows) {
				assert.equal(seen.has(item.id), false);
				seen.add(item.id);
			}
			if (!result.next) break;
			cursor = result.next;
		}
		assert.ok(seen.has(oldest.id));
		assert.deepEqual(await outgoing(db, actor, mailboxId, oldest.id), {
			cancelled: true,
		});
		assert.equal(
			await outgoing(db, actor, mailboxId, undefined, randomUUID()),
			null,
		);
		assert.equal(
			await outgoing(db, actor, mailboxId, undefined, "invalid"),
			null,
		);

		const rebound = input();
		await queueSend(db, actor, mailboxId, rebound);
		await age(rebound.id);
		await sendNext(
			database,
			{ ...account, user: "different@example.test" },
			deliver,
		);
		assert.equal((await row(rebound.id)).state, "cancelled");
		const lostGrant = input();
		await queueSend(db, actor, mailboxId, lostGrant);
		await age(lostGrant.id);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.mailboxId, mailboxId));
		await sendNext(database, account, deliver);
		assert.equal((await row(lostGrant.id)).state, "cancelled");
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(eq(mailboxMemberships.mailboxId, mailboxId));

		const revoked = input();
		await queueSend(db, actor, mailboxId, revoked);
		await age(revoked.id);
		await db
			.update(users)
			.set({ status: "disabled" })
			.where(eq(users.id, userId));
		await sendNext(database, account, deliver);
		assert.equal((await row(revoked.id)).state, "cancelled");
		assert.equal(submissions.length, 2);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
