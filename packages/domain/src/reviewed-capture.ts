import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	manualReviewProofs,
	reviewedCandidateRevisions,
	reviewedCaptureReceipts,
	reviewedLearningEvents,
	sourcePrivacyAssessments,
} from "@ai-webmail/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { loadContextCategory } from "./context-category";
import { loadLearningAuthorization } from "./learning-authorization";
import {
	evaluateLearningEvent,
	type LearningState,
	learningRecipientRules,
} from "./learning-evidence";
import { recordLearningObservation } from "./learning-observations";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import { loadConfirmedReply } from "./reviewed-source";
import { readSharedSourceFragment } from "./source-privacy";
import { sourceLearningBlocked } from "./source-retention";
import { selectSourceFragment } from "./source-selection";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function parseReviewedCapture(input: unknown) {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		!uuid(v.operationId) ||
		!uuid(v.intentId) ||
		!uuid(v.assessmentId) ||
		!Number.isSafeInteger(v.expectedVersion) ||
		Number(v.expectedVersion) < 0
	)
		return null;
	return {
		operationId: v.operationId.toLowerCase(),
		intentId: v.intentId.toLowerCase(),
		assessmentId: v.assessmentId.toLowerCase(),
		expectedVersion: Number(v.expectedVersion),
	};
}
async function now(db: WebmailDatabase) {
	const r = await db.execute<{ now: Date }>(
		sql`select clock_timestamp() as now`,
	);
	return new Date(r.rows[0].now);
}
class CaptureConflict extends Error {}
/** Disconnected explicit capture. All evidence is assembled and consumed inside this transaction. Never returns a transferable permission. */
export async function captureReviewedCandidate(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: unknown,
) {
	const command = parseReviewedCapture(input);
	if (!command || !uuid(mailboxId)) return { status: 400 };
	const requestHash = digest(JSON.stringify(command));
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read")))
				return { status: 404 };
			const scope = { organizationId: actor.organizationId, mailboxId };
			await tx
				.select({ id: mailboxes.id })
				.from(mailboxes)
				.where(
					and(
						eq(mailboxes.organizationId, actor.organizationId),
						eq(mailboxes.id, mailboxId),
					),
				)
				.for("update");
			const box = await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				"read",
				true,
			);
			if (!box) return { status: 404 };
			if (await sourceLearningBlocked(tx, actor, mailboxId, command.intentId))
				return { status: 404 };
			const [review] = await tx
				.select()
				.from(manualReviewProofs)
				.where(
					and(
						eq(manualReviewProofs.organizationId, actor.organizationId),
						eq(manualReviewProofs.mailboxId, mailboxId),
						eq(manualReviewProofs.intentId, command.intentId),
					),
				)
				.for("share");
			if (!review || review.reviewerId !== actor.userId) return { status: 404 };
			const policy = await loadLearningAuthorization(tx, actor, mailboxId);
			if (
				policy.status !== 200 ||
				!policy.rulesComplete ||
				!policy.rules ||
				!policy.grant ||
				!policy.policyId ||
				!policy.expiresAt ||
				!policy.reviewerIds?.includes(actor.userId)
			)
				return { status: 403 };
			const ruleAccess = learningRecipientRules(
				scope,
				policy.rules,
				(await now(tx)).getTime(),
				review.envelope,
			);
			if (
				ruleAccess.status !== "allowed" ||
				ruleAccess.matches.some(
					(group) => !group.some((r) => r.reviewerIds.includes(actor.userId)),
				)
			)
				return { status: 403 };
			const [receipt] = await tx
				.select()
				.from(reviewedCaptureReceipts)
				.where(eq(reviewedCaptureReceipts.id, command.operationId));
			if (receipt) {
				if (
					receipt.organizationId !== actor.organizationId ||
					receipt.mailboxId !== mailboxId ||
					receipt.actorId !== actor.userId ||
					receipt.requestHash !== requestHash
				)
					return { status: 409 };
				// Receipt contains no text and does not assert current visibility or eligibility.
				return { status: 200, revisionId: receipt.revisionId, replayed: true };
			}
			const [assessment] = await tx
				.select()
				.from(sourcePrivacyAssessments)
				.where(
					and(
						eq(sourcePrivacyAssessments.organizationId, actor.organizationId),
						eq(sourcePrivacyAssessments.mailboxId, mailboxId),
						eq(sourcePrivacyAssessments.intentId, command.intentId),
					),
				)
				.orderBy(desc(sourcePrivacyAssessments.version))
				.limit(1);
			if (
				!assessment ||
				assessment.id !== command.assessmentId ||
				assessment.actorId !== actor.userId ||
				assessment.privacy !== "potential_shared_policy" ||
				assessment.terminal ||
				!assessment.selectedText ||
				!assessment.selectedDigest ||
				assessment.selectionStart === null ||
				assessment.selectionEnd === null ||
				assessment.policyId !== policy.policyId ||
				assessment.policyVersion !== policy.version
			)
				return { status: 409 };
			const source = await loadConfirmedReply(
				tx,
				actor,
				mailboxId,
				command.intentId,
				box.address,
				review,
			);
			if (
				!source ||
				source.fingerprint.digest !== assessment.payloadDigest ||
				source.attempt.id !== assessment.attemptId ||
				source.row.replySourceLogicalId !== assessment.contextId ||
				digest(source.row.body) !== assessment.bodyDigest
			)
				return { status: 409 };
			const fragment = selectSourceFragment(
				source.row.body,
				assessment.selectionStart,
				assessment.selectionEnd,
				assessment.selectedDigest,
			);
			if (!fragment || fragment.text !== assessment.selectedText)
				return { status: 409 };
			const category = await loadContextCategory(
				tx,
				actor,
				mailboxId,
				assessment.contextId,
			);
			if (
				category.status !== 200 ||
				!category.categoryComplete ||
				category.category !== "customer" ||
				category.decisionId !== assessment.categoryDecisionId ||
				category.decisionVersion !== assessment.categoryDecisionVersion ||
				category.evidenceDigest !== assessment.contextEvidenceDigest ||
				!category.expiresAt
			)
				return { status: 409 };
			const [existing] = await tx
				.select()
				.from(reviewedLearningEvents)
				.where(
					and(
						eq(reviewedLearningEvents.organizationId, actor.organizationId),
						eq(reviewedLearningEvents.mailboxId, mailboxId),
						eq(reviewedLearningEvents.intentId, command.intentId),
						eq(reviewedLearningEvents.sourceRevision, 1),
					),
				);
			if (
				existing &&
				(existing.payloadDigest !== source.fingerprint.digest ||
					existing.attemptId !== source.attempt.id ||
					existing.reviewerId !== actor.userId ||
					existing.acceptedAt.getTime() !== source.ack.observedAt.getTime())
			)
				return { status: 409 };
			const current = existing
				? (
						await tx
							.select()
							.from(reviewedCandidateRevisions)
							.where(
								and(
									eq(
										reviewedCandidateRevisions.organizationId,
										actor.organizationId,
									),
									eq(reviewedCandidateRevisions.mailboxId, mailboxId),
									eq(reviewedCandidateRevisions.eventId, existing.id),
								),
							)
							.orderBy(desc(reviewedCandidateRevisions.version))
							.limit(1)
					)[0]
				: undefined;
			if ((current?.version ?? 0) !== command.expectedVersion)
				return { status: 409 };
			if (current?.assessmentId === assessment.id) return { status: 409 }; // Caller retries its operation, never recaptures the same assessment.
			const count = await tx.execute<{ n: number }>(
				sql`select count(*)::integer n from ${reviewedCandidateRevisions} where organization_id=${actor.organizationId} and mailbox_id=${mailboxId}`,
			);
			if ((current?.version ?? 0) >= 100 || count.rows[0].n >= 1000)
				return { status: 409 };
			const checkTime = await now(tx);
			const expires = [
				assessment.expiresAt,
				review.expiresAt,
				category.expiresAt,
				new Date(policy.expiresAt),
				...policy.rules.map((r) => new Date(r.expiresAt)),
			];
			if (
				expires.some((t) => t <= checkTime) ||
				assessment.createdAt > checkTime ||
				review.reviewedAt > checkTime ||
				source.ack.observedAt > checkTime
			)
				return { status: 409 };
			const eventId = existing?.id ?? randomUUID();
			const state: LearningState = {
				complete: true,
				now: checkTime.toISOString(),
				mailbox: { ...scope, address: box.address, active: true },
				grant: policy.grant,
				sources: [
					{
						...scope,
						id: command.intentId,
						revision: 1,
						direction: "outbound",
						payloadDigest: source.fingerprint.digest,
						contextId: assessment.contextId,
						contextDecisionVersion: assessment.categoryDecisionVersion,
						contextEvidenceDigest: assessment.contextEvidenceDigest,
						origin: "manual_reviewed",
						privacy: "potential_shared_policy",
						reviewId: review.intentId,
						acceptanceId: source.attempt.id,
					},
				],
				categories: [
					{
						...scope,
						id: category.decisionId,
						contextId: assessment.contextId,
						contextDecisionVersion: category.decisionVersion,
						contextEvidenceDigest: category.evidenceDigest,
						category: "customer",
						confidence: 1,
						active: true,
						expiresAt: category.expiresAt.toISOString(),
					},
				],
				rules: policy.rules,
				reviews: [
					{
						...scope,
						id: review.intentId,
						sourceId: command.intentId,
						sourceRevision: 1,
						payloadDigest: review.payloadDigest,
						reviewerId: review.reviewerId,
						decision: "approved",
						reviewedAt: review.reviewedAt.toISOString(),
						expiresAt: review.expiresAt.toISOString(),
					},
				],
				acceptances: [
					{
						...scope,
						id: source.attempt.id,
						sourceId: command.intentId,
						sourceRevision: 1,
						payloadDigest: source.attempt.payloadDigest,
						state: source.ack.state,
						acceptedAt: source.ack.observedAt.toISOString(),
						accepted: source.ack.accepted,
						rejected: source.ack.rejected,
						sentCopySaved: false,
					},
				],
				events: existing
					? [
							{
								...scope,
								id: existing.id,
								sourceId: command.intentId,
								sourceRevision: 1,
								direction: "outbound",
								payloadDigest: existing.payloadDigest,
							},
						]
					: [],
			};
			const evaluated = evaluateLearningEvent(
				{
					...scope,
					id: eventId,
					sourceId: command.intentId,
					sourceRevision: 1,
					direction: "outbound",
					payload: source.fingerprint.payload,
				},
				state,
			);
			if (
				evaluated.outcome !== "candidate_eligible" &&
				!(
					existing &&
					evaluated.outcome === "evidence_only" &&
					evaluated.reason === "duplicate"
				)
			)
				return { status: 409 };
			if (!existing) {
				const observation = await recordLearningObservation(
					tx,
					actor,
					mailboxId,
					{
						id: randomUUID(),
						sourceType: "outbox_snapshot",
						sourceId: command.intentId,
					},
				);
				if (observation.status !== 200 || !observation.observation)
					throw new CaptureConflict();
				const inserted = await tx
					.insert(reviewedLearningEvents)
					.values({
						...scope,
						id: eventId,
						intentId: command.intentId,
						sourceRevision: 1,
						payloadDigest: source.fingerprint.digest,
						reviewerId: actor.userId,
						attemptId: source.attempt.id,
						observationId: observation.observation.id,
						acceptedAt: source.ack.observedAt,
						createdAt: await now(tx),
					})
					.onConflictDoNothing()
					.returning({ id: reviewedLearningEvents.id });
				if (!inserted.length) throw new CaptureConflict();
			}
			const revisionId = randomUUID();
			const inserted = await tx
				.insert(reviewedCandidateRevisions)
				.values({
					...scope,
					id: revisionId,
					eventId,
					version: command.expectedVersion + 1,
					assessmentId: assessment.id,
					actorId: actor.userId,
					state: "pending_review",
					selectedText: fragment.text,
					selectedDigest: fragment.digest,
					selectionStart: fragment.start,
					selectionEnd: fragment.end,
					createdAt: await now(tx),
				})
				.onConflictDoNothing()
				.returning({ id: reviewedCandidateRevisions.id });
			if (!inserted.length) throw new CaptureConflict();
			const receiptInserted = await tx
				.insert(reviewedCaptureReceipts)
				.values({
					...scope,
					id: command.operationId,
					actorId: actor.userId,
					requestHash,
					revisionId,
					createdAt: await now(tx),
				})
				.onConflictDoNothing()
				.returning({ id: reviewedCaptureReceipts.id });
			if (!receiptInserted.length) throw new CaptureConflict();
			// Any wait on storage must not let expired authorization commit a capture.
			const finalTime = await now(tx);
			if (expires.some((t) => t <= finalTime)) throw new CaptureConflict();
			return {
				status: 200,
				revisionId,
				eventId,
				version: command.expectedVersion + 1,
				replayed: false,
			};
		});
	} catch (error) {
		if (error instanceof CaptureConflict) return { status: 409 };
		throw error;
	}
}
/** Owner queue item: only exact current explicitly shared revision. No historical-text fallback. */
export async function readReviewedCandidate(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	intentId: string,
) {
	if (!uuid(mailboxId) || !uuid(intentId)) return { status: 400 };
	return db.transaction(async (tx) => {
		const shared = await readSharedSourceFragment(
			tx,
			actor,
			mailboxId,
			intentId,
		);
		if (shared.status !== 200 || !shared.assessmentId) return { status: 404 };
		const [event] = await tx
			.select({
				id: reviewedLearningEvents.id,
				acceptedAt: reviewedLearningEvents.acceptedAt,
			})
			.from(reviewedLearningEvents)
			.where(
				and(
					eq(reviewedLearningEvents.organizationId, actor.organizationId),
					eq(reviewedLearningEvents.mailboxId, mailboxId),
					eq(reviewedLearningEvents.intentId, intentId),
					eq(reviewedLearningEvents.sourceRevision, 1),
				),
			);
		if (!event) return { status: 404 };
		const [revision] = await tx
			.select()
			.from(reviewedCandidateRevisions)
			.where(
				and(
					eq(reviewedCandidateRevisions.organizationId, actor.organizationId),
					eq(reviewedCandidateRevisions.mailboxId, mailboxId),
					eq(reviewedCandidateRevisions.eventId, event.id),
				),
			)
			.orderBy(desc(reviewedCandidateRevisions.version))
			.limit(1);
		if (
			!revision ||
			revision.assessmentId !== shared.assessmentId ||
			revision.selectedDigest !== shared.fragmentDigest ||
			revision.selectedText !== shared.fragment ||
			!shared.expiresAt ||
			shared.expiresAt <= (await now(tx))
		)
			return { status: 404 };
		return {
			status: 200,
			eventId: event.id,
			revisionId: revision.id,
			version: revision.version,
			state: "pending_review" as const,
			fragment: shared.fragment,
			fragmentDigest: shared.fragmentDigest,
			assessmentId: shared.assessmentId,
			assessorId: shared.assessorId,
			capturedAt: revision.createdAt,
			sourceAcceptedAt: event.acceptedAt,
			expiresAt: shared.expiresAt,
		};
	});
}
