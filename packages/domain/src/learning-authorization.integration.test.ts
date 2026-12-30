import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	learningPolicyRevisions,
	mailboxes,
	mailboxMemberships,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import {
	changeLearningPolicy,
	type LearningPolicyCommand,
	loadLearningAuthorization,
	parseLearningPolicyCommand,
} from "./learning-authorization";

test("learning authorization uses explicit grants, atomic bounded rule versions and current access before receipts", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const org = randomUUID(),
		box = randomUUID(),
		owner = randomUUID(),
		learner = randomUUID(),
		reviewer = randomUUID();
	const scope = { organizationId: org, mailboxId: box },
		actor = { organizationId: org, userId: owner },
		learnerActor = { organizationId: org, userId: learner };
	const expiresAt = new Date(Date.now() + 86400000).toISOString();
	const configuration = {
		enabled: true,
		learnerIds: [learner],
		reviewerIds: [reviewer],
		expiresAt,
		rules: [
			{
				id: randomUUID(),
				effect: "allow" as const,
				target: "all_customer" as const,
				value: "",
				subdomains: false,
				reviewerIds: [reviewer],
				expiresAt,
			},
			{
				id: randomUUID(),
				effect: "deny" as const,
				target: "contact" as const,
				value: "billing@example.test",
				subdomains: false,
				reviewerIds: [],
				expiresAt,
			},
		],
	};
	const command = (
		expectedVersion: number,
		config = configuration,
	): LearningPolicyCommand => ({
		operationId: randomUUID(),
		expectedVersion,
		reason: "Synthetic owner decision",
		configuration: structuredClone(config),
	});
	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic learning rules" });
		for (const id of [owner, learner, reviewer]) {
			await db.insert(users).values({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Synthetic",
				passwordHash: "unused",
			});
			await db.insert(organizationMemberships).values({
				organizationId: org,
				userId: id,
				role: id === owner ? "owner" : "member",
			});
		}
		await db.insert(mailboxes).values({
			...scope,
			id: box,
			address: `${box}@example.test`,
			displayName: "Synthetic",
		});
		for (const userId of [learner, reviewer])
			await db.insert(mailboxMemberships).values({
				...scope,
				userId,
				role: userId === reviewer ? "responder" : "viewer",
			});
		assert.equal(
			(await changeLearningPolicy(db, actor, box, command(0))).status,
			404,
			"owner has no implicit mailbox access",
		);
		await db
			.insert(mailboxMemberships)
			.values({ ...scope, userId: owner, role: "viewer" });
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			403,
			"no policy defaults disabled",
		);
		assert.equal(
			(await changeLearningPolicy(db, learnerActor, box, command(0))).status,
			404,
		);
		const first = command(0),
			different = command(0, { ...configuration, enabled: false });
		const concurrent = await Promise.all([
			changeLearningPolicy(db, actor, box, first),
			changeLearningPolicy(db, actor, box, different),
		]);
		assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
		const winning = concurrent[0].status === 200 ? first : different;
		assert.equal(
			(await changeLearningPolicy(db, actor, box, winning)).status,
			200,
		);
		assert.equal(
			(
				await changeLearningPolicy(db, actor, box, {
					...winning,
					reason: "changed request",
				})
			).status,
			409,
		);
		const second = command(1);
		const same = await Promise.all([
			changeLearningPolicy(db, actor, box, second),
			changeLearningPolicy(db, actor, box, second),
		]);
		assert(same.every((r) => r.status === 200));
		assert.equal(same.filter((r) => r.replayed === false).length, 1);
		assert.equal(
			(await loadLearningAuthorization(db, actor, box)).status,
			403,
			"owner is not an implicit learner",
		);
		const loaded = await loadLearningAuthorization(db, learnerActor, box);
		assert.equal(loaded.status, 200);
		assert.equal(loaded.rulesComplete, true);
		assert.equal(loaded.rules?.length, 2);
		assert(loaded.rules?.some((r) => r.effect === "deny"));
		assert.deepEqual(loaded.reviewerIds, [reviewer]);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, reviewer),
				),
			);
		const noReviewer = await loadLearningAuthorization(db, learnerActor, box);
		assert.equal(noReviewer.status, 200);
		assert.deepEqual(noReviewer.reviewerIds, []);
		assert(noReviewer.rules?.every((r) => r.reviewerIds.length === 0));
		assert(noReviewer.rules?.some((r) => r.effect === "deny"));
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, reviewer),
				),
			);
		assert.equal(
			(
				await changeLearningPolicy(
					db,
					actor,
					box,
					command(2, { ...configuration, learnerIds: [randomUUID()] }),
				)
			).status,
			400,
		);
		const revoked = command(2, { ...configuration, learnerIds: [] });
		assert.equal(
			(await changeLearningPolicy(db, actor, box, revoked)).status,
			200,
		);
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			403,
		);
		assert.equal(
			(await changeLearningPolicy(db, actor, box, second)).status,
			200,
			"historical receipt is available",
		);
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			403,
			"receipt does not restore old grant",
		);
		const disabled = command(3, { ...configuration, enabled: false });
		assert.equal(
			(await changeLearningPolicy(db, actor, box, disabled)).status,
			200,
		);
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			403,
		);
		const active = command(4);
		assert.equal(
			(await changeLearningPolicy(db, actor, box, active)).status,
			200,
		);
		const past = new Date(Date.now() - 1000).toISOString();
		// Simulated passage of time: an expired deny must block, never be filtered out.
		await db
			.update(learningPolicyRevisions)
			.set({
				configuration: {
					...configuration,
					rules: configuration.rules.map((r) =>
						r.effect === "deny" ? { ...r, expiresAt: past } : r,
					),
				},
			})
			.where(eq(learningPolicyRevisions.id, active.operationId));
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			409,
		);
		await db
			.update(learningPolicyRevisions)
			.set({
				configuration: {
					...configuration,
					expiresAt: past,
					rules: configuration.rules.map((r) => ({ ...r, expiresAt: past })),
				},
			})
			.where(eq(learningPolicyRevisions.id, active.operationId));
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			409,
			"no fallback to older policy",
		);
		const restored = command(5);
		assert.equal(
			(await changeLearningPolicy(db, actor, box, restored)).status,
			200,
		);
		// No partial/truncated rule set may be accepted.
		const tooMany = command(6);
		tooMany.configuration.rules = Array.from({ length: 101 }, () => ({
			...configuration.rules[1],
			id: randomUUID(),
		}));
		assert.equal(parseLearningPolicyCommand(tooMany), null);
		const malformed = command(6);
		malformed.configuration.rules[1].value = "invalid-contact";
		assert.equal(parseLearningPolicyCommand(malformed), null);
		const unknownReviewer = command(6);
		unknownReviewer.configuration.rules[0].reviewerIds = [randomUUID()];
		assert.equal(parseLearningPolicyCommand(unknownReviewer), null);
		const caseVariant = command(6);
		caseVariant.configuration.learnerIds = [learner.toUpperCase()];
		caseVariant.configuration.reviewerIds = [reviewer.toUpperCase()];
		caseVariant.configuration.rules[0].reviewerIds = [reviewer.toUpperCase()];
		assert.deepEqual(
			parseLearningPolicyCommand(caseVariant)?.configuration.learnerIds,
			[learner],
		);
		assert.deepEqual(
			parseLearningPolicyCommand(caseVariant)?.configuration.reviewerIds,
			[reviewer],
		);
		caseVariant.configuration.reviewerIds.push(reviewer);
		assert.equal(parseLearningPolicyCommand(caseVariant), null);
		const duplicated = command(6);
		duplicated.configuration.rules[1].id = duplicated.configuration.rules[0].id;
		assert.equal(parseLearningPolicyCommand(duplicated), null);
		const tooLong = command(6);
		tooLong.configuration.expiresAt = new Date(
			Date.now() + 91 * 86400000,
		).toISOString();
		assert.equal(
			(await changeLearningPolicy(db, actor, box, tooLong)).status,
			400,
		);
		// The owner changes while a real mailbox lock blocks policy mutation.
		const blocker = await pool.connect();
		try {
			await blocker.query("begin");
			await blocker.query(
				"select id from app.mailboxes where id=$1 for update",
				[box],
			);
			const pending = changeLearningPolicy(db, actor, box, command(6));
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
				"update app.organization_memberships set role='member' where organization_id=$1 and user_id=$2",
				[org, owner],
			);
			await blocker.query("commit");
			assert.equal((await pending).status, 404);
			assert(waiting);
		} finally {
			await blocker.query("rollback");
			blocker.release();
		}
		assert.equal(
			(await changeLearningPolicy(db, actor, box, restored)).status,
			404,
			"current owner access before receipt replay",
		);
		await db
			.update(users)
			.set({ status: "disabled" })
			.where(eq(users.id, learner));
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			404,
		);
		assert.equal(
			(
				await db
					.select()
					.from(learningPolicyRevisions)
					.where(eq(learningPolicyRevisions.mailboxId, box))
			).length,
			6,
		);

		await db
			.update(organizationMemberships)
			.set({ role: "owner" })
			.where(
				and(
					eq(organizationMemberships.organizationId, org),
					eq(organizationMemberships.userId, owner),
				),
			);
		await db
			.update(users)
			.set({ status: "active" })
			.where(eq(users.id, learner));
		await db.execute(sql`insert into app.learning_policy_revisions (id,organization_id,mailbox_id,version,actor_id,request_hash,reason,configuration)
		 select gen_random_uuid(),${org}::uuid,${box}::uuid,n,${owner}::uuid,${"0".repeat(64)},'Synthetic history capacity',${JSON.stringify(configuration)}::jsonb from generate_series(7,1000) n`);
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			200,
		);
		assert.equal(
			(await changeLearningPolicy(db, actor, box, command(1000))).status,
			409,
		);
		const shutdown = command(1000, {
			...configuration,
			enabled: false,
			learnerIds: [],
			reviewerIds: [],
			rules: [],
		});
		const stopped = await changeLearningPolicy(db, actor, box, shutdown);
		assert.equal(stopped.status, 200);
		assert.equal(stopped.revision?.version, 1001);
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			403,
		);
		assert.equal(
			(await changeLearningPolicy(db, actor, box, restored)).status,
			200,
		);
		assert.equal(
			(await loadLearningAuthorization(db, learnerActor, box)).status,
			403,
			"old receipt never reactivates terminal shutdown",
		);
		assert.equal(
			(await changeLearningPolicy(db, actor, box, command(1001))).status,
			409,
		);
		assert.equal(
			(await changeLearningPolicy(db, actor, box, shutdown)).status,
			200,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, org));
		for (const id of [owner, learner, reviewer])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
	}
});
