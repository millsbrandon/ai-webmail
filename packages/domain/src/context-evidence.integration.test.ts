import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	contextCategoryDecisions,
	conversationCopies,
	conversationMessages,
	conversations,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	mailMoves,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { changeContextCategory, loadContextCategory } from "./context-category";
import { readContextEvidence } from "./context-evidence";

test("logical context evidence survives exact copy replacement but rejects changed, missing and uncertain representations", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const org = randomUUID(),
		box = randomUUID(),
		user = randomUUID(),
		conversation = randomUUID(),
		logical = randomUUID();
	const scope = { organizationId: org, mailboxId: box },
		actor = { organizationId: org, userId: user };
	const headers = {
		addressesComplete: true,
		messageId: "source@example.test",
		from: ["customer@example.test"],
		replyTo: [],
		to: ["mailbox@example.test"],
		cc: [],
		references: [],
		threadEvidence: {
			source: "mime" as const,
			complete: true,
			invalid: false,
			truncated: false,
			messageId: "source@example.test",
			inReplyTo: null,
			references: [],
		},
	};
	let uid = 0;
	const add = async (path = "INBOX") => {
		const id = randomUUID();
		await db.insert(mailMessages).values({
			...scope,
			id,
			path,
			uidValidity: 1,
			uid: ++uid,
			contentHash: "a".repeat(64),
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: "Synthetic question",
			sender: "customer@example.test",
			receivedAt: new Date(),
			body: "Synthetic observed content",
			truncated: false,
			attachmentCount: 1,
			attachments: [
				{
					name: "fixture.txt",
					type: "text/plain",
					size: 7,
					data: Buffer.from("fixture").toString("base64"),
				},
			],
			replyHeaders: headers,
		});
		await db
			.insert(conversationCopies)
			.values({ ...scope, messageId: id, logicalMessageId: logical });
		return id;
	};
	const read = () => readContextEvidence(db, actor, box, logical);
	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic context" });
		await db.insert(users).values({
			id: user,
			userHandle: randomUUID(),
			email: `${user}@example.test`,
			displayName: "Synthetic",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId: org, userId: user, role: "member" });
		await db.insert(mailboxes).values({
			...scope,
			id: box,
			address: `${box}@example.test`,
			displayName: "Synthetic",
		});
		await db
			.insert(mailboxMemberships)
			.values({ ...scope, userId: user, role: "viewer" });
		await db.insert(mailFolders).values(
			["INBOX", "Archive"].map((path) => ({
				...scope,
				path,
				uidValidity: 1,
				uidNext: 100,
				revision: 1,
			})),
		);
		await db.insert(conversations).values({ ...scope, id: conversation });
		await db.insert(conversationMessages).values({
			...scope,
			id: logical,
			conversationId: conversation,
			contentHash: "a".repeat(64),
			size: 100,
		});
		assert.equal(
			(await read()).status,
			409,
			"logical tombstone alone is not reviewable",
		);
		const first = await add();
		const initial = await read();
		assert.equal(initial.status, 200);
		assert(initial.evidenceDigest);
		const category = () => loadContextCategory(db, actor, box, logical);
		const review = (expectedVersion: number) => ({
			operationId: randomUUID(),
			contextId: logical,
			expectedVersion,
			reason: "Synthetic exact context review",
			action: "review" as const,
			evidenceDigest: initial.evidenceDigest,
			category: "customer" as const,
			expiresAt: new Date(Date.now() + 86400000).toISOString(),
		});
		const initialReview = review(0);
		assert.equal(
			(await changeContextCategory(db, actor, box, initialReview)).status,
			404,
			"member cannot classify as owner",
		);
		await db
			.update(organizationMemberships)
			.set({ role: "owner" })
			.where(
				and(
					eq(organizationMemberships.organizationId, org),
					eq(organizationMemberships.userId, user),
				),
			);
		assert.equal(
			(await category()).status,
			409,
			"missing category is not customer",
		);
		const receipts = await Promise.all([
			changeContextCategory(db, actor, box, initialReview),
			changeContextCategory(db, actor, box, initialReview),
		]);
		assert(receipts.every((r) => r.status === 200));
		assert.equal(receipts.filter((r) => !r.replayed).length, 1);
		assert.equal(
			(
				await changeContextCategory(db, actor, box, {
					...initialReview,
					reason: "changed request",
				})
			).status,
			409,
		);
		const competing = await Promise.all([
			changeContextCategory(db, actor, box, {
				...review(1),
				category: "legal",
			}),
			changeContextCategory(db, actor, box, {
				...review(1),
				category: "billing",
			}),
		]);
		assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409]);
		assert.notEqual((await category()).category, "customer");
		const customerReview = review(2);
		assert.equal(
			(await changeContextCategory(db, actor, box, customerReview)).status,
			200,
		);
		assert.equal((await category()).category, "customer");

		await db
			.update(mailMessages)
			.set({ uid: 50, flags: ["\\Seen", "\\Flagged"] })
			.where(eq(mailMessages.id, first));
		assert.equal((await read()).evidenceDigest, initial.evidenceDigest);
		const second = await add("Archive");
		assert.equal((await read()).copyCount, 2);
		assert.equal((await read()).evidenceDigest, initial.evidenceDigest);
		await db.delete(mailMessages).where(eq(mailMessages.id, first));
		assert.equal(
			(await read()).evidenceDigest,
			initial.evidenceDigest,
			"exact copy replacement preserves identity",
		);
		assert.equal((await category()).category, "customer");
		await db
			.update(mailMessages)
			.set({ body: "Changed parser/cache representation" })
			.where(eq(mailMessages.id, second));
		const changed = await read();
		assert.equal(changed.status, 200);
		assert.notEqual(changed.evidenceDigest, initial.evidenceDigest);
		assert.equal((await category()).status, 409);
		assert.equal(
			(await changeContextCategory(db, actor, box, review(3))).status,
			409,
			"changed digest between review and submission",
		);
		const third = await add();
		assert.equal(
			(await read()).status,
			409,
			"inconsistent copies cannot select a convenient source",
		);
		await db.delete(mailMessages).where(eq(mailMessages.id, third));
		await db
			.update(mailMessages)
			.set({ body: "Synthetic observed content", truncated: true })
			.where(eq(mailMessages.id, second));
		assert.equal((await read()).status, 409);
		await db
			.update(mailMessages)
			.set({ truncated: false, attachmentCount: 2 })
			.where(eq(mailMessages.id, second));
		assert.equal((await read()).status, 409);
		await db
			.update(mailMessages)
			.set({
				attachmentCount: 1,
				replyHeaders: { ...headers, addressesComplete: false },
			})
			.where(eq(mailMessages.id, second));
		assert.equal((await read()).status, 409);
		await db
			.update(mailMessages)
			.set({
				replyHeaders: headers,
				attachments: [
					{
						name: "fixture.txt",
						type: "text/plain",
						size: 7,
						data: Buffer.from("changed").toString("base64"),
					},
				],
			})
			.where(eq(mailMessages.id, second));
		assert.notEqual((await read()).evidenceDigest, initial.evidenceDigest);
		await db
			.update(mailMessages)
			.set({ body: "x".repeat(400001) })
			.where(eq(mailMessages.id, second));
		assert.equal((await read()).status, 409);
		await db
			.update(mailMessages)
			.set({ body: "Synthetic observed content", uidValidity: 2 })
			.where(eq(mailMessages.id, second));
		assert.equal(
			(await read()).status,
			409,
			"obsolete UID namespace is unavailable",
		);
		await db.delete(mailMessages).where(eq(mailMessages.id, second));
		assert.equal((await read()).status, 409);
		const reimported = await add();
		assert.equal(
			(await read()).evidenceDigest,
			initial.evidenceDigest,
			"same observed content may resume but does not create an event",
		);
		assert.equal((await category()).category, "customer");
		await db
			.update(contextCategoryDecisions)
			.set({
				createdAt: new Date(Date.now() - 2 * 86400000),
				expiresAt: new Date(Date.now() - 86400000),
			})
			.where(eq(contextCategoryDecisions.id, customerReview.operationId));
		assert.equal(
			(await category()).status,
			409,
			"expired latest does not fall back to original customer review",
		);
		const renewedReview = review(3);
		assert.equal(
			(await changeContextCategory(db, actor, box, renewedReview)).status,
			200,
		);
		const move = randomUUID();
		await db.insert(mailMoves).values({
			...scope,
			id: move,
			actorId: user,
			messageId: reimported,
			source: "INBOX",
			destination: "Archive",
			uid,
			uidValidity: 1,
			state: "unknown",
		});
		assert.equal((await read()).status, 409);
		await db
			.update(mailMoves)
			.set({ state: "cancelled" })
			.where(eq(mailMoves.id, move));
		assert.equal((await read()).status, 200);
		for (let i = 0; i < 10; i++) await add();
		assert.equal(
			(await read()).status,
			409,
			"copy bound fails closed rather than truncating",
		);
		const revoke = {
			operationId: randomUUID(),
			contextId: logical,
			expectedVersion: 4,
			reason: "Synthetic revocation while evidence is unavailable",
			action: "revoke" as const,
		};
		assert.equal(
			(await changeContextCategory(db, actor, box, revoke)).status,
			200,
		);
		assert.equal((await category()).status, 409);
		assert.equal(
			(await changeContextCategory(db, actor, box, initialReview)).status,
			200,
		);
		assert.equal(
			(await category()).status,
			409,
			"history retry never restores a revoked category",
		);
		await db.execute(sql`insert into app.context_category_decisions (id,organization_id,mailbox_id,context_id,version,actor_id,request_hash,reason,status,category,evidence_digest,source_hash,source_size,expires_at)
		 select gen_random_uuid(),${org}::uuid,${box}::uuid,${logical}::uuid,n,${user}::uuid,${"0".repeat(64)},'Synthetic category history capacity','active','customer',${initial.evidenceDigest},${"a".repeat(64)},100,clock_timestamp()+interval '1 day' from generate_series(6,100) n`);
		const terminal = {
			...revoke,
			operationId: randomUUID(),
			expectedVersion: 100,
		};
		const stopped = await changeContextCategory(db, actor, box, terminal);
		assert.equal(stopped.status, 200);
		assert.equal(stopped.decision?.terminal, true);
		assert.equal(stopped.decision?.version, 101);
		assert.equal(
			(await changeContextCategory(db, actor, box, review(101))).status,
			409,
		);
		assert.equal(
			(await changeContextCategory(db, actor, box, terminal)).status,
			200,
		);
		assert.equal((await category()).status, 409);
		const otherContext = randomUUID(),
			otherMessage = randomUUID();
		await db.insert(conversationMessages).values({
			...scope,
			id: otherContext,
			conversationId: conversation,
			contentHash: "b".repeat(64),
			size: 100,
		});
		const [template] = await db
			.select()
			.from(mailMessages)
			.where(eq(mailMessages.id, reimported));
		assert(template);
		await db.insert(mailMessages).values({
			...template,
			id: otherMessage,
			uid: ++uid,
			contentHash: "b".repeat(64),
		});
		await db.insert(conversationCopies).values({
			...scope,
			messageId: otherMessage,
			logicalMessageId: otherContext,
		});
		const otherEvidence = await readContextEvidence(
			db,
			actor,
			box,
			otherContext,
		);
		assert(otherEvidence.evidenceDigest);
		const otherReview = {
			...review(0),
			contextId: otherContext,
			evidenceDigest: otherEvidence.evidenceDigest,
		};
		assert.equal(
			(await changeContextCategory(db, actor, box, otherReview)).status,
			200,
		);
		await db.execute(sql`insert into app.context_category_decisions (id,organization_id,mailbox_id,context_id,version,actor_id,request_hash,reason,status,category,evidence_digest,source_hash,source_size,expires_at)
		 select gen_random_uuid(),${org}::uuid,${box}::uuid,gen_random_uuid(),1,${user}::uuid,${"0".repeat(64)},'Synthetic mailbox history capacity','active','customer',${initial.evidenceDigest},${"c".repeat(64)},100,clock_timestamp()+interval '1 day' from generate_series(1,898)`);
		assert.equal(
			(await loadContextCategory(db, actor, box, otherContext)).status,
			200,
		);
		assert.equal(
			(
				await changeContextCategory(db, actor, box, {
					...otherReview,
					operationId: randomUUID(),
					expectedVersion: 1,
				})
			).status,
			409,
			"global history limit does not silently truncate",
		);
		const globalStop = {
			...revoke,
			operationId: randomUUID(),
			contextId: otherContext,
			expectedVersion: 1,
		};
		const globallyStopped = await changeContextCategory(
			db,
			actor,
			box,
			globalStop,
		);
		assert.equal(globallyStopped.status, 200);
		assert.equal(globallyStopped.decision?.terminal, true);
		assert.equal(
			(await loadContextCategory(db, actor, box, otherContext)).status,
			409,
		);
		// Revoke mailbox access while an exact receipt retry actually waits on the mailbox lock.
		const blocker = await pool.connect();
		try {
			await blocker.query("begin");
			await blocker.query(
				"select id from app.mailboxes where id=$1 for update",
				[box],
			);
			const pending = changeContextCategory(db, actor, box, initialReview);
			let waiting = false;
			for (let i = 0; i < 100; i++) {
				const result = await blocker.query(
					"select 1 from pg_locks waiting join pg_locks held on waiting.transactionid=held.transactionid where not waiting.granted and held.granted and held.pid=pg_backend_pid() and waiting.locktype='transactionid'",
				);
				if (result.rowCount) {
					waiting = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			await blocker.query(
				"delete from app.mailbox_memberships where mailbox_id=$1 and user_id=$2",
				[box, user],
			);
			await blocker.query("commit");
			assert.equal((await pending).status, 404);
			assert(waiting);
		} finally {
			await blocker.query("rollback");
			blocker.release();
		}

		assert.equal((await read()).status, 404);
		assert.equal(
			(await changeContextCategory(db, actor, box, terminal)).status,
			404,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, org));
		await db.delete(users).where(eq(users.id, user));
		await pool.end();
	}
});
