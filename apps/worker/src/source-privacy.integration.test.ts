import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import { createDatabase } from "@ai-webmail/db/client";
import * as fullSchema from "@ai-webmail/db/schema";
import {
	authSessions,
	conversationCopies,
	conversationMessages,
	conversations,
	factProposalRevisions,
	learningObservations,
	learningPolicyRevisions,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	manualReviewProofs,
	organizationMemberships,
	organizations,
	outbox,
	reviewedCandidateRevisions,
	reviewedCaptureReceipts,
	reviewedLearningEvents,
	sourceConsentHeads,
	sourceConsentRevisions,
	sourceLearningBlocks,
	sourcePrivacyAssessments,
	submissionAcknowledgements,
	users,
} from "@ai-webmail/db/schema";
import { changeContextCategory } from "@ai-webmail/domain/context-category";
import { readContextEvidence } from "@ai-webmail/domain/context-evidence";
import { decisionScopeDigest } from "@ai-webmail/domain/decision-authority";
import {
	changeFactProposal,
	readFactProposal,
} from "@ai-webmail/domain/fact-proposal-store";
import {
	captureHistoricalBackfillEntry,
	parseBackfillCapture,
	parseBackfillPreview,
	previewHistoricalBackfill,
} from "@ai-webmail/domain/historical-backfill";
import { changeLearningPolicy } from "@ai-webmail/domain/learning-authorization";
import {
	createManuallyReviewedIntent,
	manualIntentFingerprint,
} from "@ai-webmail/domain/manual-review-proof";
import {
	captureReviewedCandidate,
	readReviewedCandidate,
} from "@ai-webmail/domain/reviewed-capture";
import {
	changeSourceConsent,
	loadSourceConsent,
	parseSourceConsentCommand,
} from "@ai-webmail/domain/source-consent";
import { eraseSourcePayloads } from "@ai-webmail/domain/source-payload-erasure";
import {
	changeSourcePrivacy,
	readSharedSourceFragment,
} from "@ai-webmail/domain/source-privacy";
import { blockSourceLearning } from "@ai-webmail/domain/source-retention";
import { readSourceRetentionInventory } from "@ai-webmail/domain/source-retention-inventory";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { exerciseDefaultApproval } from "./default-approval.integration-fixture";
import { exerciseExtractionPreview } from "./extraction-preview.integration-fixture";
import {
	prepareReviewedSubmission,
	recordSubmissionAcknowledgement,
} from "./reviewed-submission";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
test("reviewed evidence, capture and fact proposals preserve privacy, authority and retention boundaries", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const org = randomUUID(),
		box = randomUUID(),
		sender = randomUUID(),
		owner = randomUUID(),
		session = randomUUID(),
		conversation = randomUUID(),
		logical = randomUUID(),
		message = randomUUID();
	const scope = { organizationId: org, mailboxId: box },
		actor = { organizationId: org, userId: sender },
		ownerActor = { organizationId: org, userId: owner };
	const account = {
		...scope,
		user: `${box}@example.test`,
		pass: "unused-synthetic",
		credential: "synthetic-binding",
	};
	const selected =
		"😀 Fictional policy scenarios: ordinary admission starts at $15 and later changes to $20. In a separate event scenario, ordinary admission is $15, event admission is $20, and an explicitly approved tonight-only override is $15.";
	const body = `Private customer reference. ${selected} Private account details.`;
	const start = Array.from(body).indexOf("😀"),
		end = start + Array.from(selected).length;
	const content = {
		recipient: "customer@example.test",
		cc: "",
		bcc: "hidden@example.test",
		subject: "Synthetic reviewed reply",
		body,
		attachments: [],
		replyHeaders: { inReplyTo: "question@example.test", references: [] },
		replySourceLogicalId: logical,
	};
	const fp = manualIntentFingerprint(content, account.user);
	assert(fp);
	const expiration = new Date(Date.now() + 86400000).toISOString();
	const config = {
		enabled: true,
		learnerIds: [sender],
		reviewerIds: [sender],
		expiresAt: expiration,
		rules: [
			{
				id: randomUUID(),
				effect: "allow" as const,
				target: "all_customer" as const,
				value: "",
				subdomains: false,
				reviewerIds: [sender],
				expiresAt: expiration,
			},
		],
	};
	let policyId = "",
		policyVersion = 0,
		categoryId = "",
		categoryVersion = 0,
		evidenceDigest = "";
	const setPolicy = async (configuration = config) => {
		const result = await changeLearningPolicy(db, ownerActor, box, {
			operationId: randomUUID(),
			expectedVersion: policyVersion,
			reason: "Synthetic policy decision",
			configuration,
		});
		assert.equal(result.status, 200);
		assert(result.revision);
		policyId = result.revision.id;
		policyVersion = result.revision.version;
	};
	const setCategory = async (category = "customer") => {
		const result = await changeContextCategory(db, ownerActor, box, {
			operationId: randomUUID(),
			contextId: logical,
			expectedVersion: categoryVersion,
			reason: "Synthetic context decision",
			action: "review",
			evidenceDigest,
			category,
			expiresAt: expiration,
		});
		assert.equal(result.status, 200);
		assert(result.decision);
		categoryId = result.decision.id;
		categoryVersion = result.decision.version;
	};
	const prepare = async () => {
		const id = randomUUID();
		assert.equal(
			(
				await createManuallyReviewedIntent(
					db,
					actor,
					session,
					box,
					{ ...content, id },
					fp.digest,
				)
			).status,
			200,
		);
		await db
			.update(outbox)
			.set({ createdAt: sql`clock_timestamp()-interval '20 seconds'` })
			.where(eq(outbox.id, id));
		const prepared = await prepareReviewedSubmission(pool, account, id);
		assert(prepared.status === 200);
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...scope,
					attemptId: prepared.attempt.id,
					sender: account.user,
					envelope: fp.envelope,
					raw: prepared.raw,
					accepted: fp.envelope,
					rejected: [],
					observedAt: new Date(),
				})
			).status,
			200,
		);
		return { id, attempt: prepared.attempt };
	};
	const command = (
		intentId: string,
		expectedVersion: number,
		shareWithOwners?: boolean,
	) => ({
		operationId: randomUUID(),
		intentId,
		expectedVersion,
		reason: "Synthetic exact selected sharing",
		action: "assess",
		privacy: "potential_shared_policy",
		shareWithOwners,
		payloadDigest: fp.digest,
		policyId,
		policyVersion,
		categoryDecisionId: categoryId,
		categoryDecisionVersion: categoryVersion,
		contextEvidenceDigest: evidenceDigest,
		expiresAt: new Date(Date.now() + 3600000).toISOString(),
		selection: { start, end, digest: hash(selected) },
	});
	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic source privacy" });
		for (const id of [sender, owner]) {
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
			address: account.user,
			displayName: "Synthetic",
		});
		await db.insert(mailboxMemberships).values([
			{ ...scope, userId: sender, role: "responder" },
			{ ...scope, userId: owner, role: "viewer" },
		]);
		await db
			.insert(mailboxConnections)
			.values({ ...scope, credential: account.credential });
		await db.insert(authSessions).values({
			id: session,
			userId: sender,
			tokenHash: randomUUID(),
			csrfTokenHash: randomUUID(),
			idleExpiresAt: new Date(Date.now() + 3600000),
			absoluteExpiresAt: new Date(Date.now() + 86400000),
		});
		await db.insert(mailFolders).values({
			...scope,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		await db.insert(conversations).values({ ...scope, id: conversation });
		await db.insert(conversationMessages).values({
			...scope,
			id: logical,
			conversationId: conversation,
			contentHash: "a".repeat(64),
			size: 100,
		});
		await db.insert(mailMessages).values({
			...scope,
			id: message,
			path: "INBOX",
			uidValidity: 1,
			uid: 1,
			contentHash: "a".repeat(64),
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: "Synthetic question",
			sender: "customer@example.test",
			receivedAt: new Date(),
			body: "Synthetic question only",
			truncated: false,
			attachmentCount: 0,
			attachments: [],
			replyHeaders: {
				addressesComplete: true,
				from: ["customer@example.test"],
				messageId: "question@example.test",
				replyTo: [],
				to: [account.user],
				cc: [],
				references: [],
				threadEvidence: {
					source: "mime",
					complete: true,
					invalid: false,
					truncated: false,
					messageId: "question@example.test",
					inReplyTo: null,
					references: [],
				},
			},
		});
		await db
			.insert(conversationCopies)
			.values({ ...scope, messageId: message, logicalMessageId: logical });
		const evidence = await readContextEvidence(db, ownerActor, box, logical);
		assert(evidence.evidenceDigest);
		evidenceDigest = evidence.evidenceDigest;
		await setPolicy();
		await setCategory();
		const source = await prepare();
		let version = 0;
		const first = command(source.id, version);
		assert.equal(
			(await changeSourcePrivacy(db, ownerActor, box, first)).status,
			404,
			"owner cannot assess another sender private outbox",
		);
		const concurrent = await Promise.all([
			changeSourcePrivacy(db, actor, box, first),
			changeSourcePrivacy(db, actor, box, first),
		]);
		assert(concurrent.every((r) => r.status === 200));
		assert.equal(concurrent.filter((r) => !r.replayed).length, 1);
		version = 1;
		assert.equal(concurrent[0].assessment?.shareWithOwners, false);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
			"positive assessment alone stays private",
		);
		const privateCapture = {
			operationId: randomUUID(),
			intentId: source.id,
			assessmentId: first.operationId,
			expectedVersion: 0,
		};
		assert.equal(
			(await captureReviewedCandidate(db, actor, box, privateCapture)).status,
			200,
		);
		assert.equal(
			(await readReviewedCandidate(db, ownerActor, box, source.id)).status,
			404,
		);
		const share = command(source.id, version, true);
		const shared = await changeSourcePrivacy(db, actor, box, share);
		assert.equal(shared.status, 200);
		assert(shared.assessment);
		version = shared.assessment.version;
		const visible = await readSharedSourceFragment(
			db,
			ownerActor,
			box,
			source.id,
		);
		assert.equal(visible.status, 200);
		assert.equal(visible.fragment, selected);
		assert(!JSON.stringify(visible).includes("Private"));
		assert(!JSON.stringify(visible).includes("hidden@example.test"));
		assert(!("payloadDigest" in visible));
		assert(!("selectionStart" in visible));

		const consentScope = {
			venueId: "synthetic_venue",
			audience: "general_public",
			subject: "synthetic_admission",
			unit: "person",
			currency: "USD",
			currencyMinorDigits: 2,
			tax: "included" as const,
			minimumQuantity: 1,
			conditionKind: "default" as const,
		};
		const consentCommand = {
			operationId: randomUUID(),
			intentId: source.id,
			expectedVersion: 0,
			reason: "Explicit synthetic derived structured policy consent",
			action: "grant",
			permitDerivedStructuredPolicy: true,
			scope: consentScope,
			assessmentId: shared.assessment.id,
			assessmentVersion: shared.assessment.version,
			fragmentDigest: hash(selected),
			expiresAt: new Date(Date.now() + 1800000).toISOString(),
		};
		assert.equal(
			parseSourceConsentCommand({
				...consentCommand,
				permitDerivedStructuredPolicy: undefined,
			}),
			null,
		);
		assert.equal(
			(await loadSourceConsent(db, ownerActor, box, source.id, consentScope))
				.status,
			404,
			"owner sharing does not imply consent",
		);
		assert.equal(
			(await changeSourceConsent(db, ownerActor, box, consentCommand)).status,
			404,
			"owner cannot consent for sender",
		);
		const consentResults = await Promise.all([
			changeSourceConsent(db, actor, box, consentCommand),
			changeSourceConsent(db, actor, box, consentCommand),
		]);
		assert(consentResults.every((r) => r.status === 200));
		assert.equal(consentResults.filter((r) => !r.replayed).length, 1);
		const consentMetadata = await loadSourceConsent(
			db,
			ownerActor,
			box,
			source.id,
			consentScope,
		);
		assert.equal(consentMetadata.status, 200);
		assert(!JSON.stringify(consentMetadata).includes(selected));
		assert(!("fragment" in consentMetadata));
		assert.equal(
			(await loadSourceConsent(db, actor, box, source.id, consentScope)).status,
			404,
			"sender is not owner review audience",
		);
		for (const altered of [
			{ audience: "members" },
			{ venueId: "different" },
			{ tax: "excluded" },
			{ minimumQuantity: 2 },
			{ conditionKind: "event" },
		])
			assert.equal(
				(
					await loadSourceConsent(db, ownerActor, box, source.id, {
						...consentScope,
						...altered,
					})
				).status,
				404,
			);

		assert.equal(
			parseSourceConsentCommand({
				...consentCommand,
				scope: { ...consentScope, tradingDate: "2026-01-01" },
			}),
			null,
			"unknown narrowing conditions cannot be silently dropped",
		);
		assert.equal(
			(
				await loadSourceConsent(db, ownerActor, box, source.id, {
					...consentScope,
					tradingDate: "2026-01-01",
				})
			).status,
			400,
		);
		const consentProofRollback = new Error("rollback synthetic proof loss");
		for (const damage of ["body", "ack"]) {
			await assert.rejects(
				db.transaction(async (tx) => {
					if (damage === "body")
						await tx
							.update(outbox)
							.set({ body: "Changed after review" })
							.where(eq(outbox.id, source.id));
					else
						await tx
							.update(submissionAcknowledgements)
							.set({
								state: "partial",
								accepted: [fp.envelope[0]],
								rejected: fp.envelope.slice(1),
							})
							.where(
								eq(submissionAcknowledgements.attemptId, source.attempt.id),
							);
					assert.equal(
						(
							await changeSourceConsent(tx, actor, box, {
								...consentCommand,
								operationId: randomUUID(),
								expectedVersion: 1,
							})
						).status,
						404,
						"grant requires complete unchanged accepted source",
					);
					throw consentProofRollback;
				}),
				(e) => e === consentProofRollback,
			);
		}
		const consentWithdraw = {
			operationId: randomUUID(),
			intentId: source.id,
			expectedVersion: 1,
			reason: "Withdraw derived use",
			action: "withdraw",
			scopeDigest: decisionScopeDigest(consentScope),
		};
		assert.equal(
			(await changeSourceConsent(db, actor, box, consentWithdraw)).status,
			200,
		);
		assert.equal(
			(await changeSourceConsent(db, actor, box, consentCommand)).status,
			200,
			"receipt is historical only",
		);
		assert.equal(
			(await loadSourceConsent(db, ownerActor, box, source.id, consentScope))
				.status,
			404,
		);
		await db
			.delete(sourceConsentRevisions)
			.where(eq(sourceConsentRevisions.id, consentWithdraw.operationId));
		assert.equal(
			(await loadSourceConsent(db, ownerActor, box, source.id, consentScope))
				.status,
			404,
			"partial retention cannot revive old grant",
		);
		const consentRenew = {
			...consentCommand,
			operationId: randomUUID(),
			expectedVersion: 2,
		};
		assert.equal(
			(await changeSourceConsent(db, actor, box, consentRenew)).status,
			200,
		);
		const rollbackMarker = new Error(
			"rollback synthetic consent source replacement",
		);
		await assert.rejects(
			db.transaction(async (tx) => {
				await tx.insert(sourcePrivacyAssessments).values({
					...shared.assessment,
					id: randomUUID(),
					version: version + 1,
				});
				assert.equal(
					(
						await loadSourceConsent(
							tx,
							ownerActor,
							box,
							source.id,
							consentScope,
						)
					).status,
					404,
					"identical text in a new assessment cannot inherit consent",
				);
				throw rollbackMarker;
			}),
			(e) => e === rollbackMarker,
		);
		await assert.rejects(
			db.transaction(async (tx) => {
				await tx
					.delete(sourcePrivacyAssessments)
					.where(eq(sourcePrivacyAssessments.id, shared.assessment.id));
				assert.equal(
					(
						await loadSourceConsent(
							tx,
							ownerActor,
							box,
							source.id,
							consentScope,
						)
					).status,
					404,
				);
				assert.equal(
					(
						await changeSourceConsent(tx, actor, box, {
							...consentWithdraw,
							operationId: randomUUID(),
							expectedVersion: 3,
						})
					).status,
					200,
					"withdraw after assessment retention",
				);
				throw rollbackMarker;
			}),
			(e) => e === rollbackMarker,
		);

		// A real storage lock crosses expiry after source eligibility was checked.
		const [consentHead] = await db
			.select()
			.from(sourceConsentHeads)
			.where(eq(sourceConsentHeads.intentId, source.id));
		const blockerConsent = await pool.connect();
		let pendingConsent: ReturnType<typeof changeSourceConsent> | undefined;
		const expiringConsent = {
			...consentCommand,
			operationId: randomUUID(),
			expectedVersion: 3,
			expiresAt: new Date(Date.now() + 1400).toISOString(),
		};
		try {
			await blockerConsent.query("begin");
			await blockerConsent.query(
				"select id from app.source_consent_heads where id=$1 for update",
				[consentHead.id],
			);
			const {
				rows: [{ pid }],
			} = await blockerConsent.query("select pg_backend_pid() pid");
			pendingConsent = changeSourceConsent(db, actor, box, expiringConsent);
			let waiting = false;
			const deadline = Date.now() + 1000;
			while (Date.now() < deadline) {
				await blockerConsent.query("select pg_stat_clear_snapshot()");
				const {
					rows: [r],
				} = await blockerConsent.query(
					"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike 'update%source_consent_heads%') waiting",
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
				"consent actually waits at storage update after proof checks",
			);
			await new Promise((resolve) =>
				setTimeout(
					resolve,
					Math.max(0, Date.parse(expiringConsent.expiresAt) - Date.now() + 100),
				),
			);
			await blockerConsent.query("commit");
			assert.equal((await pendingConsent).status, 409);
		} finally {
			await blockerConsent.query("rollback");
			await pendingConsent;
			blockerConsent.release();
		}
		assert.equal(
			(
				await db
					.select()
					.from(sourceConsentHeads)
					.where(eq(sourceConsentHeads.id, consentHead.id))
			)[0].version,
			3,
		);
		assert.equal(
			(
				await db
					.select()
					.from(sourceConsentRevisions)
					.where(eq(sourceConsentRevisions.id, expiringConsent.operationId))
			).length,
			0,
		);
		await assert.rejects(
			db.transaction(async (tx) => {
				await tx
					.delete(manualReviewProofs)
					.where(eq(manualReviewProofs.intentId, source.id));
				assert.equal(
					(
						await changeSourceConsent(tx, actor, box, {
							...consentWithdraw,
							operationId: randomUUID(),
							expectedVersion: 3,
						})
					).status,
					200,
					"withdraw after proof and assessment deletion",
				);
				throw rollbackMarker;
			}),
			(e) => e === rollbackMarker,
		);
		for (const mailboxCapacity of [false, true])
			await assert.rejects(
				db.transaction(async (tx) => {
					if (mailboxCapacity) {
						const [sample] = await tx
							.select()
							.from(sourceConsentRevisions)
							.where(eq(sourceConsentRevisions.id, consentRenew.operationId));
						await tx.insert(sourceConsentRevisions).values(
							Array.from({ length: 998 }, (_, i) => ({
								...sample,
								id: randomUUID(),
								version: 10 + i,
							})),
						);
					} else
						await tx
							.update(sourceConsentHeads)
							.set({ version: 100 })
							.where(eq(sourceConsentHeads.id, consentHead.id));
					const expectedVersion = mailboxCapacity ? 3 : 100;
					assert.equal(
						(
							await changeSourceConsent(tx, actor, box, {
								...consentCommand,
								operationId: randomUUID(),
								expectedVersion,
							})
						).status,
						409,
					);
					assert.equal(
						(
							await changeSourceConsent(tx, actor, box, {
								...consentWithdraw,
								operationId: randomUUID(),
								expectedVersion,
							})
						).status,
						200,
						"reserved terminal withdrawal at capacity",
					);
					assert.equal(
						(
							await changeSourceConsent(tx, actor, box, {
								...consentCommand,
								operationId: randomUUID(),
								expectedVersion: expectedVersion + 1,
							})
						).status,
						409,
					);
					assert.equal(
						(await changeSourceConsent(tx, actor, box, consentCommand)).status,
						200,
					);
					assert.equal(
						(
							await loadSourceConsent(
								tx,
								ownerActor,
								box,
								source.id,
								consentScope,
							)
						).status,
						404,
						"old receipt cannot revive terminal consent",
					);
					throw rollbackMarker;
				}),
				(e) => e === rollbackMarker,
			);
		const competitors = await Promise.all([
			changeSourceConsent(db, actor, box, {
				...consentCommand,
				operationId: randomUUID(),
				expectedVersion: 3,
			}),
			changeSourceConsent(db, actor, box, {
				...consentCommand,
				operationId: randomUUID(),
				expectedVersion: 3,
			}),
		]);
		assert.deepEqual(competitors.map((r) => r.status).sort(), [200, 409]);

		for (const receiptRetry of [false, true]) {
			const blocker = await pool.connect();
			let pending: ReturnType<typeof changeSourceConsent> | undefined;
			try {
				await blocker.query("begin");
				await blocker.query(
					"select id from app.mailboxes where id=$1 for update",
					[box],
				);
				const {
					rows: [{ pid }],
				} = await blocker.query("select pg_backend_pid() pid");
				pending = changeSourceConsent(
					db,
					actor,
					box,
					receiptRetry
						? consentCommand
						: {
								...consentCommand,
								operationId: randomUUID(),
								expectedVersion: 4,
							},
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
					"grant/receipt actually waits for mailbox before source permission revocation",
				);
				await blocker.query(
					"update app.mailbox_memberships set role='viewer' where mailbox_id=$1 and user_id=$2",
					[box, sender],
				);
				await blocker.query("commit");
				assert.equal((await pending).status, 404);
				assert.equal(
					(
						await loadSourceConsent(
							db,
							ownerActor,
							box,
							source.id,
							consentScope,
						)
					).status,
					404,
				);
			} finally {
				await blocker.query("rollback");
				await pending;
				blocker.release();
			}
			await db
				.update(mailboxMemberships)
				.set({ role: "responder" })
				.where(
					and(
						eq(mailboxMemberships.mailboxId, box),
						eq(mailboxMemberships.userId, sender),
					),
				);
		}
		const captureA = {
			operationId: randomUUID(),
			intentId: source.id,
			assessmentId: shared.assessment.id,
			expectedVersion: 1,
		};
		assert.equal(
			(await captureReviewedCandidate(db, ownerActor, box, captureA)).status,
			404,
		);
		const captured = await Promise.all([
			captureReviewedCandidate(db, actor, box, captureA),
			captureReviewedCandidate(db, actor, box, captureA),
		]);
		assert(captured.every((r) => r.status === 200));
		assert.equal(captured.filter((r) => !r.replayed).length, 1);
		const candidateA = await readReviewedCandidate(
			db,
			ownerActor,
			box,
			source.id,
		);
		assert.equal(candidateA.status, 200);
		assert.equal(candidateA.fragment, selected);
		assert.equal(candidateA.state, "pending_review");
		assert(!JSON.stringify(candidateA).includes("Private"));
		assert(!JSON.stringify(candidateA).includes("hidden@example.test"));
		assert(candidateA.revisionId && candidateA.assessmentId);
		const learningBlock = {
			operationId: randomUUID(),
			intentId: source.id,
			confirmPermanentBlock: true,
		};
		assert.equal(
			(await blockSourceLearning(db, ownerActor, box, learningBlock)).status,
			404,
		);
		assert.equal(
			(
				await blockSourceLearning(db, actor, box, {
					...learningBlock,
					intentId: randomUUID(),
				})
			).status,
			404,
		);
		for (const removeProof of [false, true]) {
			await assert.rejects(
				db.transaction(async (tx) => {
					if (removeProof)
						await tx
							.delete(manualReviewProofs)
							.where(eq(manualReviewProofs.intentId, source.id));
					const blocked = await blockSourceLearning(
						tx,
						actor,
						box,
						learningBlock,
					);
					assert.equal(blocked.status, 200);
					assert.equal(blocked.erased, false);
					const inventory = await readSourceRetentionInventory(
						tx,
						actor,
						box,
						source.id,
					);
					assert(inventory.status === 200);
					assert.equal(inventory.erased, false);
					assert.equal(inventory.complete, false);
					assert.equal(inventory.limited, false);
					if (!removeProof) {
						assert.equal(inventory.counts.assessments, 2);
						assert.equal(inventory.counts.selectedAssessments, 2);
						assert.equal(inventory.counts.events, 1);
						assert.equal(inventory.counts.candidates, 2);
						assert.equal(inventory.counts.captures, 2);
						assert.equal(inventory.counts.consentHeads, 1);
						assert.equal(
							inventory.counts.consentRevisions,
							3,
							"one older consent revision was deleted in the preceding retention test",
						);
						const [sample] = await tx
							.select()
							.from(reviewedCaptureReceipts)
							.where(eq(reviewedCaptureReceipts.id, captureA.operationId));
						await tx.insert(reviewedCaptureReceipts).values(
							Array.from({ length: 999 }, () => ({
								...sample,
								id: randomUUID(),
							})),
						);
						const capped = await readSourceRetentionInventory(
							tx,
							actor,
							box,
							source.id,
						);
						assert(capped.status === 200);
						assert.equal(capped.counts.captures, 1001);
						assert.equal(capped.limited, true);
						assert.equal(capped.complete, false);
						assert.equal(
							(
								await eraseSourcePayloads(tx, actor, box, {
									intentId: source.id,
									operationId: randomUUID(),
									confirmAttributableErasure: true,
								})
							).status,
							409,
						);
						assert.deepEqual(
							await readSourceRetentionInventory(tx, actor, box, source.id),
							capped,
							"capped scope must not change any payload",
						);
					}
					assert.equal(
						(await readSourceRetentionInventory(tx, ownerActor, box, source.id))
							.status,
						404,
					);
					assert.equal(
						(await readSourceRetentionInventory(tx, actor, box, randomUUID()))
							.status,
						404,
					);
					assert.equal(
						(
							await readSourceRetentionInventory(
								tx,
								{ ...actor, organizationId: randomUUID() },
								box,
								source.id,
							)
						).status,
						404,
					);
					assert.equal(
						(
							await readSourceRetentionInventory(
								tx,
								actor,
								randomUUID(),
								source.id,
							)
						).status,
						404,
					);
					if (removeProof)
						await tx
							.delete(sourceConsentHeads)
							.where(eq(sourceConsentHeads.intentId, source.id));
					assert.equal(
						(await blockSourceLearning(tx, actor, box, learningBlock)).replayed,
						true,
					);
					assert.equal(
						(
							await blockSourceLearning(tx, actor, box, {
								...learningBlock,
								operationId: randomUUID(),
							})
						).status,
						409,
					);
					assert.equal(
						(await blockSourceLearning(tx, ownerActor, box, learningBlock))
							.status,
						404,
					);
					assert.equal(
						(await changeSourcePrivacy(tx, actor, box, share)).status,
						404,
						"old assessment receipt cannot return retained text",
					);
					assert.equal(
						(await captureReviewedCandidate(tx, actor, box, captureA)).status,
						404,
					);
					assert.equal(
						(await readSharedSourceFragment(tx, ownerActor, box, source.id))
							.status,
						404,
					);
					assert.equal(
						(await readReviewedCandidate(tx, ownerActor, box, source.id))
							.status,
						404,
					);
					assert.equal(
						(
							await loadSourceConsent(
								tx,
								ownerActor,
								box,
								source.id,
								consentScope,
							)
						).status,
						404,
					);
					assert.equal(
						(await changeSourceConsent(tx, actor, box, consentCommand)).status,
						404,
					);
					throw rollbackMarker;
				}),
				(e) => e === rollbackMarker,
			);
		}

		await assert.rejects(
			db.transaction(async (tx) => {
				await tx
					.update(sourceConsentHeads)
					.set({ senderId: owner })
					.where(eq(sourceConsentHeads.intentId, source.id));
				assert.equal(
					(await blockSourceLearning(tx, actor, box, learningBlock)).status,
					404,
					"conflicting retained sender evidence",
				);
				throw rollbackMarker;
			}),
			(e) => e === rollbackMarker,
		);
		{
			const blocker = await pool.connect();
			let pending: ReturnType<typeof blockSourceLearning> | undefined;
			let removed = false;
			try {
				await blocker.query("begin");
				await blocker.query(
					"select id from app.mailboxes where id=$1 for update",
					[box],
				);
				const {
					rows: [{ pid }],
				} = await blocker.query("select pg_backend_pid() pid");
				pending = blockSourceLearning(db, actor, box, learningBlock);
				let waiting = false;
				const deadline = Date.now() + 1500;
				while (Date.now() < deadline) {
					await blocker.query("select pg_stat_clear_snapshot()");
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
				assert(waiting, "source block actually waits for mailbox lock");
				await blocker.query(
					"delete from app.mailbox_memberships where mailbox_id=$1 and user_id=$2",
					[box, sender],
				);
				await blocker.query("commit");
				removed = true;
				assert.equal((await pending).status, 404);
				assert.equal(
					(
						await db
							.select()
							.from(sourceLearningBlocks)
							.where(
								eq(sourceLearningBlocks.operationId, learningBlock.operationId),
							)
					).length,
					0,
				);
			} finally {
				await blocker.query("rollback");
				await pending;
				blocker.release();
				if (removed)
					await db
						.insert(mailboxMemberships)
						.values({ ...scope, userId: sender, role: "responder" });
			}
		}

		// Concurrent operations serialize under the mailbox lock. Synthetic teardown
		// separates this terminal scenario from later independent fixtures.
		try {
			const raced = await Promise.all([
				blockSourceLearning(db, actor, box, learningBlock),
				blockSourceLearning(db, actor, box, learningBlock),
				captureReviewedCandidate(db, actor, box, captureA),
			]);
			assert.equal(raced[0].status, 200);
			assert.equal(raced[1].status, 200);
			assert([200, 404].includes(raced[2].status));
			assert.equal(
				(await captureReviewedCandidate(db, actor, box, captureA)).status,
				404,
			);
			assert.equal(
				(await readReviewedCandidate(db, ownerActor, box, source.id)).status,
				404,
			);
			const blocker = await pool.connect();
			let pending: ReturnType<typeof readSourceRetentionInventory> | undefined;
			let removed = false;
			try {
				await blocker.query("begin");
				await blocker.query(
					"select id from app.mailboxes where id=$1 for update",
					[box],
				);
				const {
					rows: [{ pid }],
				} = await blocker.query("select pg_backend_pid() pid");
				pending = readSourceRetentionInventory(db, actor, box, source.id);
				let waiting = false;
				const deadline = Date.now() + 1500;
				while (Date.now() < deadline) {
					await blocker.query("select pg_stat_clear_snapshot()");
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
				assert(waiting, "inventory read actually waits for mailbox lock");
				await blocker.query(
					"delete from app.mailbox_memberships where mailbox_id=$1 and user_id=$2",
					[box, sender],
				);
				await blocker.query("commit");
				removed = true;
				assert.equal((await pending).status, 404);
			} finally {
				await blocker.query("rollback");
				await pending;
				blocker.release();
				if (removed)
					await db
						.insert(mailboxMemberships)
						.values({ ...scope, userId: sender, role: "responder" });
			}
		} finally {
			await db
				.delete(sourceLearningBlocks)
				.where(eq(sourceLearningBlocks.operationId, learningBlock.operationId));
		}

		await exerciseExtractionPreview(
			db,
			pool,
			ownerActor,
			actor,
			box,
			source.id,
			candidateA.revisionId,
			candidateA.assessmentId,
		);
		const backfillSource = await prepare();
		// The end of the window is exclusive; allow the database clock to advance
		// beyond the freshly recorded millisecond-resolution acknowledgement.
		await new Promise((resolve) => setTimeout(resolve, 10));
		const boundaryClock = await db.execute<{ at: Date }>(
			sql`select clock_timestamp() at`,
		);
		const backfillEnd = new Date(boundaryClock.rows[0].at);
		const backfillWindow = {
			acceptedFrom: new Date(Date.now() - 3600000).toISOString(),
			acceptedBefore: backfillEnd.toISOString(),
			afterIntentId: null,
			limit: 5,
		};
		assert.deepEqual(parseBackfillPreview(backfillWindow), backfillWindow);
		for (const patch of [
			{ limit: 6 },
			{ limit: 0 },
			{ acceptedBefore: backfillWindow.acceptedFrom },
			{ acceptedFrom: "1900-01-01T00:00:00.000Z" },
			{ afterIntentId: "invalid" },
			{ extra: true },
		])
			assert.equal(parseBackfillPreview({ ...backfillWindow, ...patch }), null);
		const preview = (tx: WebmailDatabase, input = backfillWindow) =>
			previewHistoricalBackfill(tx, actor, box, input);
		assert.equal(
			(await previewHistoricalBackfill(db, ownerActor, box, backfillWindow))
				.status,
			404,
		);
		assert.equal(
			(
				await previewHistoricalBackfill(
					db,
					{ ...actor, organizationId: randomUUID() },
					box,
					backfillWindow,
				)
			).status,
			404,
		);
		await assert.rejects(
			db.transaction(async (tx) => {
				const assessment = await changeSourcePrivacy(
					tx,
					actor,
					box,
					command(backfillSource.id, 0, true),
				);
				assert(assessment.assessment);
				const result = await preview(tx);
				assert(result.status === 200);
				assert.equal(result.entries.length, 2);
				assert.equal(result.complete, false);
				assert.equal(result.historicalSends, 0);
				assert.equal(result.modelCalls, 0);
				const original = result.entries.find((r) => r.intentId === source.id),
					uncaptured = result.entries.find(
						(r) => r.intentId === backfillSource.id,
					);
				assert.equal(original?.status, "already_captured");
				assert.equal(original?.candidateRevisionId, candidateA.revisionId);
				assert.equal(uncaptured?.status, "ready_for_explicit_capture");
				assert.equal(uncaptured?.assessmentId, assessment.assessment.id);
				assert.equal(uncaptured?.expectedVersion, 0);
				assert(!JSON.stringify(result).includes("Fictional"));
				assert(!JSON.stringify(result).includes("hidden@example.test"));
				assert(!JSON.stringify(result).includes("payloadDigest"));
				assert.equal(
					(
						await tx
							.select()
							.from(reviewedLearningEvents)
							.where(eq(reviewedLearningEvents.intentId, backfillSource.id))
					).length,
					0,
				);
				const page1 = await preview(tx, { ...backfillWindow, limit: 1 });
				assert(page1.status === 200 && page1.nextAfterIntentId);
				const page2 = await previewHistoricalBackfill(tx, actor, box, {
					...backfillWindow,
					limit: 1,
					afterIntentId: page1.nextAfterIntentId,
				});
				assert(page2.status === 200);
				assert.deepEqual(
					[...page1.entries, ...page2.entries].map((e) => e.intentId),
					result.entries.map((e) => e.intentId),
				);
				assert.equal(page2.nextAfterIntentId, null);
				const captureInput = {
					window: backfillWindow,
					intentId: backfillSource.id,
					assessmentId: assessment.assessment.id,
					operationId: randomUUID(),
					confirmCapture: true,
				};
				assert.deepEqual(parseBackfillCapture(captureInput), captureInput);
				assert.equal(
					parseBackfillCapture({ ...captureInput, confirmCapture: false }),
					null,
				);
				assert.equal(
					(
						await captureHistoricalBackfillEntry(tx, actor, box, {
							...captureInput,
							assessmentId: randomUUID(),
						})
					).status,
					409,
				);
				assert.equal(
					(
						await captureHistoricalBackfillEntry(tx, actor, box, {
							...captureInput,
							window: { ...backfillWindow, afterIntentId: backfillSource.id },
						})
					).status,
					409,
				);

				// A permanently blocked source remains visible only as a terminal metadata classification.
				const b = await blockSourceLearning(tx, actor, box, {
					intentId: backfillSource.id,
					operationId: randomUUID(),
					confirmPermanentBlock: true,
				});
				assert.equal(b.status, 200);
				const blocked = await preview(tx);
				assert(blocked.status === 200);
				assert.equal(
					blocked.entries.find((e) => e.intentId === backfillSource.id)?.status,
					"blocked",
				);
				assert.equal(
					(await captureHistoricalBackfillEntry(tx, actor, box, captureInput))
						.status,
					409,
					"stale ready preview cannot survive terminal source block",
				);

				throw rollbackMarker;
			}),
			(e) => e === rollbackMarker,
		);
		for (const damage of [
			"partial",
			"legacy",
			"other_sender",
			"history",
			"withdrawn",
			"expired",
		]) {
			await assert.rejects(
				db.transaction(async (tx) => {
					const a = await changeSourcePrivacy(
						tx,
						actor,
						box,
						command(backfillSource.id, 0, true),
					);
					assert(a.assessment);
					if (damage === "partial")
						await tx
							.update(submissionAcknowledgements)
							.set({ state: "partial" })
							.where(
								eq(
									submissionAcknowledgements.attemptId,
									backfillSource.attempt.id,
								),
							);
					if (damage === "legacy")
						await tx
							.delete(manualReviewProofs)
							.where(eq(manualReviewProofs.intentId, backfillSource.id));
					if (damage === "other_sender")
						await tx
							.update(manualReviewProofs)
							.set({ reviewerId: owner })
							.where(eq(manualReviewProofs.intentId, backfillSource.id));
					if (damage === "history")
						await tx
							.delete(reviewedCandidateRevisions)
							.where(eq(reviewedCandidateRevisions.id, candidateA.revisionId));
					if (damage === "withdrawn")
						assert.equal(
							(
								await changeSourcePrivacy(tx, actor, box, {
									action: "withdraw",
									operationId: randomUUID(),
									intentId: backfillSource.id,
									expectedVersion: 1,
									reason: "Synthetic backfill withdrawal",
								})
							).status,
							200,
						);
					if (damage === "expired")
						await tx
							.update(sourcePrivacyAssessments)
							.set({
								createdAt: new Date(Date.now() - 2000),
								expiresAt: new Date(Date.now() - 1000),
							})
							.where(eq(sourcePrivacyAssessments.id, a.assessment.id));
					const result = await preview(tx);
					assert(result.status === 200);
					const entry = result.entries.find(
						(r) => r.intentId === backfillSource.id,
					);
					if (["partial", "legacy", "other_sender"].includes(damage))
						assert.equal(entry, undefined, damage);
					if (["withdrawn", "expired"].includes(damage))
						assert.equal(entry?.status, "current_evidence_unavailable", damage);
					if (damage === "history")
						assert.equal(
							result.entries.find((r) => r.intentId === source.id)?.status,
							"candidate_history_review",
						);
					throw rollbackMarker;
				}),
				(e) => e === rollbackMarker,
			);
		}

		// A real wait on the later accepted source must not return an earlier entry
		// whose current sender-sharing proof has expired while the page was assembled.
		const laterAssessment = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(backfillSource.id, 0, true),
		);
		assert(laterAssessment.assessment);
		const firstInOrder =
			source.id < backfillSource.id ? source : backfillSource;
		const lastInOrder = firstInOrder.id === source.id ? backfillSource : source;
		const firstAssessmentId =
			firstInOrder.id === source.id
				? candidateA.assessmentId
				: laterAssessment.assessment.id;
		const [firstAssessment] = await db
			.select()
			.from(sourcePrivacyAssessments)
			.where(eq(sourcePrivacyAssessments.id, firstAssessmentId));
		const shortExpiry = Date.now() + 2000;
		const pageBlocker = await pool.connect();
		let pendingPage: ReturnType<typeof previewHistoricalBackfill> | undefined;
		try {
			await db
				.update(sourcePrivacyAssessments)
				.set({ expiresAt: new Date(shortExpiry) })
				.where(eq(sourcePrivacyAssessments.id, firstAssessmentId));
			await pageBlocker.query("begin");
			await pageBlocker.query(
				"select id from app.outbox where id=$1 for update",
				[lastInOrder.id],
			);
			const {
				rows: [{ pid }],
			} = await pageBlocker.query("select pg_backend_pid() pid");
			pendingPage = previewHistoricalBackfill(db, actor, box, backfillWindow);
			const deadline = Date.now() + 1300;
			let waiting = false;
			while (Date.now() < deadline) {
				await pageBlocker.query("select pg_stat_clear_snapshot()");
				const {
					rows: [r],
				} = await pageBlocker.query(
					"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike '%outbox%') waiting",
					[pid],
				);
				if (r.waiting) {
					waiting = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert(waiting, "actual later source read waits after earlier proof");
			await new Promise((resolve) =>
				setTimeout(resolve, Math.max(0, shortExpiry - Date.now() + 100)),
			);
			await pageBlocker.query("commit");
			const result = await pendingPage;
			assert(result.status === 200);
			assert.equal(
				result.entries.find((e) => e.intentId === firstInOrder.id)?.status,
				"current_evidence_unavailable",
			);
			assert(
				["ready_for_explicit_capture", "already_captured"].includes(
					result.entries.find((e) => e.intentId === lastInOrder.id)?.status ??
						"",
				),
			);
			await db
				.update(sourcePrivacyAssessments)
				.set({ expiresAt: firstAssessment.expiresAt })
				.where(eq(sourcePrivacyAssessments.id, firstAssessmentId));
			const input = {
				window: backfillWindow,
				intentId: backfillSource.id,
				assessmentId: laterAssessment.assessment.id,
				operationId: randomUUID(),
				confirmCapture: true,
			};

			// Simulate a delayed final wrapper clock after the nested capture has
			// completed. The database clock (not a mocked clock) expires the source.
			const wrapperExpiry = Date.now() + 2000;
			await db
				.update(sourcePrivacyAssessments)
				.set({ expiresAt: new Date(wrapperExpiry) })
				.where(eq(sourcePrivacyAssessments.id, laterAssessment.assessment.id));
			let wrapperClocks = 0,
				delayed = false;
			const delayedDb = drizzle(pool, {
				schema: fullSchema,
				logger: {
					logQuery(query) {
						if (
							query === "select clock_timestamp() at" &&
							++wrapperClocks === 3
						) {
							delayed = true;
							Atomics.wait(
								new Int32Array(new SharedArrayBuffer(4)),
								0,
								0,
								Math.max(0, wrapperExpiry - Date.now() + 100),
							);
						}
					},
				},
			});
			try {
				assert.equal(
					(await captureHistoricalBackfillEntry(delayedDb, actor, box, input))
						.status,
					409,
				);
				assert(
					delayed,
					"capture reached the wrapper final clock after nested writes",
				);
				assert.equal(
					(
						await db
							.select()
							.from(reviewedLearningEvents)
							.where(eq(reviewedLearningEvents.intentId, backfillSource.id))
					).length,
					0,
				);
				assert.equal(
					(
						await db
							.select()
							.from(reviewedCaptureReceipts)
							.where(eq(reviewedCaptureReceipts.id, input.operationId))
					).length,
					0,
				);
				assert.equal(
					(
						await db
							.select()
							.from(learningObservations)
							.where(eq(learningObservations.sourceId, backfillSource.id))
					).length,
					0,
				);
			} finally {
				await db
					.update(sourcePrivacyAssessments)
					.set({ expiresAt: laterAssessment.assessment.expiresAt })
					.where(
						eq(sourcePrivacyAssessments.id, laterAssessment.assessment.id),
					);
			}
			const captures = await Promise.all([
				captureHistoricalBackfillEntry(db, actor, box, input),
				captureHistoricalBackfillEntry(db, actor, box, input),
			]);
			assert(captures.every((c) => c.status === 200));
			assert.equal(
				captures.filter((c) => c.status === 200 && !c.replayed).length,
				1,
			);
			assert.equal(
				(
					await captureHistoricalBackfillEntry(db, actor, box, {
						...input,
						operationId: randomUUID(),
					})
				).status,
				409,
			);
			const [recorded] = await db
				.select()
				.from(reviewedLearningEvents)
				.where(eq(reviewedLearningEvents.intentId, backfillSource.id));
			assert(recorded);
			const revisions = await db
				.select()
				.from(reviewedCandidateRevisions)
				.where(eq(reviewedCandidateRevisions.eventId, recorded.id));
			assert.equal(revisions.length, 1);
			const after = await preview(db);
			assert(after.status === 200);
			assert.equal(
				after.entries.find((e) => e.intentId === backfillSource.id)?.status,
				"already_captured",
			);
			assert.equal(
				(await db.select().from(outbox).where(eq(outbox.id, backfillSource.id)))
					.length,
				1,
			);
		} finally {
			await pageBlocker.query("rollback");
			await pendingPage;
			pageBlocker.release();
			await db
				.update(sourcePrivacyAssessments)
				.set({ expiresAt: firstAssessment.expiresAt })
				.where(eq(sourcePrivacyAssessments.id, firstAssessmentId));
			// Explicit teardown of synthetic backfill capture before independent scenarios.
			await db
				.delete(reviewedLearningEvents)
				.where(eq(reviewedLearningEvents.intentId, backfillSource.id));
			await db
				.delete(learningObservations)
				.where(eq(learningObservations.sourceId, backfillSource.id));
			await db
				.delete(sourcePrivacyAssessments)
				.where(eq(sourcePrivacyAssessments.id, laterAssessment.assessment.id));
		}

		const proposalId = randomUUID();
		const proposedContent = (fragment: string) => ({
			subject: "synthetic_admission",
			venueId: "synthetic_venue",
			audience: "general_public",
			unit: "person",
			category: "price",
			value: { kind: "money_exact", minor: 2000, currency: "USD" },
			condition: { kind: "default" },
			temporal: {
				kind: "absolute",
				validFrom: "2026-01-01T00:00:00.000Z",
				validUntil: "2027-12-31T00:00:00.000Z",
				timezone: "America/New_York",
				cutoffMinute: 240,
			},
			statementKind: "general_policy",
			attribution: "sender_statement",
			tax: "unknown",
			minimumQuantity: null,
			confidence: 0.9,
			reason: "Synthetic extraction, never adopted policy",
			quote: {
				start: 0,
				end: Array.from(fragment).length,
				digest: hash(fragment),
			},
		});
		const proposalCommand = {
			operationId: randomUUID(),
			proposalId,
			expectedVersion: 0,
			reason: "Owner extracted a proposal for separate factual review",
			action: "propose",
			intentId: source.id,
			candidateRevisionId: candidateA.revisionId,
			content: proposedContent(selected),
		};
		assert.equal(
			(await changeFactProposal(db, actor, box, proposalCommand)).status,
			404,
			"sender membership is not owner authority",
		);
		const proposals = await Promise.all([
			changeFactProposal(db, ownerActor, box, proposalCommand),
			changeFactProposal(db, ownerActor, box, proposalCommand),
		]);
		assert(proposals.every((r) => r.status === 200));
		assert.equal(proposals.filter((r) => !r.replayed).length, 1);
		const proposalA = await readFactProposal(db, ownerActor, box, proposalId);
		assert.equal(proposalA.status, 200);
		assert.equal(proposalA.state, "pending_review");
		assert.equal(proposalA.sourceAuthorship, "unknown");
		assert(proposalA.reviewReasons?.includes("authority_not_established"));
		assert(proposalA.reviewReasons?.includes("scope_not_verified"));
		assert.equal(proposalA.quoteText, selected);
		assert(!JSON.stringify(proposalA).includes("Private"));
		assert(!JSON.stringify(proposalA).includes("hidden@example.test"));
		assert.equal(
			(
				await changeFactProposal(db, ownerActor, box, {
					...proposalCommand,
					operationId: randomUUID(),
					expectedVersion: 1,
					content: {
						...proposalCommand.content,
						quote: {
							...proposalCommand.content.quote,
							digest: hash("fabricated quote"),
						},
					},
				})
			).status,
			409,
		);
		assert(candidateA.revisionId);
		await exerciseDefaultApproval(
			db,
			pool,
			ownerActor,
			actor,
			box,
			source.id,
			consentScope,
			candidateA.revisionId,
			proposedContent(selected),
		);
		const fragmentB = Array.from(selected).slice(2).join("");
		const selectB = {
			...command(source.id, version, true),
			selection: { start: start + 2, end, digest: hash(fragmentB) },
		};
		const assessedB = await changeSourcePrivacy(db, actor, box, selectB);
		assert.equal(assessedB.status, 200);
		assert(assessedB.assessment);
		version = assessedB.assessment.version;
		assert.equal(
			(await readReviewedCandidate(db, ownerActor, box, source.id)).status,
			404,
			"new sharing cannot authorize old fragment",
		);
		assert.equal(
			(await loadSourceConsent(db, ownerActor, box, source.id, consentScope))
				.status,
			404,
			"new assessment does not inherit prior consent",
		);
		const captureB = {
			operationId: randomUUID(),
			intentId: source.id,
			assessmentId: assessedB.assessment.id,
			expectedVersion: 2,
		};
		const recaptured = await captureReviewedCandidate(db, actor, box, captureB);
		assert.equal(recaptured.status, 200);
		assert.equal(recaptured.eventId, candidateA.eventId);
		const candidateB = await readReviewedCandidate(
			db,
			ownerActor,
			box,
			source.id,
		);
		assert.equal(candidateB.fragment, fragmentB);
		assert.equal(candidateB.version, 3);
		assert.equal(
			(await readFactProposal(db, ownerActor, box, proposalId)).status,
			404,
			"candidate replacement hides old proposal",
		);
		const proposalBCommand = {
			...proposalCommand,
			operationId: randomUUID(),
			expectedVersion: 1,
			candidateRevisionId: candidateB.revisionId,
			content: proposedContent(fragmentB),
		};
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, proposalBCommand)).status,
			200,
		);
		assert.equal(
			await readFactProposal(db, ownerActor, box, proposalId).then((r) =>
				r.status === 200 ? r.quoteText : undefined,
			),
			fragmentB,
		);
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, proposalCommand)).status,
			200,
		);
		assert.equal(
			await readFactProposal(db, ownerActor, box, proposalId).then((r) =>
				r.status === 200 ? r.version : undefined,
			),
			2,
			"old receipt cannot restore an older proposal",
		);

		const concurrentUpdates = await Promise.all(
			[1, 2].map((n) =>
				changeFactProposal(db, ownerActor, box, {
					...proposalBCommand,
					operationId: randomUUID(),
					expectedVersion: 2,
					reason: `Synthetic concurrent extraction ${n}`,
				}),
			),
		);
		assert.deepEqual(concurrentUpdates.map((r) => r.status).sort(), [200, 409]);
		assert.equal(
			await readFactProposal(db, ownerActor, box, proposalId).then((r) =>
				r.status === 200 ? r.version : undefined,
			),
			3,
		);
		await db
			.delete(reviewedCandidateRevisions)
			.where(eq(reviewedCandidateRevisions.id, candidateA.revisionId ?? ""));
		assert.equal(
			await readFactProposal(db, ownerActor, box, proposalId).then((r) =>
				r.status === 200 ? r.version : undefined,
			),
			3,
			"deleting older candidate A preserves current B proposal",
		);
		assert.equal(
			(
				await db
					.select()
					.from(factProposalRevisions)
					.where(eq(factProposalRevisions.id, proposalCommand.operationId))
			).length,
			0,
			"old candidate retention removes only its linked proposal revision",
		);
		assert.equal(
			(await captureReviewedCandidate(db, actor, box, captureB)).status,
			200,
		);
		assert.equal(
			(await captureReviewedCandidate(db, actor, box, captureA)).status,
			409,
		);
		assert.equal(
			(await readReviewedCandidate(db, ownerActor, box, source.id)).fragment,
			fragmentB,
		);
		assert.equal(
			(
				await captureReviewedCandidate(db, actor, box, {
					...captureB,
					operationId: randomUUID(),
					expectedVersion: 3,
				})
			).status,
			409,
			"same assessment cannot duplicate capture under a new receipt",
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedLearningEvents)
					.where(eq(reviewedLearningEvents.mailboxId, box))
			).length,
			1,
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedCandidateRevisions)
					.where(eq(reviewedCandidateRevisions.mailboxId, box))
			).length,
			2,
		);

		// Capture waits behind a real withdrawal and must observe the new latest assessment.
		let waitingCapture: ReturnType<typeof captureReviewedCandidate> | undefined;
		await db.transaction(async (tx) => {
			await tx.execute(
				sql`select id from app.mailboxes where id=${box} for update`,
			);
			const pid = (
				await tx.execute<{ pid: number }>(sql`select pg_backend_pid() pid`)
			).rows[0].pid;
			waitingCapture = captureReviewedCandidate(db, actor, box, {
				...captureB,
				operationId: randomUUID(),
				expectedVersion: 3,
			});
			let waiting = false;
			for (let i = 0; i < 200; i++) {
				const r = await tx.execute<{ waiting: boolean }>(
					sql`select exists(select 1 from pg_stat_activity where ${pid}=any(pg_blocking_pids(pid))) waiting`,
				);
				if (r.rows[0].waiting) {
					waiting = true;
					break;
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			assert(waiting);
			const withdrawnDuringWait = await changeSourcePrivacy(tx, actor, box, {
				operationId: randomUUID(),
				intentId: source.id,
				expectedVersion: version,
				action: "withdraw",
				reason: "Synthetic withdrawal while capture waits",
			});
			assert.equal(withdrawnDuringWait.status, 200);
			assert(withdrawnDuringWait.assessment);
			version = withdrawnDuringWait.assessment.version;
		});
		assert(waitingCapture);
		assert.equal((await waitingCapture).status, 409);
		assert.equal(
			(await readReviewedCandidate(db, ownerActor, box, source.id)).status,
			404,
		);
		const restoreSharing = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(source.id, version, true),
		);
		assert(restoreSharing.assessment);
		version = restoreSharing.assessment.version;
		assert.equal(
			(
				await captureReviewedCandidate(db, actor, box, {
					operationId: randomUUID(),
					intentId: source.id,
					assessmentId: restoreSharing.assessment.id,
					expectedVersion: 3,
				})
			).status,
			200,
		);
		// A storage wait crossing expiry rolls back the event, observation and revision together.
		const proposalCandidate = await readReviewedCandidate(
			db,
			ownerActor,
			box,
			source.id,
		);
		assert(proposalCandidate.revisionId);
		const proposalExpiry = new Date(Date.now() + 1200);
		const savedExpiry = restoreSharing.assessment.expiresAt;
		await db
			.update(sourcePrivacyAssessments)
			.set({ expiresAt: proposalExpiry })
			.where(eq(sourcePrivacyAssessments.id, restoreSharing.assessment.id));
		const expiredProposalCommand = {
			...proposalCommand,
			operationId: randomUUID(),
			proposalId: randomUUID(),
			candidateRevisionId: proposalCandidate.revisionId,
		};
		const beforeProposalWait = (
			await db
				.select({ id: factProposalRevisions.id })
				.from(factProposalRevisions)
				.where(eq(factProposalRevisions.mailboxId, box))
		).length;
		const proposalBlocker = await pool.connect();
		let pendingProposal: ReturnType<typeof changeFactProposal> | undefined;
		try {
			await proposalBlocker.query("begin");
			await proposalBlocker.query(
				"insert into app.fact_proposal_revisions(id,organization_id,mailbox_id,proposal_id,version,intent_id,candidate_revision_id,actor_id,request_hash,reason,state,content,content_digest,quote_text) values($1,$2,$3,$4,1,$5,$6,$7,$8,'Synthetic held receipt','pending_review',$9::jsonb,$10,$11)",
				[
					expiredProposalCommand.operationId,
					org,
					box,
					expiredProposalCommand.proposalId,
					source.id,
					proposalCandidate.revisionId,
					owner,
					hash("held"),
					JSON.stringify(proposedContent(selected)),
					hash("held-content"),
					selected,
				],
			);
			const {
				rows: [{ pid }],
			} = await proposalBlocker.query("select pg_backend_pid() pid");
			pendingProposal = changeFactProposal(
				db,
				ownerActor,
				box,
				expiredProposalCommand,
			);
			let waiting = false;
			const deadline = Date.now() + 900;
			while (Date.now() < deadline) {
				const {
					rows: [r],
				} = await proposalBlocker.query(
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
				"proposal reaches real INSERT wait before candidate expiry",
			);
			await new Promise((resolve) =>
				setTimeout(
					resolve,
					Math.max(0, proposalExpiry.getTime() - Date.now() + 30),
				),
			);
			await proposalBlocker.query("rollback");
			assert.equal((await pendingProposal).status, 409);
		} finally {
			await proposalBlocker.query("rollback");
			await pendingProposal;
			proposalBlocker.release();
		}
		assert.equal(
			(
				await db
					.select({ id: factProposalRevisions.id })
					.from(factProposalRevisions)
					.where(eq(factProposalRevisions.mailboxId, box))
			).length,
			beforeProposalWait,
		);
		assert.equal(
			(
				await db
					.select()
					.from(factProposalRevisions)
					.where(
						eq(factProposalRevisions.id, expiredProposalCommand.operationId),
					)
			).length,
			0,
		);
		await db
			.update(sourcePrivacyAssessments)
			.set({ expiresAt: savedExpiry })
			.where(eq(sourcePrivacyAssessments.id, restoreSharing.assessment.id));
		const expiringSource = await prepare();
		const expiry = new Date(Date.now() + 1200);
		const expiringAssessment = await changeSourcePrivacy(db, actor, box, {
			...command(expiringSource.id, 0, true),
			expiresAt: expiry.toISOString(),
		});
		assert(expiringAssessment.assessment);
		const expiryCommand = {
			operationId: randomUUID(),
			intentId: expiringSource.id,
			assessmentId: expiringAssessment.assessment.id,
			expectedVersion: 0,
		};
		const beforeExpiryRevisions = await db
			.select({ id: reviewedCandidateRevisions.id })
			.from(reviewedCandidateRevisions)
			.where(eq(reviewedCandidateRevisions.mailboxId, box));
		const blocker = await pool.connect();
		let expiringCapture:
			| ReturnType<typeof captureReviewedCandidate>
			| undefined;
		try {
			await blocker.query("begin");
			await blocker.query(
				"insert into app.reviewed_capture_receipts(id,organization_id,mailbox_id,actor_id,request_hash,revision_id) values($1,$2,$3,$4,$5,$6)",
				[
					expiryCommand.operationId,
					org,
					box,
					sender,
					hash("held synthetic receipt"),
					candidateB.revisionId,
				],
			);
			const {
				rows: [{ pid }],
			} = await blocker.query("select pg_backend_pid() pid");
			expiringCapture = captureReviewedCandidate(db, actor, box, expiryCommand);
			let waiting = false;
			const deadline = Date.now() + 900;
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
				"capture reached the actual receipt INSERT wait before expiry",
			);
			await new Promise((resolve) =>
				setTimeout(resolve, Math.max(0, expiry.getTime() - Date.now() + 30)),
			);
			await blocker.query("rollback");
			assert.equal((await expiringCapture).status, 409);
		} finally {
			await blocker.query("rollback");
			await expiringCapture;
			blocker.release();
		}
		assert.equal(
			(
				await db
					.select()
					.from(reviewedLearningEvents)
					.where(eq(reviewedLearningEvents.intentId, expiringSource.id))
			).length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(learningObservations)
					.where(eq(learningObservations.sourceId, expiringSource.id))
			).length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedCaptureReceipts)
					.where(eq(reviewedCaptureReceipts.id, expiryCommand.operationId))
			).length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedCandidateRevisions)
					.where(eq(reviewedCandidateRevisions.mailboxId, box))
			).length,
			beforeExpiryRevisions.length,
		);
		const unrelatedBefore = await db
			.select()
			.from(sourcePrivacyAssessments)
			.where(eq(sourcePrivacyAssessments.intentId, source.id));
		const isolatedBlock = {
			intentId: expiringSource.id,
			operationId: randomUUID(),
			confirmPermanentBlock: true,
		};
		assert.equal(
			(await blockSourceLearning(db, actor, box, isolatedBlock)).status,
			200,
		);
		await assert.rejects(
			db.transaction(async (tx) => {
				await tx
					.update(sourceLearningBlocks)
					.set({ erasureOperationId: randomUUID() })
					.where(
						eq(sourceLearningBlocks.operationId, isolatedBlock.operationId),
					);
			}),
			(e: unknown) =>
				(e as { cause?: { code?: string } }).cause?.code === "23514",
			"partial erasure receipt is invalid",
		);
		const eraseCommand = {
			intentId: expiringSource.id,
			operationId: randomUUID(),
			confirmAttributableErasure: true,
		};
		for (const replay of [false, true]) {
			const guard = await pool.connect();
			let pending: ReturnType<typeof eraseSourcePayloads> | undefined;
			let removed = false;
			try {
				await guard.query("begin");
				await guard.query(
					"select id from app.mailboxes where id=$1 for update",
					[box],
				);
				const {
					rows: [{ pid }],
				} = await guard.query("select pg_backend_pid() pid");
				pending = eraseSourcePayloads(db, actor, box, eraseCommand);
				let waiting = false;
				const deadline = Date.now() + 1500;
				while (Date.now() < deadline) {
					await guard.query("select pg_stat_clear_snapshot()");
					const {
						rows: [r],
					} = await guard.query(
						"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid))) waiting",
						[pid],
					);
					if (r.waiting) {
						waiting = true;
						break;
					}
					await new Promise((resolve) => setTimeout(resolve, 10));
				}
				assert(waiting, "erasure or replay actually waits on mailbox lock");
				await guard.query(
					"delete from app.mailbox_memberships where mailbox_id=$1 and user_id=$2",
					[box, sender],
				);
				await guard.query("commit");
				removed = true;
				assert.equal((await pending).status, 404);
			} finally {
				await guard.query("rollback");
				await pending;
				guard.release();
				if (removed)
					await db
						.insert(mailboxMemberships)
						.values({ ...scope, userId: sender, role: "responder" });
			}
			if (!replay) {
				const [unpurged] = await db
					.select()
					.from(sourcePrivacyAssessments)
					.where(eq(sourcePrivacyAssessments.id, expiryCommand.assessmentId));
				assert.equal(unpurged.erasedAt, null);
				assert(unpurged.selectedText);
				const result = await eraseSourcePayloads(db, actor, box, eraseCommand);
				assert(result.status === 200 && result.erasedRows === 1);
			}
		}
		assert.deepEqual(
			await db
				.select()
				.from(sourcePrivacyAssessments)
				.where(eq(sourcePrivacyAssessments.intentId, source.id)),
			unrelatedBefore,
			"erasing second source preserves another source in same mailbox",
		);

		assert.equal(
			(await readSharedSourceFragment(db, actor, box, source.id)).status,
			404,
			"sharing audience is owner plus mailbox read",
		);
		await db
			.delete(mailboxMemberships)
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, owner),
				),
			);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
		);
		await db
			.insert(mailboxMemberships)
			.values({ ...scope, userId: owner, role: "viewer" });
		assert.equal(
			(
				await changeSourcePrivacy(db, actor, box, {
					...command(source.id, version, true),
					selection: { start, end, digest: hash("different") },
				})
			).status,
			409,
		);
		await db
			.update(outbox)
			.set({ body: "Changed after confirmation" })
			.where(eq(outbox.id, source.id));
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(source.id, version, true),
				)
			).status,
			409,
		);
		await db.update(outbox).set({ body }).where(eq(outbox.id, source.id));
		// Reject oversized stored source before copying it into JavaScript.
		await db
			.update(outbox)
			.set({ body: "x".repeat(400001) })
			.where(eq(outbox.id, source.id));
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(source.id, version, true),
				)
			).status,
			409,
		);
		await db.update(outbox).set({ body }).where(eq(outbox.id, source.id));
		// An initial access check cannot survive revocation during the mailbox wait.
		const revokeWhileWaiting = async (
			userId: string,
			run: () => Promise<{ status: number }>,
			roleOnly = false,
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
				const deadline = Date.now() + 2000;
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
				assert(waiting, "request actually waits on the held mailbox lock");
				if (roleOnly)
					await blocker.query(
						"update app.organization_memberships set role='member' where organization_id=$1 and user_id=$2",
						[org, userId],
					);
				else {
					await blocker.query(
						"delete from app.mailbox_memberships where mailbox_id=$1 and user_id=$2",
						[box, userId],
					);
				}
				await blocker.query("commit");
				assert.equal((await pending).status, 404);
			} finally {
				await blocker.query("rollback");
				await pending;
				blocker.release();
			}
			if (roleOnly)
				await db
					.update(organizationMemberships)
					.set({ role: "owner" })
					.where(
						and(
							eq(organizationMemberships.organizationId, org),
							eq(organizationMemberships.userId, userId),
						),
					);
			else
				await db.insert(mailboxMemberships).values({
					...scope,
					userId,
					role: userId === owner ? "viewer" : "responder",
				});
		};
		await revokeWhileWaiting(owner, () =>
			readSharedSourceFragment(db, ownerActor, box, source.id),
		);
		await revokeWhileWaiting(sender, () =>
			changeSourcePrivacy(db, actor, box, first),
		);
		await revokeWhileWaiting(sender, () =>
			previewHistoricalBackfill(db, actor, box, backfillWindow),
		);
		await revokeWhileWaiting(
			owner,
			() => readSharedSourceFragment(db, ownerActor, box, source.id),
			true,
		);
		await revokeWhileWaiting(sender, () =>
			captureReviewedCandidate(db, actor, box, captureB),
		);
		await revokeWhileWaiting(
			owner,
			() => changeFactProposal(db, ownerActor, box, proposalBCommand),
			true,
		);
		await revokeWhileWaiting(owner, () =>
			changeFactProposal(db, ownerActor, box, proposalBCommand),
		);
		const partial = await prepare();
		await db
			.update(submissionAcknowledgements)
			.set({
				state: "partial",
				accepted: [fp.envelope[0]],
				rejected: fp.envelope.slice(1),
			})
			.where(eq(submissionAcknowledgements.attemptId, partial.attempt.id));
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, command(partial.id, 0, true)))
				.status,
			409,
		);
		await setCategory("legal");
		assert.equal(
			(await readReviewedCandidate(db, ownerActor, box, source.id)).status,
			404,
		);
		assert.equal(
			(
				await captureReviewedCandidate(db, actor, box, {
					...captureB,
					operationId: randomUUID(),
					expectedVersion: 3,
				})
			).status,
			409,
		);

		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
		);
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(source.id, version, true),
				)
			).status,
			409,
		);
		await setCategory();
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
			"new category identity requires a new assessment",
		);
		const reassessed = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(source.id, version, true),
		);
		assert.equal(reassessed.status, 200);
		assert(reassessed.assessment);
		version = reassessed.assessment.version;
		await setPolicy();
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
			"policy replacement invalidates old binding",
		);
		const rebound = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(source.id, version, true),
		);
		assert.equal(rebound.status, 200);
		assert(rebound.assessment);
		version = rebound.assessment.version;
		await db
			.update(sourcePrivacyAssessments)
			.set({
				createdAt: new Date(Date.now() - 7200000),
				expiresAt: new Date(Date.now() - 3600000),
			})
			.where(eq(sourcePrivacyAssessments.id, rebound.assessment.id));
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
		);
		const renewed = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(source.id, version, true),
		);
		assert.equal(renewed.status, 200);
		assert(renewed.assessment);
		version = renewed.assessment.version;
		await setPolicy({ ...config, learnerIds: [] });
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, sender),
				),
			);
		await db
			.update(learningPolicyRevisions)
			.set({
				configuration: {
					...config,
					learnerIds: [],
					expiresAt: new Date(Date.now() - 1000).toISOString(),
				},
			})
			.where(eq(learningPolicyRevisions.id, policyId));
		await db.delete(outbox).where(eq(outbox.id, source.id));
		assert.equal(
			(
				await db
					.select()
					.from(reviewedLearningEvents)
					.where(eq(reviewedLearningEvents.intentId, source.id))
			).length,
			1,
			"outbox cleanup preserves accepted evidence",
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedCandidateRevisions)
					.where(
						eq(reviewedCandidateRevisions.eventId, candidateA.eventId ?? ""),
					)
			).length,
			3,
			"outbox cleanup preserves explicit candidate history",
		);

		assert.equal(
			(
				await changeSourceConsent(db, actor, box, {
					...consentWithdraw,
					operationId: randomUUID(),
					expectedVersion: 4,
				})
			).status,
			200,
			"withdraw after outbox cleanup and learning expiry",
		);
		const withdraw = {
			operationId: randomUUID(),
			intentId: source.id,
			expectedVersion: version,
			reason: "Withdraw selected sharing",
			action: "withdraw",
		};
		const withdrawn = await changeSourcePrivacy(db, actor, box, withdraw);
		assert.equal(withdrawn.status, 200);
		assert(withdrawn.assessment);
		version = withdrawn.assessment.version;
		assert.equal(withdrawn.assessment.selectedText, null);
		assert.equal(
			(await readFactProposal(db, ownerActor, box, proposalId)).status,
			404,
		);
		const withdrawProposal = {
			operationId: randomUUID(),
			proposalId,
			expectedVersion: 3,
			action: "withdraw",
			reason: "Withdraw after source and sharing authorization loss",
		};
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, withdrawProposal)).status,
			200,
		);
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, proposalBCommand)).status,
			200,
		);
		assert.equal(
			(await readFactProposal(db, ownerActor, box, proposalId)).status,
			404,
		);
		const [withdrawnProposal] = await db
			.select()
			.from(factProposalRevisions)
			.where(eq(factProposalRevisions.id, withdrawProposal.operationId));
		assert.equal(withdrawnProposal.content, null);
		assert.equal(withdrawnProposal.quoteText, null);

		assert.equal(
			(await readReviewedCandidate(db, ownerActor, box, source.id)).status,
			404,
		);
		assert.equal(
			(await captureReviewedCandidate(db, actor, box, captureB)).status,
			403,
		);

		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
		);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, first)).status,
			403,
			"positive receipt needs current learning permission",
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, sender),
				),
			);
		await setPolicy();
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, first)).status,
			200,
		);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
			"old positive receipt cannot revive sharing",
		);
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(source.id, version, true),
				)
			).status,
			409,
			"retained proof cannot reconstruct deleted source",
		);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, withdraw)).status,
			200,
		);
		// Seed only synthetic historical rows to exercise both reserved withdrawal limits.
		const capped = await prepare();
		const initial = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(capped.id, 0, true),
		);
		assert(initial.assessment);
		const capTemplate = initial.assessment;
		await db.insert(sourcePrivacyAssessments).values(
			Array.from({ length: 99 }, (_, i) => ({
				...capTemplate,
				id: randomUUID(),
				version: i + 2,
				requestHash: hash(`cap-${i}`),
			})),
		);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, command(capped.id, 100, true)))
				.status,
			409,
		);
		const terminalCommand = {
			operationId: randomUUID(),
			intentId: capped.id,
			expectedVersion: 100,
			action: "withdraw",
			reason: "Capacity withdrawal",
		};
		const terminal = await changeSourcePrivacy(db, actor, box, terminalCommand);
		assert.equal(terminal.status, 200);
		assert.equal(terminal.assessment?.terminal, true);
		assert.equal(terminal.assessment?.selectedText, null);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, terminalCommand)).status,
			200,
		);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, command(capped.id, 101, true)))
				.status,
			409,
		);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, capped.id)).status,
			404,
		);
		const globalTarget = await prepare();
		const globalInitial = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(globalTarget.id, 0, true),
		);
		assert(globalInitial.assessment);
		const countRows = await db.execute<{ n: number }>(
			sql`select count(*)::integer n from ${sourcePrivacyAssessments} where mailbox_id=${box}`,
		);
		let remaining = 1000 - countRows.rows[0].n;
		while (remaining > 0) {
			const filler = await prepare();
			const template = {
				...globalInitial.assessment,
				intentId: filler.id,
				attemptId: filler.attempt.id,
			};
			const n = Math.min(100, remaining);
			await db.insert(sourcePrivacyAssessments).values(
				Array.from({ length: n }, (_, i) => ({
					...template,
					id: randomUUID(),
					version: i + 1,
					requestHash: hash(`global-${filler.id}-${i}`),
				})),
			);
			remaining -= n;
		}
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(globalTarget.id, 1, true),
				)
			).status,
			409,
		);
		const globalWithdraw = {
			operationId: randomUUID(),
			intentId: globalTarget.id,
			expectedVersion: 1,
			action: "withdraw",
			reason: "Mailbox capacity withdrawal",
		};
		const globalTerminal = await changeSourcePrivacy(
			db,
			actor,
			box,
			globalWithdraw,
		);
		assert.equal(globalTerminal.status, 200);
		assert.equal(globalTerminal.assessment?.terminal, true);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, globalTarget.id))
				.status,
			404,
		);
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(globalTarget.id, 2, true),
				)
			).status,
			409,
		);
		// Defensive storage-limit fixtures seed history directly, independently of the privacy service's own limits.
		const counts = async () => {
			const r = await db.execute<{
				events: number;
				revisions: number;
				receipts: number;
				observations: number;
			}>(sql`select
            (select count(*)::int from ${reviewedLearningEvents} where mailbox_id=${box}) events,
            (select count(*)::int from ${reviewedCandidateRevisions} where mailbox_id=${box}) revisions,
            (select count(*)::int from ${reviewedCaptureReceipts} where mailbox_id=${box}) receipts,
            (select count(*)::int from ${learningObservations} where mailbox_id=${box}) observations`);
			return r.rows[0];
		};
		const historyTemplate = globalInitial.assessment;
		const seedHistory = async (n: number) => {
			const seeded = await prepare();
			const assessment = {
				...historyTemplate,
				id: randomUUID(),
				intentId: seeded.id,
				attemptId: seeded.attempt.id,
				version: 1,
				createdAt: new Date(),
			};
			await db.insert(sourcePrivacyAssessments).values(assessment);
			const capture = {
				operationId: randomUUID(),
				intentId: seeded.id,
				assessmentId: assessment.id,
				expectedVersion: 0,
			};
			const result = await captureReviewedCandidate(db, actor, box, capture);
			assert.equal(result.status, 200);
			assert(result.eventId);
			const [revision] = await db
				.select()
				.from(reviewedCandidateRevisions)
				.where(eq(reviewedCandidateRevisions.eventId, result.eventId));
			assert(revision);
			const moreAssessments = Array.from({ length: n - 1 }, (_, i) => ({
				...assessment,
				id: randomUUID(),
				version: i + 2,
				requestHash: hash(`candidate-history-${seeded.id}-${i}`),
			}));
			if (moreAssessments.length) {
				await db.insert(sourcePrivacyAssessments).values(moreAssessments);
				await db.insert(reviewedCandidateRevisions).values(
					moreAssessments.map((a) => ({
						...revision,
						id: randomUUID(),
						version: a.version,
						assessmentId: a.id,
					})),
				);
			}
			return {
				seeded,
				assessment,
				last: moreAssessments.at(-1) ?? assessment,
				revision,
				eventId: result.eventId,
			};
		};
		const capHistory = await seedHistory(100);
		const beyond = {
			...capHistory.last,
			id: randomUUID(),
			version: 101,
			requestHash: hash("defensive over-cap assessment"),
		};
		await db.insert(sourcePrivacyAssessments).values(beyond);
		const beforeCap = await counts();
		assert.equal(
			(
				await captureReviewedCandidate(db, actor, box, {
					operationId: randomUUID(),
					intentId: capHistory.seeded.id,
					assessmentId: beyond.id,
					expectedVersion: 100,
				})
			).status,
			409,
		);
		assert.deepEqual(
			await counts(),
			beforeCap,
			"per-event cap leaves every capture table unchanged",
		);
		assert.equal(
			(
				await changeSourcePrivacy(db, actor, box, {
					operationId: randomUUID(),
					intentId: capHistory.seeded.id,
					expectedVersion: 101,
					action: "withdraw",
					reason: "Capture-cap privacy withdrawal",
				})
			).status,
			200,
		);
		assert.equal(
			(await readReviewedCandidate(db, ownerActor, box, capHistory.seeded.id))
				.status,
			404,
		);
		let retentionTarget = capHistory;
		while ((await counts()).revisions < 1000) {
			retentionTarget = await seedHistory(
				Math.min(100, 1000 - (await counts()).revisions),
			);
		}
		const blockedSource = await prepare();
		const blockedAssessment = {
			...retentionTarget.assessment,
			id: randomUUID(),
			intentId: blockedSource.id,
			attemptId: blockedSource.attempt.id,
			createdAt: new Date(),
		};
		await db.insert(sourcePrivacyAssessments).values(blockedAssessment);
		const beforeGlobalCap = await counts();
		assert.equal(
			(
				await captureReviewedCandidate(db, actor, box, {
					operationId: randomUUID(),
					intentId: blockedSource.id,
					assessmentId: blockedAssessment.id,
					expectedVersion: 0,
				})
			).status,
			409,
		);
		assert.deepEqual(
			await counts(),
			beforeGlobalCap,
			"mailbox cap leaves every capture table unchanged",
		);
		const proposalLimitCandidate = await readReviewedCandidate(
			db,
			ownerActor,
			box,
			retentionTarget.seeded.id,
		);
		assert(proposalLimitCandidate.revisionId);
		const proposalLimitCommand = {
			...proposalCommand,
			operationId: randomUUID(),
			proposalId: randomUUID(),
			intentId: retentionTarget.seeded.id,
			candidateRevisionId: proposalLimitCandidate.revisionId,
		};
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, proposalLimitCommand))
				.status,
			200,
		);
		const [proposalTemplate] = await db
			.select()
			.from(factProposalRevisions)
			.where(eq(factProposalRevisions.id, proposalLimitCommand.operationId));
		assert(proposalTemplate);
		await db.insert(factProposalRevisions).values(
			Array.from({ length: 99 }, (_, i) => ({
				...proposalTemplate,
				id: randomUUID(),
				version: i + 2,
				requestHash: hash(`proposal-cap-${i}`),
			})),
		);
		const proposalCount = async () =>
			(
				await db.execute<{ n: number }>(
					sql`select count(*)::int n from ${factProposalRevisions} where mailbox_id=${box}`,
				)
			).rows[0].n;
		const perProposalCount = await proposalCount();
		assert.equal(
			(
				await changeFactProposal(db, ownerActor, box, {
					...proposalLimitCommand,
					operationId: randomUUID(),
					expectedVersion: 100,
				})
			).status,
			409,
		);
		assert.equal(await proposalCount(), perProposalCount);
		const proposalTerminal = {
			operationId: randomUUID(),
			proposalId: proposalLimitCommand.proposalId,
			expectedVersion: 100,
			action: "withdraw",
			reason: "Proposal capacity withdrawal",
		};
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, proposalTerminal)).status,
			200,
		);
		assert.equal(
			(
				await readFactProposal(
					db,
					ownerActor,
					box,
					proposalLimitCommand.proposalId,
				)
			).status,
			404,
		);
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, proposalTerminal)).status,
			200,
		);
		assert.equal(
			(
				await changeFactProposal(db, ownerActor, box, {
					...proposalLimitCommand,
					operationId: randomUUID(),
					expectedVersion: 101,
				})
			).status,
			409,
		);
		const globalProposal = {
			...proposalLimitCommand,
			operationId: randomUUID(),
			proposalId: randomUUID(),
		};
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, globalProposal)).status,
			200,
		);
		while ((await proposalCount()) < 1000) {
			const count = Math.min(100, 1000 - (await proposalCount())),
				id = randomUUID();
			await db.insert(factProposalRevisions).values(
				Array.from({ length: count }, (_, i) => ({
					...proposalTemplate,
					id: randomUUID(),
					proposalId: id,
					version: i + 1,
					requestHash: hash(`mailbox-proposal-cap-${id}-${i}`),
				})),
			);
		}
		assert.equal(
			(
				await changeFactProposal(db, ownerActor, box, {
					...globalProposal,
					operationId: randomUUID(),
					expectedVersion: 1,
				})
			).status,
			409,
		);
		assert.equal(await proposalCount(), 1000);
		assert.equal(
			(
				await changeFactProposal(db, ownerActor, box, {
					operationId: randomUUID(),
					proposalId: globalProposal.proposalId,
					expectedVersion: 1,
					action: "withdraw",
					reason: "Mailbox proposal capacity withdrawal",
				})
			).status,
			200,
		);
		assert.equal(
			(await changeFactProposal(db, ownerActor, box, globalProposal)).status,
			200,
		);
		assert.equal(
			(await readFactProposal(db, ownerActor, box, globalProposal.proposalId))
				.status,
			404,
			"receipt cannot restore withdrawn proposal",
		);

		assert.equal(
			(
				await readReviewedCandidate(
					db,
					ownerActor,
					box,
					retentionTarget.seeded.id,
				)
			).status,
			200,
		);
		assert.equal(
			(
				await changeSourcePrivacy(db, actor, box, {
					operationId: randomUUID(),
					intentId: retentionTarget.seeded.id,
					expectedVersion: retentionTarget.last.version,
					action: "withdraw",
					reason: "Global capture-cap withdrawal",
				})
			).status,
			200,
		);
		assert.equal(
			(
				await readReviewedCandidate(
					db,
					ownerActor,
					box,
					retentionTarget.seeded.id,
				)
			).status,
			404,
		);
		await db
			.delete(reviewedCandidateRevisions)
			.where(
				eq(reviewedCandidateRevisions.id, proposalLimitCandidate.revisionId),
			);
		assert.equal(
			(
				await db
					.select()
					.from(factProposalRevisions)
					.where(
						eq(
							factProposalRevisions.candidateRevisionId,
							proposalLimitCandidate.revisionId,
						),
					)
			).length,
			0,
		);
		assert.equal(
			(await readFactProposal(db, ownerActor, box, globalProposal.proposalId))
				.status,
			404,
			"deleting current evidence cannot reveal stale withdrawn content",
		);
		// Deleting a retained assessment removes only its derived revision and receipt.
		await db
			.delete(sourcePrivacyAssessments)
			.where(eq(sourcePrivacyAssessments.id, retentionTarget.assessment.id));
		assert.equal(
			(
				await db
					.select()
					.from(reviewedCandidateRevisions)
					.where(eq(reviewedCandidateRevisions.id, retentionTarget.revision.id))
			).length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedCaptureReceipts)
					.where(
						eq(reviewedCaptureReceipts.revisionId, retentionTarget.revision.id),
					)
			).length,
			0,
		);
		// Deleting retained observation evidence removes the complete derived event/candidate chain.
		const [retainedEvent] = await db
			.select()
			.from(reviewedLearningEvents)
			.where(eq(reviewedLearningEvents.id, capHistory.eventId));
		assert(retainedEvent);
		await db
			.delete(learningObservations)
			.where(eq(learningObservations.id, retainedEvent.observationId));
		assert.equal(
			(
				await db
					.select()
					.from(reviewedLearningEvents)
					.where(eq(reviewedLearningEvents.id, capHistory.eventId))
			).length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedCandidateRevisions)
					.where(eq(reviewedCandidateRevisions.eventId, capHistory.eventId))
			).length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(reviewedCaptureReceipts)
					.where(eq(reviewedCaptureReceipts.revisionId, capHistory.revision.id))
			).length,
			0,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, org));
		await db.delete(authSessions).where(eq(authSessions.userId, sender));
		for (const id of [sender, owner])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
	}
});
