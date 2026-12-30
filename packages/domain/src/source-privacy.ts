import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	manualReviewProofs,
	organizationMemberships,
	outbox,
	reviewedSubmissionAttempts,
	sourcePrivacyAssessments,
	submissionAcknowledgements,
} from "@ai-webmail/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { loadContextCategory } from "./context-category";
import { loadLearningAuthorization } from "./learning-authorization";
import { learningRecipientRules } from "./learning-evidence";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import { manualIntentFingerprint } from "./manual-review-proof";
import { selectSourceFragment } from "./source-selection";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const hash = (v: unknown): v is string =>
	typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const instant = (v: unknown): v is string =>
	typeof v === "string" &&
	/^\d{4}-/.test(v) &&
	Number.isFinite(Date.parse(v)) &&
	new Date(v).toISOString() === v;
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
type PositivePrivacy = "potential_shared_policy" | "private" | "evidence_only";
export type SourcePrivacyCommand = {
	operationId: string;
	intentId: string;
	expectedVersion: number;
	reason: string;
} & (
	| { action: "withdraw" }
	| {
			action: "assess";
			privacy: PositivePrivacy;
			shareWithOwners: boolean;
			payloadDigest: string;
			policyId: string;
			policyVersion: number;
			categoryDecisionId: string;
			categoryDecisionVersion: number;
			contextEvidenceDigest: string;
			expiresAt: string;
			selection: { start: number; end: number; digest: string } | null;
	  }
);
export function parseSourcePrivacyCommand(
	input: unknown,
): SourcePrivacyCommand | null {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		!uuid(v.operationId) ||
		!uuid(v.intentId) ||
		!Number.isSafeInteger(v.expectedVersion) ||
		Number(v.expectedVersion) < 0 ||
		typeof v.reason !== "string" ||
		!v.reason.trim() ||
		Buffer.byteLength(v.reason) > 1000 ||
		Array.from(v.reason).some(
			(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
		)
	)
		return null;
	const base = {
		operationId: v.operationId.toLowerCase(),
		intentId: v.intentId.toLowerCase(),
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
	};
	if (v.action === "withdraw") return { ...base, action: "withdraw" };
	if (
		v.action !== "assess" ||
		!["potential_shared_policy", "private", "evidence_only"].includes(
			v.privacy as string,
		) ||
		(v.shareWithOwners !== undefined &&
			typeof v.shareWithOwners !== "boolean") ||
		!hash(v.payloadDigest) ||
		!uuid(v.policyId) ||
		!Number.isSafeInteger(v.policyVersion) ||
		Number(v.policyVersion) < 1 ||
		!uuid(v.categoryDecisionId) ||
		!Number.isSafeInteger(v.categoryDecisionVersion) ||
		Number(v.categoryDecisionVersion) < 1 ||
		!hash(v.contextEvidenceDigest) ||
		!instant(v.expiresAt)
	)
		return null;
	let selection: { start: number; end: number; digest: string } | null = null;
	if (v.privacy === "potential_shared_policy") {
		if (
			!v.selection ||
			typeof v.selection !== "object" ||
			Array.isArray(v.selection)
		)
			return null;
		const x = v.selection as Record<string, unknown>;
		if (
			!Number.isSafeInteger(x.start) ||
			!Number.isSafeInteger(x.end) ||
			Number(x.start) < 0 ||
			Number(x.end) <= Number(x.start) ||
			Number(x.end) > 100000 ||
			!hash(x.digest)
		)
			return null;
		selection = {
			start: Number(x.start),
			end: Number(x.end),
			digest: x.digest,
		};
	} else if (
		v.shareWithOwners === true ||
		(v.selection !== undefined && v.selection !== null)
	)
		return null;
	return {
		...base,
		action: "assess",
		privacy: v.privacy as PositivePrivacy,
		shareWithOwners: v.shareWithOwners === true,
		payloadDigest: v.payloadDigest,
		policyId: v.policyId.toLowerCase(),
		policyVersion: Number(v.policyVersion),
		categoryDecisionId: v.categoryDecisionId.toLowerCase(),
		categoryDecisionVersion: Number(v.categoryDecisionVersion),
		contextEvidenceDigest: v.contextEvidenceDigest,
		expiresAt: v.expiresAt,
		selection,
	};
}
async function latest(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	intentId: string,
) {
	return (
		await db
			.select()
			.from(sourcePrivacyAssessments)
			.where(
				and(
					eq(sourcePrivacyAssessments.organizationId, actor.organizationId),
					eq(sourcePrivacyAssessments.mailboxId, mailboxId),
					eq(sourcePrivacyAssessments.intentId, intentId),
				),
			)
			.orderBy(desc(sourcePrivacyAssessments.version))
			.limit(1)
	)[0];
}
async function clock(db: WebmailDatabase) {
	const r = await db.execute<{ now: Date }>(
		sql`select clock_timestamp() as now`,
	);
	return new Date(r.rows[0].now);
}
class PrivacyConflict extends Error {}
/** Original-sender assessment only. Selected sharing is separate from factual authority or capture. */
export async function changeSourcePrivacy(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: unknown,
) {
	const command = parseSourcePrivacyCommand(input);
	if (!command || !uuid(mailboxId)) return { status: 400 };
	const requestHash = digest(JSON.stringify(command));
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read")))
				return { status: 404 };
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
			// Withdrawal is deliberately independent of current learning authorization.
			const policy =
				command.action === "assess"
					? await loadLearningAuthorization(tx, actor, mailboxId)
					: null;
			if (command.action === "assess") {
				if (
					policy?.status !== 200 ||
					!policy.rules ||
					!policy.reviewerIds?.includes(actor.userId)
				)
					return { status: 403 };
				const ruleAccess = learningRecipientRules(
					{ organizationId: actor.organizationId, mailboxId },
					policy.rules,
					(await clock(tx)).getTime(),
					review.envelope,
				);
				if (
					ruleAccess.status !== "allowed" ||
					ruleAccess.matches.some(
						(group) => !group.some((r) => r.reviewerIds.includes(actor.userId)),
					)
				)
					return { status: 403 };
			}
			const [receipt] = await tx
				.select()
				.from(sourcePrivacyAssessments)
				.where(eq(sourcePrivacyAssessments.id, command.operationId));
			if (receipt)
				return receipt.organizationId === actor.organizationId &&
					receipt.mailboxId === mailboxId &&
					receipt.actorId === actor.userId &&
					receipt.requestHash === requestHash
					? { status: 200, assessment: receipt, replayed: true }
					: { status: 409 };
			const current = await latest(tx, actor, mailboxId, command.intentId);
			if (
				(current?.version ?? 0) !== command.expectedVersion ||
				current?.terminal
			)
				return { status: 409 };
			if (command.action === "withdraw" && !current) return { status: 404 };
			const count = await tx.execute<{ n: number }>(
				sql`select count(*)::integer n from ${sourcePrivacyAssessments} where organization_id=${actor.organizationId} and mailbox_id=${mailboxId}`,
			);
			const atCapacity =
				(current?.version ?? 0) >= 100 || count.rows[0].n >= 1000;
			if (atCapacity && command.action !== "withdraw") return { status: 409 };
			const base = {
				id: command.operationId,
				organizationId: actor.organizationId,
				mailboxId,
				intentId: command.intentId,
				version: command.expectedVersion + 1,
				actorId: actor.userId,
				requestHash,
				reason: command.reason,
				terminal: atCapacity,
			};
			if (command.action === "withdraw" && current) {
				const [assessment] = await tx
					.insert(sourcePrivacyAssessments)
					.values({
						...base,
						privacy: "revoked",
						shareWithOwners: false,
						payloadDigest: current.payloadDigest,
						bodyDigest: current.bodyDigest,
						attemptId: current.attemptId,
						policyId: current.policyId,
						policyVersion: current.policyVersion,
						categoryDecisionId: current.categoryDecisionId,
						categoryDecisionVersion: current.categoryDecisionVersion,
						contextId: current.contextId,
						contextEvidenceDigest: current.contextEvidenceDigest,
						createdAt: await clock(tx),
						expiresAt: current.expiresAt,
					})
					.onConflictDoNothing()
					.returning();
				if (!assessment) throw new PrivacyConflict();
				return { status: 200, assessment, replayed: false };
			}
			if (
				command.action !== "assess" ||
				policy?.status !== 200 ||
				!policy.policyId ||
				policy.version !== command.policyVersion ||
				policy.policyId !== command.policyId ||
				!policy.expiresAt
			)
				return { status: 409 };
			const sourceScope = and(
				eq(outbox.organizationId, actor.organizationId),
				eq(outbox.mailboxId, mailboxId),
				eq(outbox.id, command.intentId),
				eq(outbox.userId, actor.userId),
			);
			// Lock and bound stored values before transferring body/base64 into memory.
			const [bounds] = await tx
				.select({
					bodyBytes: sql<number>`octet_length(${outbox.body})`,
					metadataBytes: sql<number>`octet_length(jsonb_build_array(${outbox.recipient},${outbox.cc},${outbox.bcc},${outbox.subject},${outbox.replyHeaders})::text)`,
					attachmentCount: sql<number>`case when jsonb_typeof(${outbox.attachments})='array' then jsonb_array_length(${outbox.attachments}) else 1000000 end`,
					attachmentBytes: sql<number>`octet_length(${outbox.attachments}::text)`,
				})
				.from(outbox)
				.where(sourceScope)
				.for("share");
			if (
				!bounds ||
				bounds.bodyBytes > 400000 ||
				bounds.metadataBytes > 256 * 1024 ||
				bounds.attachmentCount > 20 ||
				bounds.attachmentBytes > 36 * 1024 * 1024
			)
				return { status: 409 };
			const [row] = await tx
				.select({
					recipient: outbox.recipient,
					cc: outbox.cc,
					bcc: outbox.bcc,
					subject: outbox.subject,
					body: outbox.body,
					attachments: outbox.attachments,
					replyHeaders: outbox.replyHeaders,
					replySourceLogicalId: outbox.replySourceLogicalId,
				})
				.from(outbox)
				.where(sourceScope);
			if (!row?.replySourceLogicalId) return { status: 409 };
			const fingerprint = manualIntentFingerprint(row, review.sender);
			if (
				!fingerprint ||
				fingerprint.digest !== command.payloadDigest ||
				fingerprint.digest !== review.payloadDigest ||
				review.sender !== box.address ||
				review.revokedAt ||
				review.origin !== "manual_reviewed" ||
				JSON.stringify(fingerprint.envelope) !== JSON.stringify(review.envelope)
			)
				return { status: 409 };
			const [attempt] = await tx
				.select()
				.from(reviewedSubmissionAttempts)
				.where(
					and(
						eq(reviewedSubmissionAttempts.organizationId, actor.organizationId),
						eq(reviewedSubmissionAttempts.mailboxId, mailboxId),
						eq(reviewedSubmissionAttempts.intentId, command.intentId),
					),
				)
				.for("share");
			if (
				!attempt ||
				attempt.payloadDigest !== fingerprint.digest ||
				attempt.sender !== review.sender ||
				JSON.stringify(attempt.envelope) !==
					JSON.stringify(fingerprint.envelope) ||
				attempt.preparedAt < review.reviewedAt
			)
				return { status: 409 };
			const [ack] = await tx
				.select()
				.from(submissionAcknowledgements)
				.where(
					and(
						eq(submissionAcknowledgements.organizationId, actor.organizationId),
						eq(submissionAcknowledgements.mailboxId, mailboxId),
						eq(submissionAcknowledgements.attemptId, attempt.id),
					),
				)
				.for("share");
			if (
				ack?.state !== "accepted" ||
				!Array.isArray(ack.accepted) ||
				!Array.isArray(ack.rejected) ||
				ack.rejected.length ||
				ack.accepted.length !== fingerprint.envelope.length ||
				new Set(ack.accepted).size !== fingerprint.envelope.length ||
				ack.accepted.some((a) => !fingerprint.envelope.includes(a)) ||
				ack.observedAt < attempt.preparedAt ||
				ack.observedAt >= review.expiresAt
			)
				return { status: 409 };
			const category = await loadContextCategory(
				tx,
				actor,
				mailboxId,
				row.replySourceLogicalId,
			);
			if (
				category.status !== 200 ||
				category.category !== "customer" ||
				category.decisionId !== command.categoryDecisionId ||
				category.decisionVersion !== command.categoryDecisionVersion ||
				category.evidenceDigest !== command.contextEvidenceDigest ||
				!category.expiresAt
			)
				return { status: 409 };
			const fragment = command.selection
				? selectSourceFragment(
						row.body,
						command.selection.start,
						command.selection.end,
						command.selection.digest,
					)
				: null;
			if (command.privacy === "potential_shared_policy" && !fragment)
				return { status: 409 };
			const now = await clock(tx),
				expiresAt = new Date(command.expiresAt);
			if (
				review.reviewedAt > now ||
				review.expiresAt <= now ||
				ack.observedAt > now ||
				expiresAt <= now ||
				expiresAt > review.expiresAt ||
				expiresAt > category.expiresAt ||
				expiresAt > new Date(policy.expiresAt) ||
				policy.rules?.some((r) => Date.parse(r.expiresAt) <= now.getTime())
			)
				return { status: 409 };
			const [assessment] = await tx
				.insert(sourcePrivacyAssessments)
				.values({
					...base,
					privacy: command.privacy,
					shareWithOwners: command.shareWithOwners,
					payloadDigest: fingerprint.digest,
					bodyDigest: digest(row.body),
					attemptId: attempt.id,
					policyId: command.policyId,
					policyVersion: command.policyVersion,
					categoryDecisionId: command.categoryDecisionId,
					categoryDecisionVersion: command.categoryDecisionVersion,
					contextId: row.replySourceLogicalId,
					contextEvidenceDigest: command.contextEvidenceDigest,
					selectionStart: fragment?.start ?? null,
					selectionEnd: fragment?.end ?? null,
					selectedText: fragment?.text ?? null,
					selectedDigest: fragment?.digest ?? null,
					createdAt: now,
					expiresAt,
				})
				.onConflictDoNothing()
				.returning();
			if (!assessment) throw new PrivacyConflict();
			return { status: 200, assessment, replayed: false };
		});
	} catch (error) {
		if (error instanceof PrivacyConflict) return { status: 409 };
		throw error;
	}
}
/** Explicitly shared selected text only. Never reads or returns another sender's private outbox. */
export async function readSharedSourceFragment(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	intentId: string,
) {
	if (!uuid(mailboxId) || !uuid(intentId)) return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read")))
			return { status: 404 };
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
		const box = await getAccessibleMailbox(tx, actor, mailboxId, "read", true);
		if (!box) return { status: 404 };
		const [owner] = await tx
			.select({ id: organizationMemberships.userId })
			.from(organizationMemberships)
			.where(
				and(
					eq(organizationMemberships.organizationId, actor.organizationId),
					eq(organizationMemberships.userId, actor.userId),
					eq(organizationMemberships.role, "owner"),
				),
			)
			.for("share");
		if (!owner) return { status: 404 };
		const assessment = await latest(tx, actor, mailboxId, intentId);
		if (
			assessment?.privacy !== "potential_shared_policy" ||
			!assessment.shareWithOwners ||
			!assessment.selectedText ||
			!assessment.selectedDigest
		)
			return { status: 404 };
		const policy = await loadLearningAuthorization(
			tx,
			{ organizationId: actor.organizationId, userId: assessment.actorId },
			mailboxId,
		);
		if (
			policy.status !== 200 ||
			policy.policyId !== assessment.policyId ||
			policy.version !== assessment.policyVersion ||
			!policy.reviewerIds?.includes(assessment.actorId)
		)
			return { status: 404 };
		const category = await loadContextCategory(
			tx,
			actor,
			mailboxId,
			assessment.contextId,
		);
		if (
			category.status !== 200 ||
			category.category !== "customer" ||
			category.decisionId !== assessment.categoryDecisionId ||
			category.decisionVersion !== assessment.categoryDecisionVersion ||
			category.evidenceDigest !== assessment.contextEvidenceDigest
		)
			return { status: 404 };
		const [review] = await tx
			.select()
			.from(manualReviewProofs)
			.where(
				and(
					eq(manualReviewProofs.organizationId, actor.organizationId),
					eq(manualReviewProofs.mailboxId, mailboxId),
					eq(manualReviewProofs.intentId, intentId),
				),
			)
			.for("share");
		const now = await clock(tx);
		if (
			!review ||
			review.revokedAt ||
			review.reviewerId !== assessment.actorId ||
			review.sender !== box.address ||
			review.payloadDigest !== assessment.payloadDigest ||
			review.expiresAt <= now ||
			assessment.expiresAt <= now ||
			assessment.createdAt > now ||
			policy.rules?.some((r) => Date.parse(r.expiresAt) <= now.getTime()) ||
			digest(assessment.selectedText) !== assessment.selectedDigest
		)
			return { status: 404 };
		return {
			status: 200,
			fragment: assessment.selectedText,
			fragmentDigest: assessment.selectedDigest,
			assessmentId: assessment.id,
			version: assessment.version,
			assessorId: assessment.actorId,
			assessedAt: assessment.createdAt,
			expiresAt: assessment.expiresAt,
		};
	});
}
