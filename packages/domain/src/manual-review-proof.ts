import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	authSessions,
	mailboxes,
	manualReviewProofs,
	outbox,
} from "@ai-webmail/db/schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type LearningPayload, learningFingerprint } from "./learning-evidence";
import { validAttachments } from "./mail-draft";
import { validOutgoingReply } from "./mail-reply";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
/** Derive byte identities from validated stored attachments, never caller-supplied hashes. */
export function manualIntentFingerprint(
	row: Pick<
		typeof outbox.$inferSelect,
		| "recipient"
		| "cc"
		| "bcc"
		| "subject"
		| "body"
		| "attachments"
		| "replyHeaders"
		| "replySourceLogicalId"
	>,
	sender: string,
) {
	if (
		!validAttachments(row.attachments) ||
		!validOutgoingReply(row.replyHeaders)
	)
		return null;
	const payload: LearningPayload = {
		sender,
		recipient: row.recipient,
		cc: row.cc,
		bcc: row.bcc,
		subject: row.subject,
		body: row.body,
		reply:
			row.replyHeaders || row.replySourceLogicalId
				? {
						sourceLogicalId: row.replySourceLogicalId,
						inReplyTo: row.replyHeaders?.inReplyTo ?? "",
						references: row.replyHeaders?.references ?? [],
					}
				: null,
		attachments: row.attachments.map((a) => ({
			name: a.name,
			type: a.type,
			size: a.size,
			sha256: createHash("sha256")
				.update(Buffer.from(a.data, "base64"))
				.digest("hex"),
		})),
	};
	const fingerprint = learningFingerprint(payload);
	return fingerprint ? { ...fingerprint, payload } : null;
}
export type NewManualIntent = Pick<
	typeof outbox.$inferSelect,
	| "id"
	| "recipient"
	| "cc"
	| "bcc"
	| "subject"
	| "body"
	| "attachments"
	| "replyHeaders"
	| "replySourceLogicalId"
>;
class ReviewProofConflict extends Error {}
class ReviewSessionExpired extends Error {}
/**
 * Disconnected internal constructor for immediate manual intents only. Owns the
 * actual INSERT and proof atomically; never backfills an existing outbox row.
 * Saved-draft/lease/schedule/conditional gates remain the caller's integration
 * responsibility. No existing route or worker calls this constructor yet.
 */
export async function createManuallyReviewedIntent(
	db: WebmailDatabase,
	actor: MailboxActor,
	sessionId: string,
	mailboxId: string,
	input: NewManualIntent,
	expectedDigest: string,
) {
	if (
		!input ||
		!uuid(sessionId) ||
		!uuid(mailboxId) ||
		!uuid(input.id) ||
		typeof expectedDigest !== "string" ||
		!/^[a-f0-9]{64}$/.test(expectedDigest) ||
		!Array.isArray(input.attachments) ||
		input.attachments.length > 20 ||
		!validOutgoingReply(input.replyHeaders) ||
		(input.replySourceLogicalId !== null && !uuid(input.replySourceLogicalId))
	)
		return { status: 400 };
	// Copy the reviewed request before awaits; caller mutations cannot change the insert.
	const content: NewManualIntent = {
		id: input.id,
		recipient: input.recipient,
		cc: input.cc,
		bcc: input.bcc,
		subject: input.subject,
		body: input.body,
		attachments: input.attachments.map((a) => ({ ...a })),
		replyHeaders: input.replyHeaders
			? {
					inReplyTo: input.replyHeaders.inReplyTo,
					references: [...input.replyHeaders.references],
				}
			: null,
		replySourceLogicalId: input.replySourceLogicalId,
	};
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "send")))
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
				.for("share");
			const box = await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				"send",
				true,
			);
			if (!box) return { status: 404 };
			const [session] = await tx
				.select({
					id: authSessions.id,
					idleExpiresAt: authSessions.idleExpiresAt,
					absoluteExpiresAt: authSessions.absoluteExpiresAt,
				})
				.from(authSessions)
				.where(
					and(
						eq(authSessions.id, sessionId),
						eq(authSessions.userId, actor.userId),
						isNull(authSessions.revokedAt),
						sql`${authSessions.idleExpiresAt}>clock_timestamp()`,
						sql`${authSessions.absoluteExpiresAt}>clock_timestamp()`,
					),
				)
				.for("share");
			if (!session) return { status: 404 };
			const [proof] = await tx
				.select()
				.from(manualReviewProofs)
				.where(eq(manualReviewProofs.intentId, content.id));
			if (
				proof &&
				(proof.organizationId !== actor.organizationId ||
					proof.mailboxId !== mailboxId ||
					proof.reviewerId !== actor.userId)
			)
				return { status: 404 };
			const fingerprint = manualIntentFingerprint(
				content,
				proof?.sender ?? box.address,
			);
			if (!fingerprint || fingerprint.digest !== expectedDigest)
				return { status: 409 };
			if (proof)
				return proof.sessionId === sessionId &&
					proof.payloadDigest === expectedDigest
					? { status: 200, proof, replayed: true }
					: { status: 409 };
			const inserted = await tx
				.insert(outbox)
				.values({
					...content,
					organizationId: actor.organizationId,
					mailboxId,
					userId: actor.userId,
					state: "queued",
					createdAt: sql`clock_timestamp()`,
				})
				.onConflictDoNothing()
				.returning({ id: outbox.id });
			if (!inserted.length) {
				// A concurrent constructor may have committed both records while INSERT waited.
				const [concurrent] = await tx
					.select()
					.from(manualReviewProofs)
					.where(
						and(
							eq(manualReviewProofs.organizationId, actor.organizationId),
							eq(manualReviewProofs.mailboxId, mailboxId),
							eq(manualReviewProofs.intentId, content.id),
						),
					);
				return concurrent &&
					concurrent.reviewerId === actor.userId &&
					concurrent.sessionId === sessionId &&
					concurrent.payloadDigest === expectedDigest
					? { status: 200, proof: concurrent, replayed: true }
					: { status: 409 };
			}
			// INSERT may wait on another transaction; timestamp/recheck after it succeeds.
			const clock = await tx.execute<{ now: Date }>(
				sql`select clock_timestamp() as now`,
			);
			const reviewedAt = new Date(clock.rows[0].now);
			if (
				reviewedAt >= session.idleExpiresAt ||
				reviewedAt >= session.absoluteExpiresAt
			)
				throw new ReviewSessionExpired();
			// Begin the undo window after contention, only for the row inserted here.
			await tx
				.update(outbox)
				.set({ createdAt: reviewedAt })
				.where(eq(outbox.id, content.id));
			const [saved] = await tx
				.insert(manualReviewProofs)
				.values({
					intentId: content.id,
					organizationId: actor.organizationId,
					mailboxId,
					reviewerId: actor.userId,
					sessionId,
					sender: box.address,
					payloadDigest: fingerprint.digest,
					envelope: fingerprint.envelope,
					reviewedAt,
					expiresAt: new Date(reviewedAt.getTime() + 90 * 86400000),
				})
				.onConflictDoNothing()
				.returning();
			if (!saved) throw new ReviewProofConflict();
			return { status: 200, proof: saved, replayed: false };
		});
	} catch (error) {
		if (error instanceof ReviewSessionExpired) return { status: 404 };
		if (error instanceof ReviewProofConflict) return { status: 409 };
		throw error;
	}
}
