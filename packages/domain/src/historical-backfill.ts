import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	manualReviewProofs,
	reviewedCandidateRevisions,
	reviewedCaptureReceipts,
	reviewedLearningEvents,
	reviewedSubmissionAttempts,
	submissionAcknowledgements,
} from "@ai-webmail/db/schema";
import { and, desc, eq, gt, gte, lt, sql } from "drizzle-orm";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import {
	captureReviewedCandidate,
	parseReviewedCapture,
} from "./reviewed-capture";
import { readSenderSourceFragment } from "./source-privacy";
import { sourceLearningBlocked } from "./source-retention";

const uuid = (value: unknown): value is string =>
	typeof value === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const instant = (value: unknown): value is string =>
	typeof value === "string" &&
	value >= "1900-01-01" &&
	value < "2200-01-01" &&
	Number.isFinite(Date.parse(value)) &&
	new Date(value).toISOString() === value;
export function parseBackfillPreview(input: unknown) {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		Object.keys(v).some(
			(k) =>
				!["acceptedFrom", "acceptedBefore", "afterIntentId", "limit"].includes(
					k,
				),
		) ||
		!instant(v.acceptedFrom) ||
		!instant(v.acceptedBefore) ||
		Date.parse(v.acceptedFrom) >= Date.parse(v.acceptedBefore) ||
		Date.parse(v.acceptedBefore) - Date.parse(v.acceptedFrom) > 31 * 86400000 ||
		!Number.isSafeInteger(v.limit) ||
		Number(v.limit) < 1 ||
		Number(v.limit) > 5 ||
		(v.afterIntentId !== null && !uuid(v.afterIntentId))
	)
		return null;
	return {
		acceptedFrom: v.acceptedFrom,
		acceptedBefore: v.acceptedBefore,
		afterIntentId:
			v.afterIntentId === null ? null : v.afterIntentId.toLowerCase(),
		limit: Number(v.limit),
	};
}
type Status =
	| "blocked"
	| "current_evidence_unavailable"
	| "already_captured"
	| "candidate_history_review"
	| "ready_for_explicit_capture";
type Entry = {
	intentId: string;
	observedAt: Date;
	status: Status;
	assessmentId?: string;
	candidateRevisionId?: string;
	expectedVersion?: number;
	expiresAt?: Date;
};
/** Small, bounded read-only preview of the requesting sender's retained historical accepted evidence.
 * A ready entry is advisory; the existing capture service must independently recheck all proofs. */
export async function previewHistoricalBackfill(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) {
	const c = parseBackfillPreview(input);
	if (!c || !uuid(box)) return { status: 400 as const };
	box = box.toLowerCase();
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await getAccessibleMailbox(tx, a, box, "send")))
			return { status: 404 as const };
		await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, a.organizationId),
					eq(mailboxes.id, box),
				),
			)
			.for("update");
		if (!(await getAccessibleMailbox(tx, a, box, "send", true)))
			return { status: 404 as const };
		const clock = async () =>
			new Date(
				(await tx.execute<{ at: Date }>(sql`select clock_timestamp() at`))
					.rows[0].at,
			);
		const at = await clock();
		if (new Date(c.acceptedBefore) > at) return { status: 400 as const };
		const rows = await tx
			.select({
				intentId: manualReviewProofs.intentId,
				observedAt: submissionAcknowledgements.observedAt,
				payloadDigest: manualReviewProofs.payloadDigest,
				attemptId: reviewedSubmissionAttempts.id,
			})
			.from(manualReviewProofs)
			.innerJoin(
				reviewedSubmissionAttempts,
				and(
					eq(
						reviewedSubmissionAttempts.organizationId,
						manualReviewProofs.organizationId,
					),
					eq(
						reviewedSubmissionAttempts.mailboxId,
						manualReviewProofs.mailboxId,
					),
					eq(reviewedSubmissionAttempts.intentId, manualReviewProofs.intentId),
				),
			)
			.innerJoin(
				submissionAcknowledgements,
				and(
					eq(
						submissionAcknowledgements.organizationId,
						reviewedSubmissionAttempts.organizationId,
					),
					eq(
						submissionAcknowledgements.mailboxId,
						reviewedSubmissionAttempts.mailboxId,
					),
					eq(
						submissionAcknowledgements.attemptId,
						reviewedSubmissionAttempts.id,
					),
				),
			)
			.where(
				and(
					eq(manualReviewProofs.organizationId, a.organizationId),
					eq(manualReviewProofs.mailboxId, box),
					eq(manualReviewProofs.reviewerId, a.userId),
					eq(submissionAcknowledgements.state, "accepted"),
					gte(submissionAcknowledgements.observedAt, new Date(c.acceptedFrom)),
					lt(submissionAcknowledgements.observedAt, new Date(c.acceptedBefore)),
					c.afterIntentId
						? gt(manualReviewProofs.intentId, c.afterIntentId)
						: undefined,
				),
			)
			.orderBy(manualReviewProofs.intentId)
			.limit(c.limit + 1);
		const entries: Entry[] = [];
		for (const evidence of rows.slice(0, c.limit)) {
			const row = {
				intentId: evidence.intentId,
				observedAt: evidence.observedAt,
			};
			if (await sourceLearningBlocked(tx, a, box, row.intentId)) {
				entries.push({ ...row, status: "blocked" });
				continue;
			}
			const source = await readSenderSourceFragment(tx, a, box, row.intentId);
			if (
				source.status !== 200 ||
				!source.assessmentId ||
				!source.expiresAt ||
				!source.fragmentDigest ||
				!source.fragment
			) {
				entries.push({ ...row, status: "current_evidence_unavailable" });
				continue;
			}
			const [event] = await tx
				.select({
					id: reviewedLearningEvents.id,
					reviewerId: reviewedLearningEvents.reviewerId,
					acceptedAt: reviewedLearningEvents.acceptedAt,
					payloadDigest: reviewedLearningEvents.payloadDigest,
					attemptId: reviewedLearningEvents.attemptId,
					sourceRevision: reviewedLearningEvents.sourceRevision,
				})
				.from(reviewedLearningEvents)
				.where(
					and(
						eq(reviewedLearningEvents.organizationId, a.organizationId),
						eq(reviewedLearningEvents.mailboxId, box),
						eq(reviewedLearningEvents.intentId, row.intentId),
					),
				)
				.limit(1);
			if (event) {
				const [candidate] = await tx
					.select({
						id: reviewedCandidateRevisions.id,
						assessmentId: reviewedCandidateRevisions.assessmentId,
						erasedAt: reviewedCandidateRevisions.erasedAt,
						selectedDigest: reviewedCandidateRevisions.selectedDigest,
						selectedText: reviewedCandidateRevisions.selectedText,
					})
					.from(reviewedCandidateRevisions)
					.where(
						and(
							eq(reviewedCandidateRevisions.organizationId, a.organizationId),
							eq(reviewedCandidateRevisions.mailboxId, box),
							eq(reviewedCandidateRevisions.eventId, event.id),
						),
					)
					.orderBy(desc(reviewedCandidateRevisions.version))
					.limit(1);
				if (
					candidate &&
					!candidate.erasedAt &&
					event.reviewerId === a.userId &&
					event.sourceRevision === 1 &&
					event.payloadDigest === evidence.payloadDigest &&
					event.attemptId === evidence.attemptId &&
					event.acceptedAt.getTime() === row.observedAt.getTime() &&
					candidate.assessmentId === source.assessmentId &&
					candidate.selectedDigest === source.fragmentDigest &&
					candidate.selectedText === source.fragment
				) {
					entries.push({
						...row,
						status: "already_captured",
						candidateRevisionId: candidate.id,
						assessmentId: source.assessmentId,
						expiresAt: source.expiresAt,
					});
				} else entries.push({ ...row, status: "candidate_history_review" });
				continue;
			}
			const retained = await tx.execute(
				sql`select 1 from app.extraction_runs where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${row.intentId} union all select 1 from app.extraction_proposal_origins where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${row.intentId} union all select 1 from app.fact_proposal_revisions where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${row.intentId} union all select 1 from app.policy_approval_values where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${row.intentId} limit 1`,
			);
			if (retained.rows.length) {
				entries.push({ ...row, status: "candidate_history_review" });
				continue;
			}
			entries.push({
				...row,
				status: "ready_for_explicit_capture",
				assessmentId: source.assessmentId,
				expectedVersion: 0,
				expiresAt: source.expiresAt,
			});
		}
		const completedAt = await clock();
		const verified = entries.map((entry) =>
			entry.expiresAt && entry.expiresAt <= completedAt
				? {
						intentId: entry.intentId,
						observedAt: entry.observedAt,
						status: "current_evidence_unavailable" as const,
					}
				: entry,
		);
		return {
			status: 200 as const,
			entries: verified,
			nextAfterIntentId:
				rows.length > c.limit ? (verified.at(-1)?.intentId ?? null) : null,
			window: c,
			previewOnly: true as const,
			complete: false as const,
			modelCalls: 0,
			historicalSends: 0,
		};
	});
}

/** The operation identity is the existing exact candidate capture command.
 * Window and cursor are current scope checks; no historical permission is persisted. */
export function parseBackfillCapture(input: unknown) {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		Object.keys(v).some(
			(k) =>
				![
					"window",
					"intentId",
					"assessmentId",
					"operationId",
					"confirmCapture",
				].includes(k),
		) ||
		!uuid(v.intentId) ||
		!uuid(v.assessmentId) ||
		!uuid(v.operationId) ||
		v.confirmCapture !== true
	)
		return null;
	const window = parseBackfillPreview(v.window);
	if (!window) return null;
	return {
		window,
		intentId: v.intentId.toLowerCase(),
		assessmentId: v.assessmentId.toLowerCase(),
		operationId: v.operationId.toLowerCase(),
		confirmCapture: true as const,
	};
}
class BackfillConflict extends Error {}
export async function captureHistoricalBackfillEntry(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) {
	const c = parseBackfillCapture(input);
	if (!c || !uuid(box)) return { status: 400 as const };
	box = box.toLowerCase();
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			const page = await previewHistoricalBackfill(tx, a, box, c.window);
			if (page.status !== 200) return { status: page.status };
			const entry = page.entries.find((e) => e.intentId === c.intentId);
			if (
				!entry ||
				entry.assessmentId !== c.assessmentId ||
				!(
					entry.status === "ready_for_explicit_capture" ||
					entry.status === "already_captured"
				)
			)
				return { status: 409 };
			const command = {
				operationId: c.operationId,
				intentId: c.intentId,
				assessmentId: c.assessmentId,
				expectedVersion: 0,
			};
			// An already captured candidate can acknowledge only its exact prior capture operation.
			if (entry.status === "already_captured") {
				const normalized = parseReviewedCapture(command);
				if (!normalized) return { status: 409 };
				const hash = createHash("sha256")
					.update(JSON.stringify(normalized))
					.digest("hex");
				const [receipt] = await tx
					.select({
						revisionId: reviewedCaptureReceipts.revisionId,
						requestHash: reviewedCaptureReceipts.requestHash,
					})
					.from(reviewedCaptureReceipts)
					.where(
						and(
							eq(reviewedCaptureReceipts.id, c.operationId),
							eq(reviewedCaptureReceipts.organizationId, a.organizationId),
							eq(reviewedCaptureReceipts.mailboxId, box),
							eq(reviewedCaptureReceipts.actorId, a.userId),
						),
					)
					.limit(1);
				if (
					!receipt ||
					receipt.revisionId !== entry.candidateRevisionId ||
					receipt.requestHash !== hash
				)
					return { status: 409 };
			}
			const captured = await captureReviewedCandidate(tx, a, box, command);
			if (captured.status !== 200) return { status: captured.status };
			if (
				!captured.revisionId ||
				(entry.status === "already_captured" &&
					(!captured.replayed ||
						captured.revisionId !== entry.candidateRevisionId))
			)
				throw new BackfillConflict();
			const time = await tx.execute<{ at: Date }>(
				sql`select clock_timestamp() at`,
			);
			if (!entry.expiresAt || entry.expiresAt <= new Date(time.rows[0].at))
				throw new BackfillConflict();
			return {
				status: 200,
				revisionId: captured.revisionId,
				replayed: captured.replayed === true,
				historicalSends: 0,
				modelCalls: 0,
			};
		});
	} catch (error) {
		if (error instanceof BackfillConflict) return { status: 409 };
		throw error;
	}
}
