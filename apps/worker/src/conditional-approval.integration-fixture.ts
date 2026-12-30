import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import * as schema from "@ai-webmail/db/schema";
import { changeCalendarEvidence } from "@ai-webmail/domain/calendar-store";
import { approvalHistoryDigest } from "@ai-webmail/domain/conditional-policy";
import {
	changeDecisionAuthority,
	type DecisionScope,
	decisionScopeDigest,
} from "@ai-webmail/domain/decision-authority";
import {
	changeConditionalApproval,
	changeDefaultApproval,
	readConditionalApproval,
	readConditionalApprovalHistory,
	readDefaultApproval,
	readDefaultApprovalHistory,
} from "@ai-webmail/domain/default-approval";
import { previewCandidateExtraction } from "@ai-webmail/domain/extraction-preview";
import {
	captureExtraction,
	readExtraction,
} from "@ai-webmail/domain/extraction-records";
import { changeFactProposal } from "@ai-webmail/domain/fact-proposal-store";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import type { PolicyCondition } from "@ai-webmail/domain/policy-selection";
import { changeSourceConsent } from "@ai-webmail/domain/source-consent";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import {
	exerciseConditionalSelection,
	exerciseOrdinarySelection,
} from "./reviewed-selection.integration-fixture";

/** Synthetic accepted-reply evidence only; never invokes mail or model providers. */
export async function exerciseConditionalApproval(
	db: WebmailDatabase,
	pool: Pool,
	owner: MailboxActor,
	sender: MailboxActor,
	box: string,
	intentId: string,
	defaultScope: DecisionScope,
	candidateRevisionId: string,
	content: Record<string, unknown>,
	assessmentId: string,
) {
	const venueId = `conditional_${randomUUID()}`,
		now = Date.now(),
		expiry = new Date(now + 600000).toISOString();
	const windowEnd = Math.floor(now / 60000) * 60000 + 5 * 60000;
	const windowStart = windowEnd - 86400000;
	const cutoffMinute =
		new Date(windowEnd).getUTCHours() * 60 +
		new Date(windowEnd).getUTCMinutes();
	const day = new Date(windowStart).toISOString().slice(0, 10),
		nextDay = new Date(windowEnd).toISOString().slice(0, 10);
	const [assessment] = await db
		.select()
		.from(schema.sourcePrivacyAssessments)
		.where(eq(schema.sourcePrivacyAssessments.id, assessmentId));
	const scopeFor = (
		conditionKind: "default" | "event" | "override",
	): DecisionScope => ({
		...defaultScope,
		venueId,
		conditionKind,
	});
	const grants = new Map<string, { authorityId: string; consentId: string }>();
	for (const kind of ["default", "event", "override"] as const) {
		const scope = scopeFor(kind),
			authorityId = randomUUID(),
			consentId = randomUUID();
		assert.equal(
			(
				await changeDecisionAuthority(db, owner, box, {
					operationId: authorityId,
					expectedVersion: 0,
					reason: "Synthetic conditional authority",
					action: "replace",
					configuration: {
						scope,
						timezone: "UTC",
						cutoffMinute,
						approverIds: [owner.userId],
						sourceReviewerIds: [sender.userId],
						expiresAt: expiry,
					},
				})
			).status,
			200,
		);
		assert.equal(
			(
				await changeSourceConsent(db, sender, box, {
					operationId: consentId,
					expectedVersion: 0,
					reason: "Synthetic conditional structured consent",
					action: "grant",
					intentId,
					scope,
					assessmentId,
					assessmentVersion: assessment.version,
					fragmentDigest: assessment.selectedDigest,
					expiresAt: expiry,
					permitDerivedStructuredPolicy: true,
				})
			).status,
			200,
		);
		grants.set(kind, { authorityId, consentId });
	}
	const condition = {
		kind: "event" as const,
		tradingDate: day,
		occurrenceId: "night",
	};
	const configuration = {
		venueId,
		timezone: "UTC",
		cutoffMinute,
		sourceDescription: "Synthetic reviewed calendar",
		sourceReference: "Synthetic fixture",
		observedAt: new Date(now - 1000).toISOString(),
		freshUntil: new Date(now + 3600000).toISOString(),
		coverage: [{ tradingDate: day, state: "events", occurrenceIds: ["night"] }],
		occurrences: [
			{
				id: "night",
				tradingDate: day,
				startsAt: new Date(windowStart + 3600000).toISOString(),
				endsAt: new Date(windowEnd - 3600000).toISOString(),
				evidenceReference: "Synthetic event",
			},
		],
	};
	const calendarCommand = {
		operationId: randomUUID(),
		venueId,
		expectedVersion: 0,
		reason: "Synthetic owner calendar attestation",
		action: "attest",
		configuration,
		confirmVenueAuthority: true,
		confirmCompleteCoverage: true,
	};
	assert.equal(
		(await changeCalendarEvidence(db, owner, box, calendarCommand)).status,
		200,
	);
	const preview = await previewCandidateExtraction(
		db,
		owner,
		box,
		intentId,
		candidateRevisionId,
	);
	assert(preview.previewId);
	const capture = await captureExtraction(db, owner, box, {
		intentId,
		candidateRevisionId,
		previewDigest: preview.previewId,
	});
	assert(capture.runId);
	const extracted = await readExtraction(db, owner, box, capture.runId);
	assert(extracted.hints?.length);
	const extraction = {
		runId: capture.runId,
		hintFingerprint: extracted.hints[0].fingerprint,
		confirmInterpretation: true,
	};
	const makeCommand = async (
		c: PolicyCondition,
		overrides: Record<string, unknown> = {},
		linked = false,
	) => {
		const proposalId = randomUUID(),
			proposalRevisionId = randomUUID();
		const proposal = {
			...content,
			venueId,
			condition: c,
			statementKind:
				c.kind === "default"
					? "general_policy"
					: c.kind === "event"
						? "event_exception"
						: "temporary_override",
			tax: "included",
			minimumQuantity: 1,
			confidence: 1,
			temporal: {
				kind: "absolute",
				validFrom: new Date(windowStart).toISOString(),
				validUntil: new Date(
					Date.parse(`${day}T00:00:00.000Z`) + 3 * 86400000,
				).toISOString(),
				timezone: "UTC",
				cutoffMinute,
			},
			...overrides,
		};
		assert.equal(
			(
				await changeFactProposal(db, owner, box, {
					operationId: proposalRevisionId,
					proposalId,
					expectedVersion: 0,
					reason: "Synthetic exact conditional proposal",
					action: "propose",
					intentId,
					candidateRevisionId,
					content: proposal,
					...(linked ? { extraction } : {}),
				})
			).status,
			200,
		);
		const scopeDigest = approvalHistoryDigest(scopeFor(c.kind), c),
			grant = grants.get(c.kind);
		assert(scopeDigest && grant);
		return {
			operationId: randomUUID(),
			scopeDigest,
			expectedVersion: 0,
			reason: "Explicit synthetic conditional review",
			action: "approve",
			proposalId,
			proposalRevisionId,
			...grant,
			expiresAt: expiry,
			confirmInterpretation: true,
			confirmScope: true,
			confirmValidity: true,
			confirmSourceAuthority: true,
			confirmCalendar: true,
			calendarRevisionId: calendarCommand.operationId,
		};
	};
	const eventGrant = grants.get("event");
	assert(eventGrant);
	const command = await makeCommand(condition, {}, true),
		factId = command.operationId;
	assert.equal(
		(await changeDefaultApproval(db, owner, box, command)).status,
		409,
	);
	assert.equal(
		(await changeConditionalApproval(db, sender, box, command)).status,
		404,
	);
	for (const patch of [
		{ calendarRevisionId: randomUUID() },
		{
			scopeDigest: approvalHistoryDigest(scopeFor("event"), {
				...condition,
				tradingDate: nextDay,
			}),
		},
	])
		assert.equal(
			(
				await changeConditionalApproval(db, owner, box, {
					...command,
					...patch,
				})
			).status,
			409,
		);
	assert.equal(
		(
			await changeConditionalApproval(db, owner, box, {
				...command,
				confirmCalendar: false,
			})
		).status,
		400,
	);
	const selectionContext = {
		db,
		pool,
		owner,
		sender,
		box,
		scope: scopeFor("default"),
		makeCommand,
		calendarCommand,
		day,
		windowEnd,
	};
	await exerciseOrdinarySelection(selectionContext);
	const results = await Promise.all([
		changeConditionalApproval(db, owner, box, command),
		changeConditionalApproval(db, owner, box, command),
	]);
	assert(results.every((r) => r.status === 200));
	assert.equal(results.filter((r) => !r.replayed).length, 1);
	const queries: string[] = [];
	const logged = drizzle(pool, {
		schema,
		logger: {
			logQuery(q) {
				queries.push(q);
			},
		},
	});
	const read = () => readConditionalApproval(logged, owner, box, factId);
	const priceReads = () =>
		queries.filter(
			(q) =>
				q.includes('from "app"."policy_approval_values"') &&
				q.includes('"value_minor"'),
		).length;
	const visible = await read();
	assert.equal(visible.status, 200);
	assert.equal(visible.valueMinor, 2000);
	assert.deepEqual(visible.condition, condition);
	assert.equal(visible.calendarRevisionId, calendarCommand.operationId);
	assert.equal(visible.selectable, false);
	assert.equal(priceReads(), 1);
	assert.equal((await readDefaultApproval(db, owner, box, factId)).status, 404);
	assert.equal(
		(await readDefaultApprovalHistory(db, owner, box, command.scopeDigest))
			.status,
		409,
	);
	const revoke = {
		operationId: randomUUID(),
		scopeDigest: command.scopeDigest,
		expectedVersion: 1,
		reason: "Synthetic conditional withdrawal",
		action: "revoke",
		factId,
	};
	assert.equal(
		(await changeDefaultApproval(db, owner, box, revoke)).status,
		409,
	);
	assert.equal(
		(await changeDefaultApproval(db, owner, box, command)).status,
		409,
	);
	const rollback = new Error("rollback synthetic conditional scenario");
	const isolated = async (run: (tx: WebmailDatabase) => Promise<void>) =>
		assert.rejects(
			logged.transaction(async (tx) => {
				await run(tx);
				throw rollback;
			}),
			(e) => e === rollback,
		);
	for (const invalid of [{}, { kind: null }])
		await assert.rejects(
			db.transaction(async (tx) => {
				await tx
					.update(schema.policyApprovalHeads)
					.set({ condition: invalid })
					.where(eq(schema.policyApprovalHeads.lastFactId, factId));
			}),
			(e) =>
				!!e &&
				typeof e === "object" &&
				"cause" in e &&
				(e.cause as { code?: string }).code === "23514",
		);
	for (const damage of [
		"condition",
		"calendar",
		"consent",
		"authority",
		"value",
		"node",
		"decision",
	]) {
		await isolated(async (tx) => {
			if (damage === "condition")
				await tx
					.update(schema.policyApprovalHeads)
					.set({ condition: { ...condition, tradingDate: nextDay } })
					.where(eq(schema.policyApprovalHeads.lastFactId, factId));
			if (damage === "calendar")
				await tx
					.delete(schema.calendarEvidenceRevisions)
					.where(
						eq(
							schema.calendarEvidenceRevisions.id,
							calendarCommand.operationId,
						),
					);
			if (damage === "consent")
				await tx
					.delete(schema.sourceConsentRevisions)
					.where(eq(schema.sourceConsentRevisions.id, eventGrant.consentId));
			if (damage === "authority")
				await tx
					.delete(schema.decisionAuthorityRevisions)
					.where(
						eq(schema.decisionAuthorityRevisions.id, eventGrant.authorityId),
					);
			if (damage === "value")
				await tx
					.delete(schema.policyApprovalValues)
					.where(eq(schema.policyApprovalValues.factId, factId));
			if (damage === "node")
				await tx
					.delete(schema.policyApprovalNodes)
					.where(eq(schema.policyApprovalNodes.id, factId));
			if (damage === "decision")
				await tx
					.delete(schema.policyApprovalDecisions)
					.where(eq(schema.policyApprovalDecisions.id, factId));
			assert.equal(
				(await readConditionalApproval(tx, owner, box, factId)).status,
				404,
				damage,
			);
			if (damage === "node" || damage === "condition")
				assert.equal(
					(
						await changeConditionalApproval(tx, owner, box, {
							...command,
							operationId: randomUUID(),
							expectedVersion: 1,
						})
					).status,
					409,
				);
		});
	}
	// Same-content calendar replacement is a new authority decision, never a renewal of prior approval.
	await isolated(async (tx) => {
		assert.equal(
			(
				await changeCalendarEvidence(tx, owner, box, {
					...calendarCommand,
					operationId: randomUUID(),
					expectedVersion: 1,
				})
			).status,
			200,
		);
		assert.equal(
			(await readConditionalApproval(tx, owner, box, factId)).status,
			404,
		);
		const history = await readConditionalApprovalHistory(
			tx,
			owner,
			box,
			command.scopeDigest,
		);
		assert.equal(history.nodes?.length, 1);
		assert.equal(
			(await changeConditionalApproval(tx, owner, box, revoke)).status,
			200,
			"revocation survives unavailable calendar",
		);
		await tx
			.delete(schema.policyApprovalDecisions)
			.where(eq(schema.policyApprovalDecisions.id, revoke.operationId));
		assert.equal(
			(await readConditionalApproval(tx, owner, box, factId)).status,
			404,
			"permanent tombstone survives receipt retention",
		);
	});
	for (const kind of ["event", "override"] as const) {
		const other = await makeCommand({
			...condition,
			kind,
			tradingDate: nextDay,
		});
		assert.equal(
			(
				await changeConditionalApproval(db, owner, box, {
					...other,
					scopeDigest: command.scopeDigest,
					expectedVersion: 1,
				})
			).status,
			409,
			"cannot supersede another night's history",
		);
	}
	// A later trading date can reuse a label but receives its own immutable history.
	const future = await makeCommand({ ...condition, tradingDate: nextDay });
	await isolated(async (tx) => {
		const replacement = randomUUID();
		assert.equal(
			(
				await changeCalendarEvidence(tx, owner, box, {
					...calendarCommand,
					operationId: replacement,
					expectedVersion: 1,
					configuration: {
						...configuration,
						coverage: [
							{
								tradingDate: nextDay,
								state: "events",
								occurrenceIds: ["night"],
							},
						],
						occurrences: [
							{
								...configuration.occurrences[0],
								tradingDate: nextDay,
								startsAt: new Date(windowEnd + 3600000).toISOString(),
								endsAt: new Date(windowEnd + 23 * 3600000).toISOString(),
							},
						],
					},
				})
			).status,
			200,
		);
		assert.equal(
			(
				await changeConditionalApproval(tx, owner, box, {
					...future,
					calendarRevisionId: replacement,
					expiresAt: new Date(windowEnd - 1).toISOString(),
				})
			).status,
			409,
			"approval must remain eligible when its future window begins",
		);
		assert.equal(
			(
				await changeConditionalApproval(tx, owner, box, {
					...future,
					calendarRevisionId: replacement,
				})
			).status,
			200,
		);
		const h = await readConditionalApprovalHistory(
			tx,
			owner,
			box,
			future.scopeDigest,
		);
		assert.equal(h.nodes?.length, 1);
		assert.equal(h.nodes?.[0].supersedes, null);
		assert.deepEqual(h.condition, { ...condition, tradingDate: nextDay });
		const review = await readConditionalApproval(
			tx,
			owner,
			box,
			future.operationId,
		);
		assert.equal(review.status, 200);
		assert.equal(
			review.selectable,
			false,
			"future owner inspection is not runtime eligibility",
		);
		assert.equal(
			(await readConditionalApproval(tx, owner, box, factId)).status,
			404,
			"replacement calendar cannot revive old history",
		);
	});
	const partial = await makeCommand(condition, {
		temporal: {
			kind: "absolute",
			validFrom: new Date(now).toISOString(),
			validUntil: new Date(now + 86400000).toISOString(),
			timezone: "UTC",
			cutoffMinute,
		},
	});
	assert.equal(
		(
			await changeConditionalApproval(db, owner, box, {
				...partial,
				expectedVersion: 1,
			})
		).status,
		409,
		"never widen partial validity",
	);
	const named = await makeCommand(
		{ ...condition, kind: "override" },
		{ value: { kind: "money_exact", minor: 1500, currency: "USD" } },
	);
	await exerciseConditionalSelection(selectionContext, command, named);
	assert.equal(
		(await changeConditionalApproval(db, owner, box, named)).status,
		200,
	);
	assert.equal(
		(await readConditionalApprovalHistory(db, owner, box, named.scopeDigest))
			.nodes?.[0].supersedes,
		null,
	);
	const unnamed = await makeCommand({
		...condition,
		kind: "override",
		occurrenceId: null,
	});
	assert.equal(
		(await changeConditionalApproval(db, owner, box, unnamed)).status,
		409,
		"null override requires explicit no-events",
	);
	await isolated(async (tx) => {
		const replacement = randomUUID();
		assert.equal(
			(
				await changeCalendarEvidence(tx, owner, box, {
					...calendarCommand,
					operationId: replacement,
					expectedVersion: 1,
					configuration: {
						...configuration,
						coverage: [
							{ tradingDate: day, state: "no_events", occurrenceIds: [] },
						],
						occurrences: [],
					},
				})
			).status,
			200,
		);
		assert.equal(
			(
				await changeConditionalApproval(tx, owner, box, {
					...unnamed,
					calendarRevisionId: replacement,
				})
			).status,
			200,
		);
		assert.equal(
			(
				await readConditionalApprovalHistory(
					tx,
					owner,
					box,
					unnamed.scopeDigest,
				)
			).nodes?.[0].supersedes,
			null,
		);
		assert.equal(
			(await readConditionalApproval(tx, owner, box, factId)).status,
			404,
		);
	});
	// Current proof withdrawal prevents retained price reads; metadata/revocation remain available.
	await isolated(async (tx) => {
		assert.equal(
			(
				await changeSourceConsent(tx, sender, box, {
					operationId: randomUUID(),
					intentId,
					expectedVersion: 1,
					reason: "Synthetic source withdrawal",
					action: "withdraw",
					scopeDigest: decisionScopeDigest(scopeFor("event")),
				})
			).status,
			200,
		);
		assert.equal(
			(await readConditionalApproval(tx, owner, box, factId)).status,
			404,
		);
		assert.equal(
			(await changeConditionalApproval(tx, owner, box, revoke)).status,
			200,
		);
	});
	// Block the head update after all proofs, then cross approval expiry. The entire successor rolls back.
	const [head] = await db
		.select()
		.from(schema.policyApprovalHeads)
		.where(eq(schema.policyApprovalHeads.lastFactId, factId));
	const blocker = await pool.connect();
	let pending: ReturnType<typeof changeConditionalApproval> | undefined;
	const expiring = {
		...command,
		operationId: randomUUID(),
		expectedVersion: 1,
		expiresAt: new Date(Date.now() + 1800).toISOString(),
	};
	try {
		await blocker.query("begin");
		await blocker.query(
			"select id from app.policy_approval_heads where id=$1 for update",
			[head.id],
		);
		const {
			rows: [{ pid }],
		} = await blocker.query("select pg_backend_pid() pid");
		pending = changeConditionalApproval(db, owner, box, expiring);
		let waiting = false;
		const deadline = Date.now() + 1300;
		while (Date.now() < deadline) {
			await blocker.query("select pg_stat_clear_snapshot()");
			const {
				rows: [r],
			} = await blocker.query(
				"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike 'update%policy_approval_heads%') waiting",
				[pid],
			);
			if (r.waiting) {
				waiting = true;
				break;
			}
			await new Promise((r) => setTimeout(r, 10));
		}
		assert(
			waiting,
			"conditional storage really waits after current proof checks",
		);
		await new Promise((r) =>
			setTimeout(
				r,
				Math.max(0, Date.parse(expiring.expiresAt) - Date.now() + 100),
			),
		);
		await blocker.query("commit");
		assert.equal((await pending).status, 409);
	} finally {
		await blocker.query("rollback");
		await pending;
		blocker.release();
	}
	assert.equal(
		(await readConditionalApprovalHistory(db, owner, box, command.scopeDigest))
			.version,
		1,
	);
	assert.equal(
		(
			await db
				.select()
				.from(schema.policyApprovalNodes)
				.where(eq(schema.policyApprovalNodes.id, expiring.operationId))
		).length,
		0,
	);
	assert.equal(
		(
			await db
				.select()
				.from(schema.policyApprovalValues)
				.where(eq(schema.policyApprovalValues.factId, expiring.operationId))
		).length,
		0,
	);
	assert.equal(
		(
			await db
				.select()
				.from(schema.policyApprovalDecisions)
				.where(eq(schema.policyApprovalDecisions.id, expiring.operationId))
		).length,
		0,
	);
	queries.length = 0;
	// Actual calendar replacement followed by a proof-first read (logger contains SQL text only).
	assert.equal(
		(
			await changeCalendarEvidence(db, owner, box, {
				...calendarCommand,
				operationId: randomUUID(),
				expectedVersion: 1,
			})
		).status,
		200,
	);
	assert.equal((await read()).status, 404);
	assert.equal(priceReads(), 0);
	const fleetingCalendar = randomUUID(),
		expires = Date.now() + 2200;
	assert.equal(
		(
			await changeCalendarEvidence(db, owner, box, {
				...calendarCommand,
				operationId: fleetingCalendar,
				expectedVersion: 2,
				configuration: {
					...configuration,
					freshUntil: new Date(expires).toISOString(),
				},
			})
		).status,
		200,
	);
	const fleeting = {
		...named,
		operationId: randomUUID(),
		expectedVersion: 1,
		calendarRevisionId: fleetingCalendar,
		expiresAt: new Date(expires - 100).toISOString(),
	};
	assert.equal(
		(await changeConditionalApproval(db, owner, box, fleeting)).status,
		200,
	);
	const permissionBlocker = await pool.connect();
	let pendingRead: ReturnType<typeof readConditionalApproval> | undefined;
	try {
		await permissionBlocker.query("begin");
		await permissionBlocker.query(
			"select user_id from app.mailbox_memberships where mailbox_id=$1 and user_id=$2 for update",
			[box, sender.userId],
		);
		const {
			rows: [{ pid }],
		} = await permissionBlocker.query("select pg_backend_pid() pid");
		queries.length = 0;
		pendingRead = readConditionalApproval(
			logged,
			owner,
			box,
			fleeting.operationId,
		);
		let waiting = false;
		const deadline = Date.now() + 1300;
		while (Date.now() < deadline) {
			await permissionBlocker.query("select pg_stat_clear_snapshot()");
			const {
				rows: [r],
			} = await permissionBlocker.query(
				"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike '%mailbox_memberships%') waiting",
				[pid],
			);
			if (r.waiting) {
				waiting = true;
				break;
			}
			await new Promise((r) => setTimeout(r, 10));
		}
		assert(waiting, "conditional read actually waits on source permission");
		await new Promise((r) =>
			setTimeout(r, Math.max(0, expires - Date.now() + 100)),
		);
		await permissionBlocker.query("commit");
		assert.equal((await pendingRead).status, 404);
		assert.equal(
			priceReads(),
			0,
			"proof/calendar expiry during wait prevents retained price query",
		);
	} finally {
		await permissionBlocker.query("rollback");
		await pendingRead;
		permissionBlocker.release();
	}
	assert.equal(
		(await changeConditionalApproval(db, owner, box, revoke)).status,
		200,
	);
	assert.equal(
		(await changeConditionalApproval(db, owner, box, revoke)).replayed,
		true,
	);
	assert.equal(
		(await changeDefaultApproval(db, owner, box, revoke)).status,
		409,
	);
}
