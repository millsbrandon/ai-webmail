import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	learningObservationReceipts,
	learningObservations,
	mailboxes,
	mailMessages,
	type ObservationMetadata,
	outbox,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
export type ObservationRequest = {
	id: string;
	sourceType: "observed_message" | "outbox_snapshot";
	sourceId: string;
};
class ObservationConflict extends Error {}
/** Disconnected evidence only. No classification, learning, promotion, network or send side effects. */
export async function recordLearningObservation(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	request: ObservationRequest,
) {
	if (
		!request ||
		!uuid(mailboxId) ||
		!uuid(request.id) ||
		!uuid(request.sourceId) ||
		!["observed_message", "outbox_snapshot"].includes(request.sourceType)
	)
		return { status: 400 };
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			await tx.execute(sql`set local timezone='UTC'`);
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
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)))
				return { status: 404 };
			const [receipt] = await tx
				.select()
				.from(learningObservationReceipts)
				.where(eq(learningObservationReceipts.id, request.id));
			if (receipt) {
				if (
					receipt.organizationId !== actor.organizationId ||
					receipt.mailboxId !== mailboxId ||
					receipt.actorId !== actor.userId ||
					receipt.sourceType !== request.sourceType ||
					receipt.sourceId !== request.sourceId
				)
					return { status: 409 };
				const [saved] = await tx
					.select()
					.from(learningObservations)
					.where(
						and(
							eq(learningObservations.organizationId, actor.organizationId),
							eq(learningObservations.mailboxId, mailboxId),
							eq(learningObservations.id, receipt.observationId),
						),
					);
				if (
					!saved ||
					(saved.sourceType === "outbox_snapshot" &&
						saved.sourceOwnerId !== actor.userId)
				)
					return { status: 404 };
				return { status: 200, observation: saved, replayed: true };
			}
			let snapshotDigest: string,
				sourceOwnerId: string | null = null,
				metadata: ObservationMetadata;
			const unknowns = {
				humanReviewVerified: false as const,
				senderIdentityVerified: false as const,
				acceptedAt: null,
				directionVerified: false as const,
			};
			if (request.sourceType === "observed_message") {
				const [row] = await tx
					.select({
						digest: sql<
							string | null
						>`case when octet_length(${mailMessages.flags}::text)<=16384 and octet_length(jsonb_build_array(${mailMessages.path},${mailMessages.flags},${mailMessages.importReason})::text)<=32768 then encode(sha256(convert_to(jsonb_build_array(1,'observed_message',${mailMessages.id},${mailMessages.path},${mailMessages.uidValidity},${mailMessages.uid},${mailMessages.contentHash},${mailMessages.size},${mailMessages.flags},${mailMessages.importReason},${mailMessages.receivedAt},${mailMessages.truncated},${mailMessages.attachmentCount})::text,'UTF8')),'hex') else null end`,
						hash: mailMessages.contentHash,
						size: mailMessages.size,
						attachmentCount: mailMessages.attachmentCount,
						truncated: mailMessages.truncated,
						receivedAt: mailMessages.receivedAt,
					})
					.from(mailMessages)
					.where(
						and(
							eq(mailMessages.organizationId, actor.organizationId),
							eq(mailMessages.mailboxId, mailboxId),
							eq(mailMessages.id, request.sourceId),
						),
					)
					.for("share");
				if (!row) return { status: 404 };
				// Raw MIME hash is the content identity; never decode or recopy cached attachment bytes.
				if (
					!row.digest ||
					!row.hash ||
					!/^[a-f0-9]{64}$/.test(row.hash) ||
					row.size < 0 ||
					row.size > 50 * 1024 * 1024 ||
					row.attachmentCount < 0 ||
					row.attachmentCount > 1000
				)
					return { status: 422 };
				snapshotDigest = row.digest;
				metadata = {
					...unknowns,
					sourceState: "observed",
					attachmentCount: row.attachmentCount,
					acceptedCount: null,
					rejectedCount: null,
					sourceCreatedAt: row.receivedAt.toISOString(),
					submissionStartedAt: null,
					cachedContentComplete: !row.truncated,
				};
			} else {
				const where = and(
					eq(outbox.organizationId, actor.organizationId),
					eq(outbox.mailboxId, mailboxId),
					eq(outbox.id, request.sourceId),
					eq(outbox.userId, actor.userId),
				);
				// Bound stored text/base64 before hashing; no attachment bytes leave PostgreSQL.
				const [bounds] = await tx
					.select({
						bodyBytes: sql<number>`octet_length(${outbox.body})`,
						metadataBytes: sql<number>`octet_length(jsonb_build_array(${outbox.recipient},${outbox.cc},${outbox.bcc},${outbox.subject},${outbox.replyHeaders},${outbox.deliveryResult},${outbox.followupCondition},${outbox.followupReason})::text)`,
						attachmentCount: sql<number>`case when jsonb_typeof(${outbox.attachments})='array' then jsonb_array_length(${outbox.attachments}) else 1000000 end`,
						attachmentBytes: sql<number>`octet_length(${outbox.attachments}::text)`,
					})
					.from(outbox)
					.where(where)
					.for("share");
				if (!bounds) return { status: 404 };
				if (
					bounds.bodyBytes > 400000 ||
					bounds.metadataBytes > 256 * 1024 ||
					bounds.attachmentCount > 20 ||
					bounds.attachmentBytes > 36 * 1024 * 1024
				)
					return { status: 422 };
				const [row] = await tx
					.select({
						digest: sql<string>`encode(sha256(convert_to(jsonb_build_array(1,'outbox_snapshot',${outbox.id},${outbox.userId},${outbox.recipient},${outbox.cc},${outbox.bcc},${outbox.subject},${outbox.body},${outbox.attachments},${outbox.replyHeaders},${outbox.replySourceLogicalId},${outbox.state},${outbox.deliveryResult},${outbox.followupCondition},${outbox.followupReason},${outbox.scheduledAt},${outbox.submissionStartedAt},${outbox.createdAt})::text,'UTF8')),'hex')`,
						state: outbox.state,
						createdAt: outbox.createdAt,
						submissionStartedAt: outbox.submissionStartedAt,
						acceptedCount: sql<
							number | null
						>`case when jsonb_typeof(${outbox.deliveryResult}->'accepted')='array' then jsonb_array_length(${outbox.deliveryResult}->'accepted') else null end`,
						rejectedCount: sql<
							number | null
						>`case when jsonb_typeof(${outbox.deliveryResult}->'rejected')='array' then jsonb_array_length(${outbox.deliveryResult}->'rejected') else null end`,
					})
					.from(outbox)
					.where(where);
				if (!row) return { status: 404 };
				snapshotDigest = row.digest;
				sourceOwnerId = actor.userId;
				metadata = {
					...unknowns,
					sourceState: row.state,
					attachmentCount: bounds.attachmentCount,
					acceptedCount: row.acceptedCount,
					rejectedCount: row.rejectedCount,
					sourceCreatedAt: row.createdAt.toISOString(),
					submissionStartedAt: row.submissionStartedAt?.toISOString() ?? null,
					cachedContentComplete: null,
				};
			}
			const scope = { organizationId: actor.organizationId, mailboxId };
			const [count] = await tx
				.select({ n: sql<number>`count(*)::int` })
				.from(learningObservationReceipts)
				.where(
					and(
						eq(
							learningObservationReceipts.organizationId,
							actor.organizationId,
						),
						eq(learningObservationReceipts.mailboxId, mailboxId),
					),
				);
			if (count.n >= 10000) return { status: 422 };
			let [observation] = await tx
				.select()
				.from(learningObservations)
				.where(
					and(
						eq(learningObservations.organizationId, actor.organizationId),
						eq(learningObservations.mailboxId, mailboxId),
						eq(learningObservations.sourceType, request.sourceType),
						eq(learningObservations.sourceId, request.sourceId),
						eq(learningObservations.digestVersion, 1),
						eq(learningObservations.snapshotDigest, snapshotDigest),
					),
				);
			if (!observation) {
				[observation] = await tx
					.insert(learningObservations)
					.values({
						...scope,
						id: randomUUID(),
						sourceType: request.sourceType,
						sourceId: request.sourceId,
						sourceOwnerId,
						snapshotDigest,
						metadata,
						observedBy: actor.userId,
						observedAt: sql`clock_timestamp()`,
					})
					.returning();
			}
			const inserted = await tx
				.insert(learningObservationReceipts)
				.values({
					...scope,
					id: request.id,
					actorId: actor.userId,
					sourceType: request.sourceType,
					sourceId: request.sourceId,
					observationId: observation.id,
					createdAt: sql`clock_timestamp()`,
				})
				.onConflictDoNothing()
				.returning({ id: learningObservationReceipts.id });
			if (!inserted.length) throw new ObservationConflict();
			return { status: 200, observation, replayed: false };
		});
	} catch (error) {
		if (error instanceof ObservationConflict) return { status: 409 };
		throw error;
	}
}
