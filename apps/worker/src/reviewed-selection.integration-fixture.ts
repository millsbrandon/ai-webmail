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
import { readFactProposal } from "@ai-webmail/domain/fact-proposal-store";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import {
	selectNoEventDefaultPolicy,
	selectReviewedPolicy,
} from "@ai-webmail/domain/no-event-selection";
import type { PolicyCondition } from "@ai-webmail/domain/policy-selection";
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
	const db = drizzle(pool, {
		schema,
		logger: {
			logQuery(q) {
				queries.push(q);
			},
		},
	});
	return {
		db,
		queries,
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
