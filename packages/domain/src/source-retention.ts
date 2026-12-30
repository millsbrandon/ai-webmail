import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	manualReviewProofs,
	sourceConsentHeads,
	sourceLearningBlocks,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

const uuid = (value: unknown): value is string =>
	typeof value === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
export function parseSourceLearningBlock(input: unknown) {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		Object.keys(v).some(
			(k) => !["intentId", "operationId", "confirmPermanentBlock"].includes(k),
		) ||
		!uuid(v.intentId) ||
		!uuid(v.operationId) ||
		v.confirmPermanentBlock !== true
	)
		return null;
	return {
		intentId: v.intentId.toLowerCase(),
		operationId: v.operationId.toLowerCase(),
		confirmPermanentBlock: true as const,
	};
}
/** Caller holds the mailbox lock and has already checked current mailbox capability. */
export async function sourceLearningBlocked(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	intentId: string,
) {
	return !!(
		await db
			.select({ operationId: sourceLearningBlocks.operationId })
			.from(sourceLearningBlocks)
			.where(
				and(
					eq(sourceLearningBlocks.organizationId, a.organizationId),
					eq(sourceLearningBlocks.mailboxId, box),
					eq(sourceLearningBlocks.intentId, intentId),
				),
			)
			.limit(1)
	)[0];
}
export const erasedSourceReason = "Source learning erased";
/** Caller holds a mailbox lock and has scoped the source identity. */
export async function sourceErasedAt(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	intentId: string,
) {
	const [row] = await db
		.select({ at: sourceLearningBlocks.erasedAt })
		.from(sourceLearningBlocks)
		.where(
			and(
				eq(sourceLearningBlocks.organizationId, a.organizationId),
				eq(sourceLearningBlocks.mailboxId, box),
				eq(sourceLearningBlocks.intentId, intentId),
			),
		)
		.limit(1);
	return row?.at ?? null;
}
/** A terminal eligibility block. Retained payload erasure is a separate, unfinished operation. */
export async function blockSourceLearning(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) {
	const command = parseSourceLearningBlock(input);
	if (!command || !uuid(box)) return { status: 400 };
	box = box.toLowerCase();
	return await db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await getAccessibleMailbox(tx, a, box, "read")))
			return { status: 404 };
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
		if (!(await getAccessibleMailbox(tx, a, box, "read", true)))
			return { status: 404 };
		const [existing] = await tx
			.select()
			.from(sourceLearningBlocks)
			.where(
				and(
					eq(sourceLearningBlocks.organizationId, a.organizationId),
					eq(sourceLearningBlocks.mailboxId, box),
					eq(sourceLearningBlocks.intentId, command.intentId),
				),
			)
			.limit(1);
		if (existing) {
			if (existing.senderId !== a.userId) return { status: 404 };
			if (existing.operationId !== command.operationId) return { status: 409 };
			return {
				status: 200,
				operationId: existing.operationId,
				intentId: existing.intentId,
				blocked: true as const,
				erased: false as const,
				replayed: true,
			};
		}
		// The manual review proof or retained consent head establishes original sender identity.
		const [proof] = await tx
			.select({ senderId: manualReviewProofs.reviewerId })
			.from(manualReviewProofs)
			.where(
				and(
					eq(manualReviewProofs.organizationId, a.organizationId),
					eq(manualReviewProofs.mailboxId, box),
					eq(manualReviewProofs.intentId, command.intentId),
				),
			)
			.for("share");
		const heads = await tx
			.selectDistinct({ senderId: sourceConsentHeads.senderId })
			.from(sourceConsentHeads)
			.where(
				and(
					eq(sourceConsentHeads.organizationId, a.organizationId),
					eq(sourceConsentHeads.mailboxId, box),
					eq(sourceConsentHeads.intentId, command.intentId),
				),
			)
			.limit(2);
		if (
			(!proof && !heads.length) ||
			(proof && proof.senderId !== a.userId) ||
			heads.some((h) => h.senderId !== a.userId)
		)
			return { status: 404 };
		const collision = await tx
			.select({ operationId: sourceLearningBlocks.operationId })
			.from(sourceLearningBlocks)
			.where(eq(sourceLearningBlocks.operationId, command.operationId))
			.limit(1);
		if (collision.length) return { status: 409 };
		const time = await tx.execute<{ now: Date }>(
			sql`select clock_timestamp() now`,
		);
		const inserted = await tx
			.insert(sourceLearningBlocks)
			.values({
				operationId: command.operationId,
				organizationId: a.organizationId,
				mailboxId: box,
				intentId: command.intentId,
				senderId: a.userId,
				createdAt: new Date(time.rows[0].now),
			})
			.onConflictDoNothing()
			.returning({ operationId: sourceLearningBlocks.operationId });
		if (!inserted.length) return { status: 409 };
		return {
			status: 200,
			operationId: command.operationId,
			intentId: command.intentId,
			blocked: true as const,
			erased: false as const,
			replayed: false,
		};
	});
}
