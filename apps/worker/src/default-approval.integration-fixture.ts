import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxMemberships,
	organizationMemberships,
	policyApprovalDecisions,
	policyApprovalHeads,
	policyApprovalNodes,
	policyApprovalValues,
	sourceConsentRevisions,
	sourcePrivacyAssessments,
} from "@ai-webmail/db/schema";
import {
	changeDecisionAuthority,
	type DecisionScope,
	decisionScopeDigest,
} from "@ai-webmail/domain/decision-authority";
import {
	changeDefaultApproval,
	readDefaultApproval,
	readDefaultApprovalHistory,
} from "@ai-webmail/domain/default-approval";
import { changeFactProposal } from "@ai-webmail/domain/fact-proposal-store";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import {
	changeSourceConsent,
	loadSourceConsent,
} from "@ai-webmail/domain/source-consent";
import { and, eq } from "drizzle-orm";
import type { Pool } from "pg";
import { exerciseConditionalApproval } from "./conditional-approval.integration-fixture";
import {
	exerciseNoEventFutureTransition,
	exerciseNoEventSelection,
} from "./no-event-selection.integration-fixture";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
/** Reuses only the caller's synthetic accepted-send fixture. No provider or network sends. */
export async function exerciseDefaultApproval(
	db: WebmailDatabase,
	pool: Pool,
	owner: MailboxActor,
	sender: MailboxActor,
	box: string,
	intentId: string,
	scope: DecisionScope,
	candidateRevisionId: string,
	content: Record<string, unknown>,
) {
	const makeProposal = async (extra: Record<string, unknown> = {}) => {
		const proposalId = randomUUID(),
			revisionId = randomUUID();
		const r = await changeFactProposal(db, owner, box, {
			operationId: revisionId,
			proposalId,
			expectedVersion: 0,
			reason: "Explicit synthetic default approval proposal",
			action: "propose",
			intentId,
			candidateRevisionId,
			content: {
				...content,
				tax: "included",
				minimumQuantity: 1,
				confidence: 1,
				...extra,
			},
		});
		assert.equal(r.status, 200);
		return { proposalId, proposalRevisionId: revisionId };
	};
	const p = await makeProposal();
	const consent = await loadSourceConsent(db, owner, box, intentId, scope);
	assert.equal(consent.status, 200);
	assert(consent.consentId);
	const consentId = consent.consentId;
	const authorityId = randomUUID(),
		scopeDigest = decisionScopeDigest(scope),
		expiry = new Date(Date.now() + 600000).toISOString();
	const command = {
		operationId: randomUUID(),
		scopeDigest,
		expectedVersion: 0,
		reason: "Human confirmed exact synthetic default policy",
		action: "approve",
		...p,
		consentId: consent.consentId,
		authorityId,
		expiresAt: expiry,
		confirmInterpretation: true,
		confirmScope: true,
		confirmValidity: true,
		confirmSourceAuthority: true,
	};
	assert.equal(
		(await changeDefaultApproval(db, owner, box, command)).status,
		403,
		"owner alone is not delegated authority",
	);
	assert.equal(
		(
			await changeDecisionAuthority(db, owner, box, {
				operationId: authorityId,
				expectedVersion: 0,
				reason: "Explicit synthetic source and approver delegation",
				action: "replace",
				configuration: {
					scope,
					timezone: "America/New_York",
					cutoffMinute: 240,
					approverIds: [owner.userId],
					sourceReviewerIds: [sender.userId],
					expiresAt: expiry,
				},
			})
		).status,
		200,
	);
	assert.equal(
		(await changeDefaultApproval(db, sender, box, command)).status,
		404,
	);
	assert.equal(
		(
			await changeDefaultApproval(db, owner, box, {
				...command,
				confirmInterpretation: false,
			})
		).status,
		400,
	);
	assert.equal(
		(
			await changeDefaultApproval(db, owner, box, {
				...command,
				consentId: randomUUID(),
			})
		).status,
		409,
	);
	assert.equal(
		(
			await changeDefaultApproval(db, owner, box, {
				...command,
				authorityId: randomUUID(),
			})
		).status,
		403,
	);
	assert.equal(
		(
			await changeDefaultApproval(db, owner, box, {
				...command,
				scopeDigest: hash("wrong"),
			})
		).status,
		409,
	);
	for (const extra of [
		{ tax: "unknown" },
		{ statementKind: "quotation" },
		{
			condition: {
				kind: "event",
				occurrenceId: "event",
				tradingDate: "2026-12-30",
			},
		},
		{ temporal: { ...(content.temporal as object), timezone: "UTC" } },
	]) {
		const bad = await makeProposal(extra);
		assert.notEqual(
			(
				await changeDefaultApproval(db, owner, box, {
					...command,
					...bad,
					operationId: randomUUID(),
				})
			).status,
			200,
		);
	}
	const results = await Promise.all([
		changeDefaultApproval(db, owner, box, command),
		changeDefaultApproval(db, owner, box, command),
	]);
	assert(results.every((r) => r.status === 200));
	assert.equal(results.filter((r) => !r.replayed).length, 1);
	const factId = command.operationId;
	const read = () => readDefaultApproval(db, owner, box, factId);
	const visible = await read();
	assert.equal(visible.status, 200);
	assert.equal(visible.valueMinor, 2000);
	assert.equal(visible.reviewOnly, true);
	assert.equal(visible.selectable, false);
	assert.equal(
		(await readDefaultApproval(db, sender, box, factId)).status,
		404,
	);
	// Stored shape validation applies before replay and revocation, not just new approval.
	const boundaryRollback = new Error("synthetic boundary rollback");
	for (const patch of [
		{ conditionKind: "event" },
		{ conditionKind: "override" },
		{ subject: "different_synthetic_subject" },
		{ tradingDate: "2026-12-30" },
		{ occurrenceId: "synthetic-event" },
	])
		await assert.rejects(
			db.transaction(async (tx) => {
				await tx
					.update(policyApprovalHeads)
					.set({ scope: { ...scope, ...patch } })
					.where(eq(policyApprovalHeads.lastFactId, factId));
				assert.equal(
					(await changeDefaultApproval(tx, owner, box, command)).status,
					409,
					"no replay through an invalid or conditional head",
				);
				assert.equal(
					(
						await changeDefaultApproval(tx, owner, box, {
							...command,
							operationId: randomUUID(),
							expectedVersion: 1,
						})
					).status,
					409,
					"no successor through an invalid head",
				);
				assert.equal(
					(
						await changeDefaultApproval(tx, owner, box, {
							operationId: randomUUID(),
							scopeDigest,
							expectedVersion: 1,
							reason: "Synthetic cross-boundary revocation",
							action: "revoke",
							factId,
						})
					).status,
					409,
					"default revocation cannot mutate another condition",
				);
				assert.equal(
					(await readDefaultApprovalHistory(tx, owner, box, scopeDigest))
						.status,
					409,
				);
				assert.equal(
					(await readDefaultApproval(tx, owner, box, factId)).status,
					404,
				);
				const [node] = await tx
					.select()
					.from(policyApprovalNodes)
					.where(eq(policyApprovalNodes.id, factId));
				const decisions = await tx
					.select()
					.from(policyApprovalDecisions)
					.where(eq(policyApprovalDecisions.factId, factId));
				const [head] = await tx
					.select()
					.from(policyApprovalHeads)
					.where(eq(policyApprovalHeads.lastFactId, factId));
				assert.equal(node.revoked, false);
				assert.equal(decisions.length, 1);
				assert.equal(head.version, 1);
				throw boundaryRollback;
			}),
			(e) => e === boundaryRollback,
		);
	assert.equal(
		(await read()).status,
		200,
		"rolled-back adversarial fixtures preserve original approval",
	);
	assert(consent.assessmentId);
	await exerciseConditionalApproval(
		db,
		pool,
		owner,
		sender,
		box,
		intentId,
		scope,
		candidateRevisionId,
		content,
		consent.assessmentId,
	);
	await exerciseNoEventSelection(db, pool, owner, sender, box, scope, factId);
	const metadata = await readDefaultApprovalHistory(
		db,
		owner,
		box,
		scopeDigest,
	);
	assert.equal(metadata.status, 200);
	assert.equal(metadata.nodes?.length, 1);
	assert(!JSON.stringify(metadata).includes("valueMinor"));
	assert(!JSON.stringify(metadata).includes("proposalRevisionId"));
	const rollback = new Error("rollback synthetic default approval case");
	for (const damage of ["value", "node", "decision", "consent"]) {
		await assert.rejects(
			db.transaction(async (tx) => {
				if (damage === "value")
					await tx
						.delete(policyApprovalValues)
						.where(eq(policyApprovalValues.factId, factId));
				if (damage === "node")
					await tx
						.delete(policyApprovalNodes)
						.where(eq(policyApprovalNodes.id, factId));
				if (damage === "decision")
					await tx
						.delete(policyApprovalDecisions)
						.where(eq(policyApprovalDecisions.id, factId));
				if (damage === "consent")
					await tx
						.delete(sourceConsentRevisions)
						.where(eq(sourceConsentRevisions.id, consentId));
				assert.equal(
					(await readDefaultApproval(tx, owner, box, factId)).status,
					404,
				);
				if (damage === "node")
					assert.equal(
						(
							await changeDefaultApproval(tx, owner, box, {
								...command,
								operationId: randomUUID(),
								expectedVersion: 1,
							})
						).status,
						409,
						"missing last node is not an empty scope",
					);
				throw rollback;
			}),
			(e) => e === rollback,
		);
	}

	for (const changed of ["authority", "consent", "assessment", "proposal"])
		await assert.rejects(
			db.transaction(async (tx) => {
				if (changed === "authority")
					assert.equal(
						(
							await changeDecisionAuthority(tx, owner, box, {
								operationId: randomUUID(),
								expectedVersion: 1,
								reason: "Replacement same scoped delegation",
								action: "replace",
								configuration: {
									scope,
									timezone: "America/New_York",
									cutoffMinute: 240,
									approverIds: [owner.userId],
									sourceReviewerIds: [sender.userId],
									expiresAt: expiry,
								},
							})
						).status,
						200,
					);
				if (changed === "proposal")
					assert.equal(
						(
							await changeFactProposal(tx, owner, box, {
								operationId: randomUUID(),
								proposalId: p.proposalId,
								expectedVersion: 1,
								reason: "Renewed proposal review",
								action: "propose",
								intentId,
								candidateRevisionId,
								content: {
									...content,
									tax: "included",
									minimumQuantity: 1,
									confidence: 1,
								},
							})
						).status,
						200,
					);
				if (changed === "assessment" || changed === "consent") {
					const [assessment] = await tx
						.select()
						.from(sourcePrivacyAssessments)
						.where(eq(sourcePrivacyAssessments.id, consent.assessmentId ?? ""));
					if (changed === "assessment")
						await tx.insert(sourcePrivacyAssessments).values({
							...assessment,
							id: randomUUID(),
							version: assessment.version + 1,
						});
					else
						assert.equal(
							(
								await changeSourceConsent(tx, sender, box, {
									operationId: randomUUID(),
									expectedVersion: consent.version,
									reason: "Renewed consent requires new factual review",
									action: "grant",
									intentId,
									permitDerivedStructuredPolicy: true,
									scope,
									assessmentId: assessment.id,
									assessmentVersion: assessment.version,
									fragmentDigest: assessment.selectedDigest,
									expiresAt: expiry,
								})
							).status,
							200,
						);
				}
				assert.equal(
					(await readDefaultApproval(tx, owner, box, factId)).status,
					404,
					"replacement evidence cannot silently renew prior approval",
				);
				throw rollback;
			}),
			(e) => e === rollback,
		);
	for (const replay of [false, true]) {
		const blocker = await pool.connect();
		let pending: ReturnType<typeof changeDefaultApproval> | undefined;
		try {
			await blocker.query("begin");
			await blocker.query(
				"select id from app.mailboxes where id=$1 for update",
				[box],
			);
			const {
				rows: [{ pid }],
			} = await blocker.query("select pg_backend_pid() pid");
			pending = changeDefaultApproval(
				db,
				owner,
				box,
				replay
					? command
					: { ...command, operationId: randomUUID(), expectedVersion: 1 },
			);
			let waiting = false;
			const deadline = Date.now() + 1500;
			while (Date.now() < deadline) {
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
			assert(
				waiting,
				"approval and receipt wait for mailbox before owner revocation",
			);
			await blocker.query(
				"update app.organization_memberships set role='member' where organization_id=$1 and user_id=$2",
				[owner.organizationId, owner.userId],
			);
			await blocker.query("commit");
			assert.equal((await pending).status, 404);
		} finally {
			await blocker.query("rollback");
			await pending;
			blocker.release();
		}
		await db
			.update(organizationMemberships)
			.set({ role: "owner" })
			.where(
				and(
					eq(organizationMemberships.organizationId, owner.organizationId),
					eq(organizationMemberships.userId, owner.userId),
				),
			);
	}
	const [h] = await db
		.select()
		.from(policyApprovalHeads)
		.where(eq(policyApprovalHeads.lastFactId, factId));
	// Wait at the storage update after all current proof checks; both metadata and values roll back.
	const blocker = await pool.connect();
	let pending: ReturnType<typeof changeDefaultApproval> | undefined;
	const expiring = {
		...command,
		operationId: randomUUID(),
		expectedVersion: 1,
		expiresAt: new Date(Date.now() + 1400).toISOString(),
	};
	try {
		await blocker.query("begin");
		await blocker.query(
			"select id from app.policy_approval_heads where id=$1 for update",
			[h.id],
		);
		const {
			rows: [{ pid }],
		} = await blocker.query("select pg_backend_pid() pid");
		pending = changeDefaultApproval(db, owner, box, expiring);
		let waiting = false;
		const deadline = Date.now() + 1000;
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
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		assert(waiting, "approval storage actually blocks after proof checks");
		await new Promise((resolve) =>
			setTimeout(
				resolve,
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
		(
			await db
				.select()
				.from(policyApprovalHeads)
				.where(eq(policyApprovalHeads.id, h.id))
		)[0].version,
		1,
	);
	assert.equal(
		(
			await db
				.select()
				.from(policyApprovalNodes)
				.where(eq(policyApprovalNodes.id, expiring.operationId))
		).length,
		0,
	);
	assert.equal(
		(
			await db
				.select()
				.from(policyApprovalValues)
				.where(eq(policyApprovalValues.factId, expiring.operationId))
		).length,
		0,
	);
	assert.equal(
		(
			await db
				.select()
				.from(policyApprovalDecisions)
				.where(eq(policyApprovalDecisions.id, expiring.operationId))
		).length,
		0,
	);
	// Different requests at one expected version produce exactly one successor.
	const future = await makeProposal({
		temporal: {
			...(content.temporal as object),
			validFrom: new Date(Date.now() + 3000).toISOString(),
		},
	});
	const race = await Promise.all([
		changeDefaultApproval(db, owner, box, {
			...command,
			...future,
			operationId: randomUUID(),
			expectedVersion: 1,
		}),
		changeDefaultApproval(db, owner, box, {
			...command,
			...future,
			operationId: randomUUID(),
			expectedVersion: 1,
		}),
	]);
	assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
	const successor = race.find((r) => r.status === 200)?.factId;
	assert(successor);
	await exerciseNoEventFutureTransition(
		db,
		pool,
		owner,
		sender,
		box,
		scope,
		factId,
		successor,
	);
	const after = await readDefaultApprovalHistory(db, owner, box, scopeDigest);
	assert.equal(after.nodes?.length, 2);
	assert.equal(
		after.nodes?.find((n) => n.id === successor)?.supersedes,
		factId,
	);
	assert.equal(
		(await read()).status,
		200,
		"future successor preserves owner review of independently authorized predecessor",
	);
	assert.equal(
		(
			await changeDefaultApproval(db, owner, box, {
				...command,
				operationId: randomUUID(),
				expectedVersion: 2,
			})
		).status,
		409,
		"backward effective dates rejected",
	);

	await assert.rejects(
		db.transaction(async (tx) => {
			await tx
				.delete(policyApprovalNodes)
				.where(eq(policyApprovalNodes.id, factId));
			assert.equal(
				(await readDefaultApprovalHistory(tx, owner, box, scopeDigest)).status,
				409,
				"missing predecessor prevents complete metadata history",
			);
			assert.equal(
				(
					await changeDefaultApproval(tx, owner, box, {
						...command,
						...future,
						operationId: randomUUID(),
						expectedVersion: 2,
					})
				).status,
				409,
			);
			throw rollback;
		}),
		(e) => e === rollback,
	);
	const revoke = {
		operationId: randomUUID(),
		scopeDigest,
		expectedVersion: 2,
		reason: "Revoke still-effective predecessor",
		action: "revoke",
		factId,
	};
	assert.equal(
		(await changeDefaultApproval(db, owner, box, revoke)).status,
		200,
	);
	assert.equal(
		(await changeDefaultApproval(db, owner, box, command)).status,
		200,
		"historical approval receipt has no retained amount",
	);
	const historicalReceipt = await changeDefaultApproval(
		db,
		owner,
		box,
		command,
	);
	assert.equal(historicalReceipt.status, 200);
	assert(!("valueMinor" in historicalReceipt));
	assert(!("scope" in historicalReceipt));
	assert.equal((await read()).status, 404);
	await db
		.delete(policyApprovalDecisions)
		.where(eq(policyApprovalDecisions.id, revoke.operationId));
	assert.equal(
		(await read()).status,
		404,
		"retained node tombstone survives revocation record deletion",
	);
	assert.equal(
		(await readDefaultApproval(db, owner, box, successor)).status,
		200,
	);
	// Revocation is available after delegation loss; no source private value is needed.
	await assert.rejects(
		db.transaction(async (tx) => {
			await tx
				.update(organizationMemberships)
				.set({ role: "member" })
				.where(
					and(
						eq(organizationMemberships.organizationId, owner.organizationId),
						eq(organizationMemberships.userId, owner.userId),
					),
				);
			assert.equal(
				(await readDefaultApproval(tx, owner, box, successor)).status,
				404,
			);
			throw rollback;
		}),
		(e) => e === rollback,
	);
	await assert.rejects(
		db.transaction(async (tx) => {
			await tx
				.update(mailboxMemberships)
				.set({ role: "viewer" })
				.where(
					and(
						eq(mailboxMemberships.mailboxId, box),
						eq(mailboxMemberships.userId, sender.userId),
					),
				);
			assert.equal(
				(await readDefaultApproval(tx, owner, box, successor)).status,
				404,
			);
			assert.equal(
				(
					await changeDefaultApproval(tx, owner, box, {
						...revoke,
						operationId: randomUUID(),
						expectedVersion: 3,
						factId: successor,
					})
				).status,
				200,
			);
			throw rollback;
		}),
		(e) => e === rollback,
	);
	// At both approval caps, revocation capacity remains for every existing node.
	for (const mailboxCap of [false, true])
		await assert.rejects(
			db.transaction(async (tx) => {
				const [node] = await tx
					.select()
					.from(policyApprovalNodes)
					.where(eq(policyApprovalNodes.id, successor));
				if (mailboxCap) {
					const extraHeads = Array.from({ length: 998 }, (_, i) => ({
						...h,
						id: randomUUID(),
						scopeDigest: hash(`synthetic-cap-${i}`),
						lastFactId: randomUUID(),
						declaredCount: 1,
						version: 1,
					}));
					await tx.insert(policyApprovalHeads).values(extraHeads);
					await tx.insert(policyApprovalNodes).values(
						extraHeads.map((x) => ({
							...node,
							id: x.lastFactId,
							headId: x.id,
							supersedes: null,
						})),
					);
				} else {
					let prior = successor;
					const extra = [];
					for (let i = 0; i < 98; i++) {
						const id = randomUUID();
						extra.push({ ...node, id, supersedes: prior });
						prior = id;
					}
					await tx.insert(policyApprovalNodes).values(extra);
					await tx
						.update(policyApprovalHeads)
						.set({ declaredCount: 100, lastFactId: prior })
						.where(eq(policyApprovalHeads.id, h.id));
				}
				assert.equal(
					(
						await changeDefaultApproval(tx, owner, box, {
							...command,
							...future,
							operationId: randomUUID(),
							expectedVersion: 3,
						})
					).status,
					409,
				);
				assert.equal(
					(
						await changeDefaultApproval(tx, owner, box, {
							...revoke,
							operationId: randomUUID(),
							expectedVersion: 3,
							factId: successor,
						})
					).status,
					200,
				);
				throw rollback;
			}),
			(e) => e === rollback,
		);
}
