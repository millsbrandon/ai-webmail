import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	decisionAuthorityRevisions,
	mailboxes,
	mailboxMemberships,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import {
	changeDecisionAuthority,
	type DecisionConfiguration,
	decisionScopeDigest,
	loadDecisionAuthority,
	parseDecisionAuthorityCommand,
	parseDecisionConfiguration,
} from "./decision-authority";
import { changeLearningPolicy } from "./learning-authorization";
import { currencyMinorDigits } from "./price-qualifiers";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
test("scoped decision delegation separates owner administration from current approver and source permission", async () => {
	const { db, pool } = createDatabase(process.env.DATABASE_URL ?? "");
	const org = randomUUID(),
		box = randomUUID(),
		owner = randomUUID(),
		second = randomUUID(),
		source = randomUUID(),
		heldUser = randomUUID();
	const actor = { organizationId: org, userId: owner },
		other = { organizationId: org, userId: second },
		sourceActor = { organizationId: org, userId: source };
	const scope = { organizationId: org, mailboxId: box };
	const expiresAt = new Date(Date.now() + 86400000).toISOString();
	const config: DecisionConfiguration = {
		scope: {
			venueId: "synthetic_venue",
			audience: "general_public",
			subject: "fictional_admission",
			unit: "person",
			currency: "USD",
			currencyMinorDigits: 2,
			tax: "included",
			minimumQuantity: 1,
			conditionKind: "default",
		},
		timezone: "America/New_York",
		cutoffMinute: 240,
		approverIds: [second],
		sourceReviewerIds: [source],
		expiresAt,
	};
	const command = (configuration = config, expectedVersion = 0) => ({
		operationId: randomUUID(),
		expectedVersion,
		reason: "Explicit synthetic business delegation",
		action: "replace",
		configuration,
	});
	let learningVersion = 0;
	const learning = async (enabled = true) => {
		const r = await changeLearningPolicy(db, actor, box, {
			operationId: randomUUID(),
			expectedVersion: learningVersion,
			reason: "Synthetic source learning scope",
			configuration: {
				enabled,
				learnerIds: [source],
				reviewerIds: [source],
				expiresAt,
				rules: [
					{
						id: randomUUID(),
						effect: "allow",
						target: "all_customer",
						value: "",
						subdomains: false,
						reviewerIds: [source],
						expiresAt,
					},
				],
			},
		});
		assert.equal(r.status, 200);
		assert(r.revision);
		learningVersion = r.revision.version;
	};
	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic decision delegation" });
		for (const id of [owner, second, source]) {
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
				role: id === source ? "member" : "owner",
			});
		}
		await db.insert(mailboxes).values({
			...scope,
			id: box,
			address: `${box}@example.test`,
			displayName: "Synthetic",
		});
		for (const id of [owner, second, source])
			await db.insert(mailboxMemberships).values({
				...scope,
				userId: id,
				role: id === source ? "responder" : "viewer",
			});
		await learning();
		assert.equal(currencyMinorDigits("USD"), 2);
		assert.equal(currencyMinorDigits("JPY"), 0);
		assert.equal(currencyMinorDigits("ZZZ"), null);
		assert.equal(
			parseDecisionConfiguration({
				...config,
				scope: { ...config.scope, currency: "ZZZ", currencyMinorDigits: null },
			}),
			null,
		);
		assert.equal(
			parseDecisionConfiguration({
				...config,
				scope: { ...config.scope, currencyMinorDigits: 0 },
			}),
			null,
		);
		assert.equal(
			parseDecisionConfiguration({
				...config,
				scope: { ...config.scope, tax: "unknown" },
			}),
			null,
		);
		assert.equal(
			parseDecisionConfiguration({
				...config,
				approverIds: [owner, owner.toUpperCase()],
			}),
			null,
		);
		assert.equal(
			parseDecisionConfiguration({
				...config,
				scope: { ...config.scope, audience: "*" },
			}),
			null,
		);
		assert.equal(
			parseDecisionConfiguration({ ...config, timezone: "Not/AZone" }),
			null,
		);
		assert.equal(
			parseDecisionAuthorityCommand({ ...command(), reason: "\ud800" }),
			null,
		);
		assert.equal(
			decisionScopeDigest(config.scope),
			decisionScopeDigest({ ...config.scope, unit: config.scope.unit }),
		);
		assert.equal(
			(await loadDecisionAuthority(db, actor, box, config.scope, source))
				.status,
			403,
		);
		const first = command();
		assert.equal(
			(await changeDecisionAuthority(db, sourceActor, box, first)).status,
			404,
		);
		const concurrent = await Promise.all([
			changeDecisionAuthority(db, actor, box, first),
			changeDecisionAuthority(db, actor, box, first),
		]);
		assert(concurrent.every((r) => r.status === 200));
		assert.equal(concurrent.filter((r) => !r.replayed).length, 1);
		assert.equal(
			(await loadDecisionAuthority(db, actor, box, config.scope, source))
				.status,
			403,
			"owner administrator is not an implicit approver",
		);
		const delegated = await loadDecisionAuthority(
			db,
			other,
			box,
			config.scope,
			source,
		);
		assert.equal(delegated.status, 200);
		assert.equal(delegated.authorityId, first.operationId);
		for (const changed of [
			{ audience: "staff" },
			{ venueId: "another_venue" },
			{ tax: "excluded" },
			{ minimumQuantity: 2 },
			{ conditionKind: "event" },
			{ currency: "JPY", currencyMinorDigits: 0 },
		])
			assert.equal(
				(
					await loadDecisionAuthority(
						db,
						other,
						box,
						{ ...config.scope, ...changed },
						source,
					)
				).status,
				403,
			);
		assert.equal(
			(await loadDecisionAuthority(db, other, box, config.scope, owner)).status,
			403,
			"source reviewer is separately delegated",
		);
		const full = { ...config, approverIds: [owner, second] };
		const replacement = command(full, 1);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, replacement)).status,
			200,
		);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, first)).status,
			200,
		);
		assert.equal(
			(await loadDecisionAuthority(db, actor, box, config.scope, source))
				.authorityId,
			replacement.operationId,
			"old receipt cannot restore prior configuration",
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, source),
				),
			);
		assert.equal(
			(await loadDecisionAuthority(db, actor, box, config.scope, source))
				.status,
			403,
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, source),
				),
			);
		await learning(false);
		assert.equal(
			(await loadDecisionAuthority(db, actor, box, config.scope, source))
				.status,
			403,
		);
		await learning();
		const race = async (
			kind: "owner" | "grant" | "source",
			run: () => Promise<{ status: number }>,
			expected: number,
		) => {
			const blocker = await pool.connect();
			let pending: Promise<{ status: number }> | undefined;
			try {
				await blocker.query("begin");
				await blocker.query(
					"select id from app.mailboxes where id=$1 for update",
					[box],
				);
				const {
					rows: [{ pid }],
				} = await blocker.query("select pg_backend_pid() pid");
				pending = run();
				let waiting = false;
				for (let i = 0; i < 200; i++) {
					const {
						rows: [r],
					} = await blocker.query(
						"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid))) waiting",
						[pid],
					);
					if (r.waiting) {
						waiting = true;
						break;
					}
					await new Promise((resolve) => setTimeout(resolve, 10));
				}
				assert(waiting);
				if (kind === "owner")
					await blocker.query(
						"update app.organization_memberships set role='member' where organization_id=$1 and user_id=$2",
						[org, owner],
					);
				else
					await blocker.query(
						"delete from app.mailbox_memberships where mailbox_id=$1 and user_id=$2",
						[box, kind === "source" ? source : owner],
					);
				await blocker.query("commit");
				assert.equal((await pending).status, expected);
			} finally {
				await blocker.query("rollback");
				await pending;
				blocker.release();
			}
			if (kind === "owner")
				await db
					.update(organizationMemberships)
					.set({ role: "owner" })
					.where(
						and(
							eq(organizationMemberships.organizationId, org),
							eq(organizationMemberships.userId, owner),
						),
					);
			else
				await db.insert(mailboxMemberships).values({
					...scope,
					userId: kind === "source" ? source : owner,
					role: kind === "source" ? "responder" : "viewer",
				});
		};
		await race(
			"owner",
			() => changeDecisionAuthority(db, actor, box, replacement),
			404,
		);
		await race(
			"grant",
			() => changeDecisionAuthority(db, actor, box, replacement),
			404,
		);
		await race(
			"source",
			() => loadDecisionAuthority(db, actor, box, config.scope, source),
			403,
		);
		await db
			.update(decisionAuthorityRevisions)
			.set({
				configuration: {
					...full,
					expiresAt: new Date(Date.now() - 1000).toISOString(),
				},
			})
			.where(eq(decisionAuthorityRevisions.id, replacement.operationId));
		assert.equal(
			(await loadDecisionAuthority(db, actor, box, config.scope, source))
				.status,
			403,
		);
		const disable = {
			operationId: randomUUID(),
			expectedVersion: 2,
			reason: "Disable after expiry without renewing grants",
			action: "disable",
			scopeDigest: decisionScopeDigest(config.scope),
		};
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, disable)).status,
			200,
		);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, replacement)).status,
			200,
		);
		assert.equal(
			(await loadDecisionAuthority(db, actor, box, config.scope, source))
				.status,
			403,
		);
		const restored = command(full, 3);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, restored)).status,
			200,
		);
		const [template] = await db
			.select()
			.from(decisionAuthorityRevisions)
			.where(eq(decisionAuthorityRevisions.id, restored.operationId));
		assert(template);
		// Actual unique INSERT wait crosses delegation expiry and rolls back the new scope.
		const expiry = new Date(Date.now() + 1200),
			shortConfig = {
				...full,
				scope: { ...full.scope, subject: "short_lived" },
				expiresAt: expiry.toISOString(),
			},
			shortCommand = command(shortConfig);
		await db.insert(users).values({
			id: heldUser,
			userHandle: randomUUID(),
			email: `${heldUser}@example.test`,
			displayName: "Synthetic held reference",
			passwordHash: "unused",
		});
		const heldMailbox = randomUUID();
		await db.insert(mailboxes).values({
			organizationId: org,
			id: heldMailbox,
			address: `${heldMailbox}@example.test`,
			displayName: "Synthetic held scope",
		});
		const blocker = await pool.connect();
		let pending: ReturnType<typeof changeDecisionAuthority> | undefined;
		try {
			await blocker.query("begin");
			await blocker.query(
				"insert into app.decision_authority_revisions(id,organization_id,mailbox_id,scope_digest,version,actor_id,request_hash,reason,enabled,configuration) values($1,$2,$3,$4,1,$5,$6,'Synthetic held receipt',true,$7::jsonb)",
				[
					shortCommand.operationId,
					org,
					heldMailbox,
					decisionScopeDigest(shortConfig.scope),
					heldUser,
					hash("held"),
					JSON.stringify(shortConfig),
				],
			);
			const {
				rows: [{ pid }],
			} = await blocker.query("select pg_backend_pid() pid");
			pending = changeDecisionAuthority(db, actor, box, shortCommand);
			let waiting = false;
			const deadline = Date.now() + 900;
			while (Date.now() < deadline) {
				await blocker.query("select pg_stat_clear_snapshot()");
				const {
					rows: [r],
				} = await blocker.query(
					"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike '%insert into%decision_authority_revisions%') waiting",
					[pid],
				);
				if (r.waiting) {
					waiting = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert(waiting, "authority reaches the actual INSERT wait before expiry");
			await new Promise((resolve) =>
				setTimeout(resolve, Math.max(0, expiry.getTime() - Date.now() + 30)),
			);
			await blocker.query("rollback");
			assert.equal((await pending).status, 409);
		} finally {
			await blocker.query("rollback");
			await pending;
			blocker.release();
		}
		assert.equal(
			(
				await db
					.select()
					.from(decisionAuthorityRevisions)
					.where(eq(decisionAuthorityRevisions.id, shortCommand.operationId))
			).length,
			0,
		);
		await db.insert(decisionAuthorityRevisions).values(
			Array.from({ length: 96 }, (_, i) => ({
				...template,
				id: randomUUID(),
				version: i + 5,
				requestHash: hash(`scope-cap-${i}`),
			})),
		);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, command(full, 100)))
				.status,
			409,
		);
		const terminal = {
			...disable,
			operationId: randomUUID(),
			expectedVersion: 100,
		};
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, terminal)).status,
			200,
		);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, terminal)).status,
			200,
		);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, command(full, 101)))
				.status,
			409,
		);
		const globalConfig = {
				...full,
				scope: { ...full.scope, subject: "global_target" },
			},
			globalCommand = command(globalConfig);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, globalCommand)).status,
			200,
		);
		const count = async () =>
			(
				await db.execute<{ n: number }>(
					sql`select count(*)::int n from ${decisionAuthorityRevisions} where mailbox_id=${box}`,
				)
			).rows[0].n;
		while ((await count()) < 1000) {
			const n = Math.min(100, 1000 - (await count())),
				fill = {
					...full,
					scope: { ...full.scope, subject: `fill_${randomUUID()}` },
				},
				scopeDigest = decisionScopeDigest(fill.scope);
			await db.insert(decisionAuthorityRevisions).values(
				Array.from({ length: n }, (_, i) => ({
					...template,
					id: randomUUID(),
					scopeDigest,
					configuration: fill,
					version: i + 1,
					requestHash: hash(`global-cap-${scopeDigest}-${i}`),
				})),
			);
		}
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, command(globalConfig, 1)))
				.status,
			409,
		);
		assert.equal(await count(), 1000);
		assert.equal(
			(
				await changeDecisionAuthority(db, actor, box, {
					...disable,
					operationId: randomUUID(),
					scopeDigest: decisionScopeDigest(globalConfig.scope),
					expectedVersion: 1,
				})
			).status,
			200,
		);
		assert.equal(
			(await changeDecisionAuthority(db, actor, box, globalCommand)).status,
			200,
		);
		assert.equal(
			(await loadDecisionAuthority(db, actor, box, globalConfig.scope, source))
				.status,
			403,
		);
	} finally {
		try {
			await db.delete(organizations).where(eq(organizations.id, org));
			for (const id of [owner, second, source, heldUser])
				await db.delete(users).where(eq(users.id, id));
		} finally {
			await pool.end();
		}
	}
});
