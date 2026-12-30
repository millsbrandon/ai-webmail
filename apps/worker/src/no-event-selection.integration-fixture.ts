import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import * as schema from "@ai-webmail/db/schema";
import { changeCalendarEvidence } from "@ai-webmail/domain/calendar-store";
import {
	type DecisionScope,
	decisionScopeDigest,
} from "@ai-webmail/domain/decision-authority";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import { selectNoEventDefaultPolicy } from "@ai-webmail/domain/no-event-selection";
import { changeSourceConsent } from "@ai-webmail/domain/source-consent";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";

async function sourceWait(
	pool: Pool,
	box: string,
	sender: string,
	run: () => Promise<unknown>,
	until: number,
) {
	const blocker = await pool.connect();
	let pending: Promise<unknown> | undefined;
	try {
		await blocker.query("begin");
		await blocker.query(
			"select user_id from app.mailbox_memberships where mailbox_id=$1 and user_id=$2 for update",
			[box, sender],
		);
		const {
			rows: [{ pid }],
		} = await blocker.query("select pg_backend_pid() pid");
		pending = run();
		let waiting = false;
		const deadline = Date.now() + 1500;
		while (Date.now() < deadline) {
			await blocker.query("select pg_stat_clear_snapshot()");
			const {
				rows: [r],
			} = await blocker.query(
				"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike '%mailbox_memberships%') waiting",
				[pid],
			);
			if (r.waiting) {
				waiting = true;
				break;
			}
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		assert(
			waiting,
			"selection actually reaches source permission wait after metadata planning",
		);
		await new Promise((resolve) =>
			setTimeout(resolve, Math.max(0, until - Date.now() + 100)),
		);
		await blocker.query("commit");
		return await pending;
	} finally {
		await blocker.query("rollback");
		await pending;
		blocker.release();
	}
}
export async function exerciseNoEventSelection(
	db: WebmailDatabase,
	pool: Pool,
	owner: MailboxActor,
	sender: MailboxActor,
	box: string,
	scope: DecisionScope,
	factId: string,
) {
	const queries: string[] = [];
	const logged = drizzle(pool, {
		schema,
		logger: {
			logQuery(query) {
				queries.push(query);
			},
		},
	});
	const priceReads = () =>
		queries.filter(
			(q) =>
				q.includes('from "app"."policy_approval_values"') &&
				q.includes('"value_minor"'),
		).length;
	const select = () => selectNoEventDefaultPolicy(logged, owner, box, scope);
	const missing = await select();
	assert.equal(missing.selection?.status, "review");
	assert.equal(priceReads(), 0);
	const dates = [-1, 0, 1].map((offset) =>
		new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10),
	);
	const configuration = {
		venueId: scope.venueId,
		timezone: "America/New_York",
		cutoffMinute: 240,
		sourceDescription: "Synthetic current no-event dates",
		sourceReference: "Manual reviewed calendar fixture",
		observedAt: new Date(Date.now() - 60000).toISOString(),
		freshUntil: new Date(Date.now() + 3600000).toISOString(),
		coverage: dates.map((tradingDate) => ({
			tradingDate,
			state: "no_events",
			occurrenceIds: [],
		})),
		occurrences: [],
	};
	const calendarCommand = {
		operationId: randomUUID(),
		venueId: scope.venueId,
		expectedVersion: 0,
		reason: "Explicit synthetic no-event coverage",
		action: "attest",
		confirmVenueAuthority: true,
		confirmCompleteCoverage: true,
		configuration,
	};
	assert.equal(
		(await changeCalendarEvidence(db, owner, box, calendarCommand)).status,
		200,
	);
	queries.length = 0;
	const selected = await select();
	assert.equal(selected.status, 200);
	assert.equal(selected.selection?.status, "selected");
	if (selected.selection?.status !== "selected")
		throw Error("Expected synthetic current default");
	assert.equal(selected.selection.valueMinor, 2000);
	assert.deepEqual(selected.selection.factIds, [factId]);
	assert(
		"calendarRevisionId" in selected && "calendarVerification" in selected,
	);
	assert.equal(selected.calendarRevisionId, calendarCommand.operationId);
	assert.equal(selected.calendarVerification, "manual_owner_attestation");
	assert.equal(
		priceReads(),
		1,
		"only applicable current retained value is read",
	);
	assert.equal(selected.mode, "no_event_default_only");
	assert.equal(
		(await selectNoEventDefaultPolicy(db, sender, box, scope)).status,
		404,
	);
	assert.equal(
		(
			await selectNoEventDefaultPolicy(db, owner, box, {
				...scope,
				conditionKind: "event",
			})
		).status,
		400,
	);
	const tradingDate = selected.selection.tradingDate,
		rollback = new Error("rollback synthetic no-event selection");
	for (const change of ["event", "unknown", "timezone", "same"]) {
		await assert.rejects(
			db.transaction(async (tx) => {
				let replacement: unknown = configuration;
				if (change === "event")
					replacement = {
						...configuration,
						coverage: configuration.coverage.map((d) =>
							d.tradingDate === tradingDate
								? { ...d, state: "events", occurrenceIds: ["night"] }
								: d,
						),
						occurrences: [
							{
								id: "night",
								tradingDate,
								startsAt: `${tradingDate}T12:00:00.000Z`,
								endsAt: `${tradingDate}T13:00:00.000Z`,
								evidenceReference: "Synthetic named event",
							},
						],
					};
				if (change === "unknown")
					replacement = {
						...configuration,
						coverage: configuration.coverage.filter(
							(d) => d.tradingDate !== tradingDate,
						),
					};
				if (change === "timezone")
					replacement = { ...configuration, timezone: "UTC", cutoffMinute: 0 };
				const id = randomUUID();
				assert.equal(
					(
						await changeCalendarEvidence(tx, owner, box, {
							...calendarCommand,
							operationId: id,
							expectedVersion: 1,
							configuration: replacement,
						})
					).status,
					200,
				);
				const result = await selectNoEventDefaultPolicy(tx, owner, box, scope);
				if (change === "same") {
					assert.equal(result.selection?.status, "selected");
					assert("calendarRevisionId" in result);
					assert.equal(result.calendarRevisionId, id);
				} else {
					assert.equal(result.selection?.status, "review");
					assert(!JSON.stringify(result).includes("valueMinor"));
				}
				throw rollback;
			}),
			(e) => e === rollback,
		);
	}
	// Loss of the calendar attester affects coverage even while the requesting owner retains access.
	await assert.rejects(
		db.transaction(async (tx) => {
			await tx
				.update(schema.organizationMemberships)
				.set({ role: "owner" })
				.where(
					and(
						eq(
							schema.organizationMemberships.organizationId,
							owner.organizationId,
						),
						eq(schema.organizationMemberships.userId, sender.userId),
					),
				);
			assert.equal(
				(
					await changeCalendarEvidence(tx, sender, box, {
						...calendarCommand,
						operationId: randomUUID(),
						expectedVersion: 1,
					})
				).status,
				200,
			);
			assert.equal(
				(await selectNoEventDefaultPolicy(tx, owner, box, scope)).selection
					?.status,
				"selected",
			);
			await tx
				.update(schema.organizationMemberships)
				.set({ role: "member" })
				.where(
					and(
						eq(
							schema.organizationMemberships.organizationId,
							owner.organizationId,
						),
						eq(schema.organizationMemberships.userId, sender.userId),
					),
				);
			const result = await selectNoEventDefaultPolicy(tx, owner, box, scope);
			assert.equal(result.selection?.status, "review");
			assert(!JSON.stringify(result).includes("valueMinor"));
			throw rollback;
		}),
		(e) => e === rollback,
	);
	// Withheld retained prices are not fetched even though metadata and the owner-review proposal can remain.
	const [value] = await db
		.select({
			intentId: schema.policyApprovalValues.intentId,
			expiresAt: schema.policyApprovalValues.expiresAt,
		})
		.from(schema.policyApprovalValues)
		.where(eq(schema.policyApprovalValues.factId, factId));
	const [consentHead] = await db
		.select()
		.from(schema.sourceConsentHeads)
		.where(
			and(
				eq(schema.sourceConsentHeads.intentId, value.intentId),
				eq(schema.sourceConsentHeads.scopeDigest, decisionScopeDigest(scope)),
			),
		);
	await assert.rejects(
		logged.transaction(async (tx) => {
			assert.equal(
				(
					await changeSourceConsent(tx, sender, box, {
						operationId: randomUUID(),
						intentId: value.intentId,
						expectedVersion: consentHead.version,
						reason: "Withdraw derived use before selection",
						action: "withdraw",
						scopeDigest: decisionScopeDigest(scope),
					})
				).status,
				200,
			);
			queries.length = 0;
			const result = await selectNoEventDefaultPolicy(tx, owner, box, scope);
			assert.equal(result.selection?.status, "review");
			assert.equal(priceReads(), 0);
			assert(!JSON.stringify(result).includes("valueMinor"));
			throw rollback;
		}),
		(e) => e === rollback,
	);
	const expiresAt = new Date(Date.now() + 1600);
	await db
		.update(schema.policyApprovalValues)
		.set({ expiresAt })
		.where(eq(schema.policyApprovalValues.factId, factId));
	try {
		queries.length = 0;
		const result = (await sourceWait(
			pool,
			box,
			sender.userId,
			select,
			expiresAt.getTime(),
		)) as Awaited<ReturnType<typeof selectNoEventDefaultPolicy>>;
		assert.equal(result.selection?.status, "review");
		assert.equal(
			priceReads(),
			0,
			"expired proof does not load retained price after waiting",
		);
		assert(!JSON.stringify(result).includes("valueMinor"));
	} finally {
		await db
			.update(schema.policyApprovalValues)
			.set({ expiresAt: value.expiresAt })
			.where(eq(schema.policyApprovalValues.factId, factId));
	}
	const calendarExpiry = new Date(Date.now() + 1600);
	await db
		.update(schema.calendarEvidenceRevisions)
		.set({
			configuration: {
				...configuration,
				freshUntil: calendarExpiry.toISOString(),
			},
		})
		.where(
			eq(schema.calendarEvidenceRevisions.id, calendarCommand.operationId),
		);
	try {
		const result = (await sourceWait(
			pool,
			box,
			sender.userId,
			select,
			calendarExpiry.getTime(),
		)) as Awaited<ReturnType<typeof selectNoEventDefaultPolicy>>;
		assert.equal(
			result.selection?.status,
			"review",
			"calendar expiry during proof wait cannot return a price",
		);
		assert(!JSON.stringify(result).includes("valueMinor"));
	} finally {
		await db
			.update(schema.calendarEvidenceRevisions)
			.set({ configuration })
			.where(
				eq(schema.calendarEvidenceRevisions.id, calendarCommand.operationId),
			);
	}
	assert.equal((await select()).selection?.status, "selected");
}
export async function exerciseNoEventFutureTransition(
	db: WebmailDatabase,
	pool: Pool,
	owner: MailboxActor,
	sender: MailboxActor,
	box: string,
	scope: DecisionScope,
	priorId: string,
	nextId: string,
) {
	const [next] = await db
		.select()
		.from(schema.policyApprovalNodes)
		.where(eq(schema.policyApprovalNodes.id, nextId));
	const before = await selectNoEventDefaultPolicy(db, owner, box, scope);
	assert.equal(before.selection?.status, "selected");
	if (before.selection?.status !== "selected")
		throw Error("Expected current predecessor");
	assert.deepEqual(before.selection.factIds, [priorId]);
	assert("expiresAt" in before && before.expiresAt);
	assert(
		before.expiresAt <= next.validFrom,
		"snapshot deadline includes successor activation",
	);
	const result = (await sourceWait(
		pool,
		box,
		sender.userId,
		() => selectNoEventDefaultPolicy(db, owner, box, scope),
		next.validFrom.getTime(),
	)) as Awaited<ReturnType<typeof selectNoEventDefaultPolicy>>;
	assert.equal(
		result.selection?.status,
		"review",
		"activation during source wait cannot return stale predecessor",
	);
	assert(!JSON.stringify(result).includes("valueMinor"));
	const after = await selectNoEventDefaultPolicy(db, owner, box, scope);
	assert.equal(after.selection?.status, "selected");
	if (after.selection?.status === "selected")
		assert.deepEqual(after.selection.factIds, [nextId]);
	// Superseded values can be removed without reading or exposing their old amount.
	const rollback = new Error("rollback withheld predecessor");
	await assert.rejects(
		db.transaction(async (tx) => {
			await tx
				.delete(schema.policyApprovalValues)
				.where(eq(schema.policyApprovalValues.factId, priorId));
			const current = await selectNoEventDefaultPolicy(tx, owner, box, scope);
			assert.equal(current.selection?.status, "selected");
			if (current.selection?.status === "selected")
				assert.deepEqual(current.selection.factIds, [nextId]);
			throw rollback;
		}),
		(e) => e === rollback,
	);
}
