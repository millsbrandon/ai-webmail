import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	type manualReviewProofs,
	outbox,
	reviewedSubmissionAttempts,
	submissionAcknowledgements,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import type { MailboxActor } from "./mailbox-access";
import { manualIntentFingerprint } from "./manual-review-proof";
/** Internal only: caller holds mailbox/proof locks and performs current authority/time checks in the same transaction. */
export async function loadConfirmedReply(
	tx: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	intentId: string,
	senderAddress: string,
	review: typeof manualReviewProofs.$inferSelect,
) {
	if (
		review.organizationId !== actor.organizationId ||
		review.mailboxId !== mailboxId ||
		review.intentId !== intentId ||
		review.reviewerId !== actor.userId
	)
		return null;
	const sourceScope = and(
		eq(outbox.organizationId, actor.organizationId),
		eq(outbox.mailboxId, mailboxId),
		eq(outbox.id, intentId),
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
		return null;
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
	if (!row?.replySourceLogicalId) return null;
	const fingerprint = manualIntentFingerprint(row, review.sender);
	if (
		!fingerprint ||
		fingerprint.digest !== review.payloadDigest ||
		review.sender !== senderAddress ||
		review.revokedAt ||
		review.origin !== "manual_reviewed" ||
		JSON.stringify(fingerprint.envelope) !== JSON.stringify(review.envelope)
	)
		return null;
	const [attempt] = await tx
		.select()
		.from(reviewedSubmissionAttempts)
		.where(
			and(
				eq(reviewedSubmissionAttempts.organizationId, actor.organizationId),
				eq(reviewedSubmissionAttempts.mailboxId, mailboxId),
				eq(reviewedSubmissionAttempts.intentId, intentId),
			),
		)
		.for("share");
	if (
		!attempt ||
		attempt.payloadDigest !== fingerprint.digest ||
		attempt.sender !== review.sender ||
		JSON.stringify(attempt.envelope) !== JSON.stringify(fingerprint.envelope) ||
		attempt.preparedAt < review.reviewedAt
	)
		return null;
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
		return null;
	return {
		row: { ...row, replySourceLogicalId: row.replySourceLogicalId },
		fingerprint,
		attempt,
		ack,
	};
}
