import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import * as schema from "@ai-webmail/db/schema";
import { recipientLists } from "@ai-webmail/domain/mail-recipients";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { manualIntentFingerprint } from "@ai-webmail/domain/manual-review-proof";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { createTransport } from "nodemailer";
import { Pool } from "pg";
import type { PollAccount } from "./live-poll";

const {
	mailboxConnections,
	mailboxes,
	manualReviewProofs,
	outbox,
	reviewedSubmissionAttempts,
	submissionAcknowledgements,
} = schema;

const uuid = (x: unknown): x is string =>
	typeof x === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(x);
const digest = (raw: Buffer) => createHash("sha256").update(raw).digest("hex");
/** Disconnected immediate-manual claim. Returned bytes exist only for the winning new attempt. */
export async function prepareReviewedSubmission(
	pool: Pool,
	suppliedAccount: PollAccount,
	intentId: string,
) {
	// A transaction/savepoint cannot return bytes before a durable root commit.
	if (!(pool instanceof Pool)) return { status: 400 } as const;
	const db = drizzle(pool, { schema });
	const account = { ...suppliedAccount };
	if (
		!uuid(intentId) ||
		!uuid(account.organizationId) ||
		!uuid(account.mailboxId) ||
		!account.credential
	)
		return { status: 404 } as const;
	const scope = {
		organizationId: account.organizationId,
		mailboxId: account.mailboxId,
	};
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, scope.organizationId),
					eq(mailboxes.id, scope.mailboxId),
				),
			)
			.for("update");
		const [row] = await tx
			.select()
			.from(outbox)
			.where(
				and(
					eq(outbox.organizationId, scope.organizationId),
					eq(outbox.mailboxId, scope.mailboxId),
					eq(outbox.id, intentId),
				),
			)
			.for("update");
		if (!row) return { status: 404 } as const;
		const box = await getAccessibleMailbox(
			tx,
			{ organizationId: scope.organizationId, userId: row.userId },
			scope.mailboxId,
			"send",
			true,
		);
		if (!box || box.address !== account.user) return { status: 404 } as const;
		const [binding] = await tx
			.select({ credential: mailboxConnections.credential })
			.from(mailboxConnections)
			.where(
				and(
					eq(mailboxConnections.organizationId, scope.organizationId),
					eq(mailboxConnections.mailboxId, scope.mailboxId),
				),
			)
			.for("share");
		if (binding?.credential !== account.credential)
			return { status: 404 } as const;
		const [existing] = await tx
			.select({ id: reviewedSubmissionAttempts.id })
			.from(reviewedSubmissionAttempts)
			.where(eq(reviewedSubmissionAttempts.intentId, intentId));
		if (existing) return { status: 409 } as const;
		if (
			row.state !== "queued" ||
			row.scheduledAt !== null ||
			row.followupCondition !== null ||
			row.submissionStartedAt !== null
		)
			return { status: 409 } as const;
		const [review] = await tx
			.select()
			.from(manualReviewProofs)
			.where(
				and(
					eq(manualReviewProofs.organizationId, scope.organizationId),
					eq(manualReviewProofs.mailboxId, scope.mailboxId),
					eq(manualReviewProofs.intentId, intentId),
				),
			)
			.for("share");
		if (
			!review ||
			review.revokedAt ||
			review.reviewerId !== row.userId ||
			review.sender !== account.user
		)
			return { status: 409 } as const;
		// Cheap eligibility check before rendering, followed by a final post-render check.
		const initialClock = await tx.execute<{ now: Date }>(
			sql`select clock_timestamp() as now`,
		);
		const initialNow = new Date(initialClock.rows[0].now);
		if (
			review.reviewedAt > initialNow ||
			review.expiresAt <= initialNow ||
			row.createdAt.getTime() + 10000 > initialNow.getTime()
		)
			return { status: 409 } as const;
		const fingerprint = manualIntentFingerprint(row, account.user);
		if (
			!fingerprint ||
			fingerprint.digest !== review.payloadDigest ||
			JSON.stringify(fingerprint.envelope) !== JSON.stringify(review.envelope)
		)
			return { status: 409 } as const;
		const recipients = recipientLists(row.recipient, row.cc, row.bcc);
		if (!recipients) return { status: 409 } as const;
		const composer = createTransport({
			streamTransport: true,
			buffer: true,
			disableFileAccess: true,
			disableUrlAccess: true,
		});
		let raw: Buffer;
		try {
			const message = await composer.sendMail({
				from: account.user,
				to: recipients.to,
				cc: recipients.cc,
				subject: row.subject,
				text: row.body,
				messageId: `<${row.id}@${account.user.split("@")[1]}>`,
				...(row.replyHeaders
					? {
							inReplyTo: `<${row.replyHeaders.inReplyTo}>`,
							references: row.replyHeaders.references
								.map((r) => `<${r}>`)
								.join(" "),
						}
					: {}),
				attachments: row.attachments.map((a) => ({
					filename: a.name,
					contentType: a.type,
					content: Buffer.from(a.data, "base64"),
				})),
			});
			raw = message.message as Buffer;
		} finally {
			composer.close();
		}
		if (!Buffer.isBuffer(raw) || raw.length > 50 * 1024 * 1024)
			return { status: 409 } as const;
		const clock = await tx.execute<{ now: Date }>(
			sql`select clock_timestamp() as now`,
		);
		const now = new Date(clock.rows[0].now);
		if (
			review.reviewedAt > now ||
			review.expiresAt <= now ||
			row.createdAt.getTime() + 10000 > now.getTime()
		)
			return { status: 409 } as const;
		const [attempt] = await tx
			.insert(reviewedSubmissionAttempts)
			.values({
				...scope,
				id: randomUUID(),
				intentId,
				payloadDigest: fingerprint.digest,
				mimeDigest: digest(raw),
				sender: account.user,
				envelope: fingerprint.envelope,
				preparedAt: now,
			})
			.returning();
		await tx
			.update(outbox)
			.set({ state: "submitting", submissionStartedAt: now })
			.where(eq(outbox.id, intentId));
		return { status: 200, attempt, raw } as const;
	});
}

/** Exact adapter envelope coverage; malformed/ambiguous results are never upgraded. */
export function acknowledgementPartition(
	envelope: readonly string[],
	accepted: unknown,
	rejected: unknown,
) {
	if (
		!Array.isArray(accepted) ||
		!Array.isArray(rejected) ||
		envelope.length < 1 ||
		envelope.length > 50 ||
		accepted.length + rejected.length !== envelope.length ||
		new Set(envelope).size !== envelope.length
	)
		return null;
	const combined = [...accepted, ...rejected];
	if (
		combined.some((x) => typeof x !== "string" || !envelope.includes(x)) ||
		new Set(combined).size !== envelope.length
	)
		return null;
	return {
		state:
			accepted.length === envelope.length
				? "accepted"
				: accepted.length === 0
					? "rejected"
					: "partial",
		accepted: envelope.filter((x) => accepted.includes(x)),
		rejected: envelope.filter((x) => rejected.includes(x)),
	} as {
		state: "accepted" | "partial" | "rejected";
		accepted: string[];
		rejected: string[];
	};
}
export type AdapterAcknowledgement = {
	organizationId: string;
	mailboxId: string;
	attemptId: string;
	sender: string;
	envelope: string[];
	raw: Buffer;
	accepted: unknown;
	rejected: unknown;
	observedAt: Date;
};
/** Internal adapter-only past evidence. Never a send authorization or retry mechanism. */
export async function recordSubmissionAcknowledgement(
	db: WebmailDatabase,
	input: AdapterAcknowledgement,
) {
	if (
		!uuid(input?.organizationId) ||
		!uuid(input?.mailboxId) ||
		!uuid(input?.attemptId) ||
		!Buffer.isBuffer(input.raw) ||
		input.raw.length > 50 * 1024 * 1024 ||
		!Array.isArray(input.envelope) ||
		input.envelope.length > 50 ||
		!(input.observedAt instanceof Date) ||
		!Number.isFinite(input.observedAt.getTime())
	)
		return { status: 400 } as const;
	const partition = acknowledgementPartition(
		input.envelope,
		input.accepted,
		input.rejected,
	);
	if (!partition) return { status: 400 } as const;
	const scope = {
			organizationId: input.organizationId,
			mailboxId: input.mailboxId,
		},
		attemptId = input.attemptId,
		sender = input.sender,
		envelope = [...input.envelope],
		mimeDigest = digest(input.raw),
		observedAt = new Date(input.observedAt);
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		const [attempt] = await tx
			.select()
			.from(reviewedSubmissionAttempts)
			.where(
				and(
					eq(reviewedSubmissionAttempts.organizationId, scope.organizationId),
					eq(reviewedSubmissionAttempts.mailboxId, scope.mailboxId),
					eq(reviewedSubmissionAttempts.id, attemptId),
				),
			)
			.for("update");
		if (!attempt) return { status: 404 } as const;
		if (
			attempt.sender !== sender ||
			attempt.mimeDigest !== mimeDigest ||
			JSON.stringify(attempt.envelope) !== JSON.stringify(envelope) ||
			observedAt < attempt.preparedAt
		)
			return { status: 409 } as const;
		const clock = await tx.execute<{ now: Date }>(
			sql`select clock_timestamp() as now`,
		);
		const recordedAt = new Date(clock.rows[0].now);
		if (observedAt > recordedAt) return { status: 409 } as const;
		const [existing] = await tx
			.select()
			.from(submissionAcknowledgements)
			.where(eq(submissionAcknowledgements.attemptId, attemptId));
		if (existing)
			return existing.state === partition.state &&
				existing.observedAt.getTime() === observedAt.getTime() &&
				JSON.stringify(existing.accepted) ===
					JSON.stringify(partition.accepted) &&
				JSON.stringify(existing.rejected) === JSON.stringify(partition.rejected)
				? ({ status: 200, acknowledgement: existing, replayed: true } as const)
				: ({ status: 409 } as const);
		const [acknowledgement] = await tx
			.insert(submissionAcknowledgements)
			.values({ ...scope, attemptId, ...partition, observedAt, recordedAt })
			.returning();
		return { status: 200, acknowledgement, replayed: false } as const;
	});
}
