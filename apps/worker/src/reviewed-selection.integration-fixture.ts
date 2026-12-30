import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import * as schema from "@ai-webmail/db/schema";
import { changeCalendarEvidence } from "@ai-webmail/domain/calendar-store";
import type { DecisionScope } from "@ai-webmail/domain/decision-authority";
import {
	changeConditionalApproval,
	changeDefaultApproval,
	readApprovalScopeHistory,
	readConditionalApproval,
} from "@ai-webmail/domain/default-approval";
import {
	dismissExtractionHint,
	withdrawExtraction,
} from "@ai-webmail/domain/extraction-records";
import {
	changeFactProposal,
	readFactProposal,
} from "@ai-webmail/domain/fact-proposal-store";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import {
	selectNoEventDefaultPolicy,
	selectReviewedPolicy,
} from "@ai-webmail/domain/no-event-selection";
import type { PolicyCondition } from "@ai-webmail/domain/policy-selection";
import { changeSourceConsent } from "@ai-webmail/domain/source-consent";
import {
	eraseSourcePayloads,
	parseSourcePayloadErasure,
} from "@ai-webmail/domain/source-payload-erasure";
import { blockSourceLearning } from "@ai-webmail/domain/source-retention";
import { readSourceRetentionInventory } from "@ai-webmail/domain/source-retention-inventory";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";

type Command = Record<string, unknown> & {
	operationId: string;
	scopeDigest: string;
	expectedVersion: number;
};
type Context = {
	db: WebmailDatabase;
	pool: Pool;
	owner: MailboxActor;
	sender: MailboxActor;
	box: string;
	scope: DecisionScope;
	makeCommand: (
		c: PolicyCondition,
		overrides?: Record<string, unknown>,
	) => Promise<Command>;
	calendarCommand: Record<string, unknown> & {
		operationId: string;
		configuration: Record<string, unknown>;
	};
	day: string;
	windowEnd: number;
};
const money = (minor: number) => ({
	value: { kind: "money_exact", minor, currency: "USD" },
});
async function isolated(
	db: WebmailDatabase,
	run: (tx: WebmailDatabase) => Promise<void>,
) {
	const rollback = new Error("synthetic selection rollback");
	await assert.rejects(
		db.transaction(async (tx) => {
			await run(tx);
			throw rollback;
		}),
		(e) => e === rollback,
	);
}
function logger(pool: Pool) {
	const queries: string[] = [];
	let failQuery: string | null = null;
	let injected = false;
	const db = drizzle(pool, {
		schema,
		logger: {
			logQuery(q) {
				queries.push(q);
				if (failQuery && q.toLowerCase().includes(failQuery)) {
					failQuery = null;
					injected = true;
					throw new Error("synthetic erasure stage failure");
				}
			},
		},
	});
	return {
		db,
		queries,
		failAt: (pattern: string) => {
			injected = false;
			failQuery = pattern;
		},
		didInject: () => injected,
		clearFailure: () => {
			failQuery = null;
		},
		priceReads: () =>
			queries.filter(
				(q) =>
					q.includes('from "app"."policy_approval_values"') &&
					q.includes('"value_minor"'),
			).length,
	};
}
/** Hypothetical human-reviewed fixture: ordinary $15 then unqualified same-scope $20. */
export async function exerciseOrdinarySelection(c: Context) {
	const { db, owner, sender, box, scope } = c,
		first = await c.makeCommand({ kind: "default" }, money(1500)),
		later = {
			...(await c.makeCommand({ kind: "default" }, money(2000))),
			expectedVersion: 1,
		};
	const logged = logger(c.pool),
		calendarRevisionId = randomUUID();
	const noEventOverride = await c.makeCommand(
		{ kind: "override", tradingDate: c.day, occurrenceId: null },
		money(1500),
	);
	await isolated(logged.db, async (tx) => {
		assert.equal(
			(
				await changeCalendarEvidence(tx, owner, box, {
					...c.calendarCommand,
					operationId: calendarRevisionId,
					expectedVersion: 1,
					configuration: {
						...c.calendarCommand.configuration,
						coverage: [
							{ tradingDate: c.day, state: "no_events", occurrenceIds: [] },
						],
						occurrences: [],
					},
				})
			).status,
			200,
		);
		assert.equal(
			(await changeDefaultApproval(tx, owner, box, first)).status,
			200,
		);
		let selected = await selectReviewedPolicy(tx, owner, box, scope);
		assert.equal(selected.selection?.status, "selected");
		if (selected.selection?.status === "selected") {
			assert.equal(selected.selection.valueMinor, 1500);
			assert.equal(selected.selection.condition, "default");
		}
		assert.equal(
			(await selectReviewedPolicy(tx, sender, box, scope)).status,
			404,
		);
		assert.equal(
			(
				await selectReviewedPolicy(tx, owner, box, {
					...scope,
					tradingDate: c.day,
				})
			).status,
			400,
		);
		assert.equal(
			(await changeDefaultApproval(tx, owner, box, later)).status,
			200,
		);
		logged.queries.length = 0;
		selected = await selectReviewedPolicy(tx, owner, box, scope);
		assert.equal(selected.selection?.status, "selected");
		if (selected.selection?.status === "selected") {
			assert.equal(selected.selection.valueMinor, 2000);
			assert.deepEqual(selected.selection.factIds, [later.operationId]);
		}
		assert.equal(
			logged.priceReads(),
			1,
			"superseded private value not fetched",
		);
		const metadata = await readApprovalScopeHistory(tx, owner, box, scope);
		assert.equal(metadata.nodes?.length, 2);
		assert(!JSON.stringify(metadata).includes("valueMinor"));
		await isolated(tx, async (nested) => {
			assert.equal(
				(
					await changeConditionalApproval(nested, owner, box, {
						...noEventOverride,
						calendarRevisionId,
					})
				).status,
				200,
			);
			const chosen = await selectReviewedPolicy(nested, owner, box, scope);
			assert.equal(chosen.selection?.status, "selected");
			if (chosen.selection?.status === "selected")
				assert.equal(chosen.selection.valueMinor, 1500);
			assert.equal(
				(await selectNoEventDefaultPolicy(nested, owner, box, scope)).selection
					?.status,
				"review",
				"legacy path cannot silently ignore a no-event override",
			);
			assert.equal(
				(
					await changeConditionalApproval(nested, owner, box, {
						operationId: randomUUID(),
						scopeDigest: noEventOverride.scopeDigest,
						expectedVersion: 1,
						reason: "Synthetic no-event override revoked",
						action: "revoke",
						factId: noEventOverride.operationId,
					})
				).status,
				200,
			);
			assert.equal(
				(await selectReviewedPolicy(nested, owner, box, scope)).selection
					?.status,
				"review",
			);
			assert.equal(
				(await selectNoEventDefaultPolicy(nested, owner, box, scope)).selection
					?.status,
				"review",
				"revoked conditional metadata also blocks legacy fallback",
			);
		});

		await tx
			.delete(schema.policyApprovalValues)
			.where(eq(schema.policyApprovalValues.factId, later.operationId));
		logged.queries.length = 0;
		assert.equal(
			(await selectReviewedPolicy(tx, owner, box, scope)).selection?.status,
			"review",
		);
		assert.equal(
			logged.priceReads(),
			0,
			"missing current value never resurrects $15",
		);
	});
	assert.equal(
		(
			await readApprovalScopeHistory(db, owner, box, {
				...scope,
				subject: "unrecorded",
			})
		).nodes?.length,
		0,
	);
}
/** Separate scenario: ordinary $15, applicable event $20, explicit reviewed override $15. */
export async function exerciseConditionalSelection(
	c: Context,
	event: Command,
	override: Command,
) {
	const { db, owner, sender, box, scope } = c,
		ordinary = await c.makeCommand({ kind: "default" }, money(1500)),
		logged = logger(c.pool);
	assert.equal(
		(await changeDefaultApproval(db, owner, box, ordinary)).status,
		200,
	);
	let selected = await selectReviewedPolicy(logged.db, owner, box, scope);
	assert.equal(selected.selection?.status, "selected");
	if (selected.selection?.status === "selected") {
		assert.equal(selected.selection.valueMinor, 2000);
		assert.equal(selected.selection.condition, "event");
		assert.deepEqual(selected.selection.factIds, [event.operationId]);
	}
	assert.equal(logged.priceReads(), 2);
	await isolated(logged.db, async (tx) => {
		const proposal = await readFactProposal(
			tx,
			owner,
			box,
			String(event.proposalId),
		);
		assert(proposal.status === 200);
		const block = await blockSourceLearning(tx, sender, box, {
			intentId: proposal.intentId,
			operationId: randomUUID(),
			confirmPermanentBlock: true,
		});
		assert.equal(block.status, 200);
		logged.queries.length = 0;
		const inventory = await readSourceRetentionInventory(
			tx,
			sender,
			box,
			proposal.intentId,
		);
		assert(inventory.status === 200);
		assert(inventory.counts.approvalValues >= 2);
		assert(inventory.counts.approvalDecisions >= 2);
		assert.equal(inventory.counts.origins, 1);
		assert.equal(inventory.counts.runs, 1);
		assert.equal(inventory.counts.hints, 1);
		assert(
			!logged.queries.some(
				(q) =>
					q.includes('"value_minor"') ||
					q.includes('"quote_text"') ||
					q.includes('"selected_text"'),
			),
		);
		assert(!JSON.stringify(inventory).includes("Fictional"));
		logged.queries.length = 0;
		assert.equal(
			(await readConditionalApproval(tx, owner, box, event.operationId)).status,
			404,
		);
		assert.equal(logged.priceReads(), 0);
		assert.equal(
			(await selectReviewedPolicy(tx, owner, box, scope)).selection?.status,
			"review",
		);
		assert(proposal.extraction);
		const link = proposal.extraction;
		const dismissal = {
			runId: link.runId,
			operationId: randomUUID(),
			fingerprint: link.hintFingerprint,
			reason: "Synthetic source-specific dismissal reason",
		};
		assert.equal(
			(await dismissExtractionHint(tx, owner, box, dismissal)).status,
			200,
		);
		const command = {
			intentId: proposal.intentId,
			operationId: randomUUID(),
			confirmAttributableErasure: true,
		};
		assert.deepEqual(parseSourcePayloadErasure(command), command);
		assert.equal(
			parseSourcePayloadErasure({
				...command,
				confirmAttributableErasure: false,
			}),
			null,
		);
		assert.equal(
			parseSourcePayloadErasure({ ...command, reason: "extra" }),
			null,
		);
		assert.equal(
			(await eraseSourcePayloads(tx, owner, box, command)).status,
			404,
		);
		const before = await readSourceRetentionInventory(
			tx,
			sender,
			box,
			proposal.intentId,
		);
		assert(
			before.status === 200 &&
				before.counts.hints === 1 &&
				before.counts.dismissals === 1,
		);
		await assert.rejects(
			tx.transaction(async (nested) => {
				await nested
					.update(schema.policyApprovalValues)
					.set({ valueMinor: null })
					.where(eq(schema.policyApprovalValues.factId, event.operationId));
			}),
			(e: unknown) =>
				(e as { cause?: { code?: string } }).cause?.code === "23514",
			"normal approval may not have missing price",
		);

		const originalAssessment = await tx
			.select()
			.from(schema.sourcePrivacyAssessments)
			.where(eq(schema.sourcePrivacyAssessments.intentId, proposal.intentId));

		for (const stage of [
			"update app.source_privacy_assessments",
			"update app.reviewed_candidate_revisions",
			"update app.fact_proposal_revisions",
			"update app.source_consent_revisions",
			"update app.policy_approval_decisions",
			"update app.policy_approval_values",
			"update app.extraction_hint_dismissals",
			"delete from app.extraction_hints",
			"update app.extraction_runs",
			'update "app"."source_learning_blocks"',
		]) {
			logged.failAt(stage);
			try {
				await assert.rejects(eraseSourcePayloads(tx, sender, box, command));
				assert(logged.didInject(), stage);
			} finally {
				logged.clearFailure();
			}
			const afterFailure = await readSourceRetentionInventory(
				tx,
				sender,
				box,
				proposal.intentId,
			);
			assert.deepEqual(afterFailure, before, stage);
			assert.deepEqual(
				await tx
					.select()
					.from(schema.sourcePrivacyAssessments)
					.where(
						eq(schema.sourcePrivacyAssessments.intentId, proposal.intentId),
					),
				originalAssessment,
				stage,
			);
		}
		const erased = await eraseSourcePayloads(tx, sender, box, command);
		assert(erased.status === 200);
		assert.equal(erased.complete, false);
		assert.equal(erased.attributablePayloadsErased, true);
		assert(erased.erasedRows > 0);
		const retry = await eraseSourcePayloads(tx, sender, box, command);
		assert(retry.status === 200);
		assert.equal(retry.replayed, true);
		assert.equal(
			(
				await eraseSourcePayloads(tx, sender, box, {
					...command,
					operationId: randomUUID(),
				})
			).status,
			409,
		);
		const after = await readSourceRetentionInventory(
			tx,
			sender,
			box,
			proposal.intentId,
		);
		assert(after.status === 200);
		assert.equal(after.attributablePayloadsErased, true);
		assert.equal(after.counts.selectedAssessments, 0);
		assert.equal(after.counts.candidatePayloads, 0);
		assert.equal(after.counts.pendingProposals, 0);
		assert.equal(after.counts.approvalPayloads, 0);
		assert.equal(after.counts.hints, 0);
		for (const key of [
			"assessments",
			"candidates",
			"captures",
			"proposals",
			"origins",
			"runs",
			"dismissals",
			"consentHeads",
			"consentRevisions",
			"approvalValues",
			"approvalDecisions",
		] as const)
			assert.equal(after.counts[key], before.counts[key], key);
		const [value] = await tx
			.select()
			.from(schema.policyApprovalValues)
			.where(eq(schema.policyApprovalValues.factId, event.operationId));
		assert.equal(value.intentId, proposal.intentId);
		assert.equal(value.valueMinor, null);
		assert.equal(value.confidence, null);
		assert(value.erasedAt);
		await assert.rejects(
			tx.transaction(async (nested) => {
				await nested
					.update(schema.policyApprovalValues)
					.set({ valueMinor: 2000, confidence: 1 })
					.where(eq(schema.policyApprovalValues.factId, event.operationId));
			}),
			(e: unknown) =>
				(e as { cause?: { code?: string } }).cause?.code === "23514",
			"erased approval cannot carry price",
		);

		const [revision] = await tx
			.select()
			.from(schema.factProposalRevisions)
			.where(eq(schema.factProposalRevisions.id, proposal.revisionId));
		assert.equal(revision.state, "pending_review");
		assert.equal(revision.content, null);
		assert.equal(revision.quoteText, null);
		assert.equal(revision.reason, "Source learning erased");
		assert(revision.contentDigest);
		const [run] = await tx
			.select()
			.from(schema.extractionRuns)
			.where(eq(schema.extractionRuns.id, link.runId));
		assert(run.erasedAt);
		assert.equal(run.hintCount, 1);
		assert.equal(run.dismissalCount, 1);
		const [dismissed] = await tx
			.select()
			.from(schema.extractionHintDismissals)
			.where(
				eq(schema.extractionHintDismissals.operationId, dismissal.operationId),
			);
		assert.equal(dismissed.reason, "Source learning erased");
		assert.equal(
			(await dismissExtractionHint(tx, owner, box, dismissal)).replayed,
			true,
		);
		const withdrawal = {
			runId: link.runId,
			operationId: randomUUID(),
			reason: "Synthetic new reason after erasure",
		};
		assert.equal(
			(await withdrawExtraction(tx, owner, box, withdrawal)).status,
			200,
		);
		const [withdrawn] = await tx
			.select()
			.from(schema.extractionRuns)
			.where(eq(schema.extractionRuns.id, link.runId));
		assert.equal(withdrawn.withdrawalReason, "Source learning erased");
		const proposalWithdraw = {
			operationId: randomUUID(),
			proposalId: proposal.proposalId,
			expectedVersion: proposal.version,
			action: "withdraw",
			reason: "Synthetic post erasure proposal withdrawal",
		};
		assert.equal(
			(await changeFactProposal(tx, owner, box, proposalWithdraw)).status,
			200,
		);
		const [withdrawnProposal] = await tx
			.select()
			.from(schema.factProposalRevisions)
			.where(eq(schema.factProposalRevisions.id, proposalWithdraw.operationId));
		assert.equal(withdrawnProposal.reason, "Source learning erased");
		assert(withdrawnProposal.erasedAt);
		const [consentHead] = await tx
			.select()
			.from(schema.sourceConsentHeads)
			.where(eq(schema.sourceConsentHeads.intentId, proposal.intentId))
			.limit(1);
		const consentWithdraw = {
			operationId: randomUUID(),
			intentId: proposal.intentId,
			expectedVersion: consentHead.version,
			scopeDigest: consentHead.scopeDigest,
			action: "withdraw",
			reason: "Synthetic post erasure consent withdrawal",
		};
		assert.equal(
			(await changeSourceConsent(tx, sender, box, consentWithdraw)).status,
			200,
		);
		const [withdrawnConsent] = await tx
			.select()
			.from(schema.sourceConsentRevisions)
			.where(eq(schema.sourceConsentRevisions.id, consentWithdraw.operationId));
		assert.equal(withdrawnConsent.reason, "Source learning erased");
		assert(withdrawnConsent.erasedAt);
		const revokeId = randomUUID();

		assert.equal(
			(
				await changeConditionalApproval(tx, owner, box, {
					action: "revoke",
					operationId: revokeId,
					scopeDigest: event.scopeDigest,
					expectedVersion: 1,
					factId: event.operationId,
					reason: "Synthetic post erasure revoke",
				})
			).status,
			200,
		);
		const [revocation] = await tx
			.select()
			.from(schema.policyApprovalDecisions)
			.where(eq(schema.policyApprovalDecisions.id, revokeId));
		assert.equal(revocation.reason, "Source learning erased");
		const currentHistory = await readApprovalScopeHistory(
			tx,
			owner,
			box,
			scope,
		);
		assert(currentHistory.nodes?.some((n) => n.id === event.operationId));
		assert.equal(
			(await selectReviewedPolicy(tx, owner, box, scope)).selection?.status,
			"review",
		);
		await tx
			.delete(schema.manualReviewProofs)
			.where(eq(schema.manualReviewProofs.intentId, proposal.intentId));
		const finalRetry = await eraseSourcePayloads(tx, sender, box, command);
		assert(finalRetry.status === 200);
		assert.equal(finalRetry.replayed, true);
	});

	const origin = await readFactProposal(
		db,
		owner,
		box,
		String(event.proposalId),
	);
	assert(origin.status === 200 && origin.extraction);
	const link = origin.extraction;
	for (const wholeRun of [false, true]) {
		await isolated(logged.db, async (tx) => {
			const command = {
				runId: link.runId,
				operationId: randomUUID(),
				reason: "Synthetic revocation of extraction evidence",
			};
			assert.equal(
				(wholeRun
					? await withdrawExtraction(tx, owner, box, command)
					: await dismissExtractionHint(tx, owner, box, {
							...command,
							fingerprint: link.hintFingerprint,
						})
				).status,
				200,
			);
			logged.queries.length = 0;
			assert.equal(
				(await readConditionalApproval(tx, owner, box, event.operationId))
					.status,
				404,
			);
			assert.equal(logged.priceReads(), 0);
			assert.equal(
				(await selectReviewedPolicy(tx, owner, box, scope)).selection?.status,
				"review",
			);
		});
	}

	assert.equal(
		(await selectNoEventDefaultPolicy(db, owner, box, scope)).selection?.status,
		"review",
		"compatibility path still rejects events",
	);
	assert.equal(
		(await changeConditionalApproval(db, owner, box, override)).status,
		200,
	);
	selected = await selectReviewedPolicy(db, owner, box, scope);
	assert.equal(selected.selection?.status, "selected");
	if (selected.selection?.status === "selected") {
		assert.equal(selected.selection.valueMinor, 1500);
		assert.equal(selected.selection.condition, "override");
		assert.deepEqual(selected.selection.factIds, [override.operationId]);
		assert.equal(
			selected.selection.scheduleEvidenceId,
			c.calendarCommand.operationId,
		);
	}
	assert(selected.expiresAt && selected.expiresAt.getTime() <= c.windowEnd);
	assert.equal(
		(await selectReviewedPolicy(db, sender, box, scope)).status,
		404,
	);
	logged.queries.length = 0;
	const metadata = await readApprovalScopeHistory(logged.db, owner, box, scope);
	assert.equal(metadata.nodes?.length, 3);
	assert.equal(logged.priceReads(), 0);
	for (const damage of [
		"revoke",
		"missing_value",
		"missing_node",
		"condition",
		"calendar",
		"unknown",
	]) {
		await isolated(logged.db, async (tx) => {
			if (damage === "revoke")
				assert.equal(
					(
						await changeConditionalApproval(tx, owner, box, {
							operationId: randomUUID(),
							scopeDigest: override.scopeDigest,
							expectedVersion: 1,
							reason: "Synthetic explicit withdrawal",
							action: "revoke",
							factId: override.operationId,
						})
					).status,
					200,
				);
			if (damage === "missing_value")
				await tx
					.delete(schema.policyApprovalValues)
					.where(eq(schema.policyApprovalValues.factId, override.operationId));
			if (damage === "missing_node")
				await tx
					.delete(schema.policyApprovalNodes)
					.where(eq(schema.policyApprovalNodes.id, override.operationId));
			if (damage === "condition")
				await tx
					.update(schema.policyApprovalHeads)
					.set({
						condition: {
							kind: "override",
							tradingDate: c.day,
							occurrenceId: "different",
						},
					})
					.where(
						eq(schema.policyApprovalHeads.lastFactId, override.operationId),
					);
			if (damage === "calendar" || damage === "unknown")
				assert.equal(
					(
						await changeCalendarEvidence(tx, owner, box, {
							...c.calendarCommand,
							operationId: randomUUID(),
							expectedVersion: 1,
							configuration:
								damage === "unknown"
									? {
											...c.calendarCommand.configuration,
											coverage: [
												{
													tradingDate: new Date(c.windowEnd)
														.toISOString()
														.slice(0, 10),
													state: "no_events",
													occurrenceIds: [],
												},
											],
											occurrences: [],
										}
									: c.calendarCommand.configuration,
						})
					).status,
					200,
				);
			logged.queries.length = 0;
			const result = await selectReviewedPolicy(tx, owner, box, scope);
			assert.notEqual(result.selection?.status, "selected", damage);
			assert(
				logged.priceReads() < 3,
				"unavailable override value is never queried",
			);
			if (damage === "missing_node" || damage === "condition")
				assert.equal(
					result.status,
					409,
					"incomplete conditional ancestry blocks the full plan",
				);
		});
	}
	// Expire a proof already loaded while a later retained-value metadata read waits.
	const ordered = await readApprovalScopeHistory(db, owner, box, scope);
	assert(ordered.nodes?.length === 3);
	const firstId = ordered.nodes[0].id,
		lastId = ordered.nodes[2].id;
	const [original] = await db
		.select({ expiresAt: schema.policyApprovalValues.expiresAt })
		.from(schema.policyApprovalValues)
		.where(eq(schema.policyApprovalValues.factId, firstId));
	const expires = Date.now() + 2200;
	await db
		.update(schema.policyApprovalValues)
		.set({ expiresAt: new Date(expires) })
		.where(eq(schema.policyApprovalValues.factId, firstId));
	const blocker = await c.pool.connect();
	let pending: ReturnType<typeof selectReviewedPolicy> | undefined;
	try {
		await blocker.query("begin");
		await blocker.query(
			"select fact_id from app.policy_approval_values where fact_id=$1 for update",
			[lastId],
		);
		const {
			rows: [{ pid }],
		} = await blocker.query("select pg_backend_pid() pid");
		logged.queries.length = 0;
		pending = selectReviewedPolicy(logged.db, owner, box, scope);
		let waiting = false;
		const deadline = Date.now() + 1300;
		while (Date.now() < deadline) {
			await blocker.query("select pg_stat_clear_snapshot()");
			const {
				rows: [r],
			} = await blocker.query(
				"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike '%policy_approval_values%' and query ilike '%for share%') waiting",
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
			"selection actually blocks after loading earlier applicable proofs",
		);
		assert.equal(logged.priceReads(), 2);
		await new Promise((r) =>
			setTimeout(r, Math.max(0, expires - Date.now() + 100)),
		);
		await blocker.query("commit");
		const result = await pending;
		assert.equal(
			result.selection?.status,
			"review",
			"already-loaded expired eligibility cannot be used after wait",
		);
	} finally {
		await blocker.query("rollback");
		await pending;
		blocker.release();
		await db
			.update(schema.policyApprovalValues)
			.set({ expiresAt: original.expiresAt })
			.where(eq(schema.policyApprovalValues.factId, firstId));
	}
	// A condition with another exact subject does not enter this scope's complete history.
	await isolated(db, async (tx) => {
		await tx
			.update(schema.policyApprovalHeads)
			.set({
				scope: { ...scope, subject: "unrelated", conditionKind: "override" },
			})
			.where(eq(schema.policyApprovalHeads.lastFactId, override.operationId));
		const h = await readApprovalScopeHistory(tx, owner, box, scope);
		assert.equal(h.nodes?.length, 2);
	});
}
