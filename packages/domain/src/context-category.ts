import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	contextCategoryDecisions,
	mailboxes,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { readContextEvidence } from "./context-evidence";
import { type LearningCategory, learningCategories } from "./learning-evidence";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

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
export type CategoryCommand = {
	operationId: string;
	contextId: string;
	expectedVersion: number;
	reason: string;
} & (
	| {
			action: "review";
			evidenceDigest: string;
			category: LearningCategory;
			expiresAt: string;
	  }
	| { action: "revoke" }
);
export function parseCategoryCommand(input: unknown): CategoryCommand | null {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		!uuid(v.operationId) ||
		!uuid(v.contextId) ||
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
		contextId: v.contextId.toLowerCase(),
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
	};
	if (v.action === "revoke") return { ...base, action: "revoke" };
	if (
		v.action === "review" &&
		hash(v.evidenceDigest) &&
		learningCategories.includes(v.category as LearningCategory) &&
		instant(v.expiresAt)
	)
		return {
			...base,
			action: "review",
			evidenceDigest: v.evidenceDigest,
			category: v.category as LearningCategory,
			expiresAt: v.expiresAt,
		};
	return null;
}
async function latest(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	contextId: string,
) {
	return (
		await db
			.select()
			.from(contextCategoryDecisions)
			.where(
				and(
					eq(contextCategoryDecisions.organizationId, actor.organizationId),
					eq(contextCategoryDecisions.mailboxId, mailboxId),
					eq(contextCategoryDecisions.contextId, contextId),
				),
			)
			.orderBy(desc(contextCategoryDecisions.version))
			.limit(1)
	)[0];
}
class CategoryConflict extends Error {}
/** Explicit owner classification of observed content; never direction, privacy or learning authority. */
export async function changeContextCategory(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: unknown,
) {
	const command = parseCategoryCommand(input);
	if (!command || !uuid(mailboxId)) return { status: 400 };
	const requestHash = createHash("sha256")
		.update(JSON.stringify(command))
		.digest("hex");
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
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)))
				return { status: 404 };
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
			const [receipt] = await tx
				.select()
				.from(contextCategoryDecisions)
				.where(eq(contextCategoryDecisions.id, command.operationId));
			if (receipt)
				return receipt.organizationId === actor.organizationId &&
					receipt.mailboxId === mailboxId &&
					receipt.actorId === actor.userId &&
					receipt.requestHash === requestHash
					? { status: 200, decision: receipt, replayed: true }
					: { status: 409 };
			const current = await latest(tx, actor, mailboxId, command.contextId);
			if (
				(current?.version ?? 0) !== command.expectedVersion ||
				current?.terminal
			)
				return { status: 409 };
			if (command.action === "revoke" && !current) return { status: 404 };
			const count = await tx.execute<{ n: number }>(
				sql`select count(*)::integer n from ${contextCategoryDecisions} where organization_id=${actor.organizationId} and mailbox_id=${mailboxId}`,
			);
			const atCapacity =
				(current?.version ?? 0) >= 100 || count.rows[0].n >= 1000;
			if (atCapacity && command.action !== "revoke") return { status: 409 };
			const evidence =
				command.action === "review"
					? await readContextEvidence(tx, actor, mailboxId, command.contextId)
					: current;
			if (
				!evidence?.evidenceDigest ||
				!evidence.sourceHash ||
				evidence.sourceSize === undefined
			)
				return { status: 409 };
			if (
				command.action === "review" &&
				evidence.evidenceDigest !== command.evidenceDigest
			)
				return { status: 409 };
			const clock = await tx.execute<{ now: Date }>(
				sql`select clock_timestamp() as now`,
			);
			const now = new Date(clock.rows[0].now);
			if (
				command.action === "review" &&
				(Date.parse(command.expiresAt) <= now.getTime() ||
					Date.parse(command.expiresAt) > now.getTime() + 90 * 86400000)
			)
				return { status: 400 };
			const [decision] = await tx
				.insert(contextCategoryDecisions)
				.values({
					id: command.operationId,
					organizationId: actor.organizationId,
					mailboxId,
					contextId: command.contextId,
					version: command.expectedVersion + 1,
					actorId: actor.userId,
					requestHash,
					reason: command.reason,
					status: command.action === "review" ? "active" : "revoked",
					category:
						command.action === "review" ? command.category : "uncertain",
					terminal: atCapacity,
					evidenceFormat: 1,
					evidenceDigest: evidence.evidenceDigest,
					sourceHash: evidence.sourceHash,
					sourceSize: evidence.sourceSize,
					createdAt: now,
					expiresAt:
						command.action === "review"
							? new Date(command.expiresAt)
							: (current?.expiresAt ?? now),
				})
				.onConflictDoNothing()
				.returning();
			if (!decision) throw new CategoryConflict();
			return { status: 200, decision, replayed: false };
		});
	} catch (error) {
		if (error instanceof CategoryConflict) return { status: 409 };
		throw error;
	}
}
/** Only this exact category decision is complete; caller must assemble other eligibility proofs. */
export async function loadContextCategory(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	contextId: string,
) {
	if (!uuid(mailboxId) || !uuid(contextId)) return { status: 400 };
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
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)))
			return { status: 404 };
		const decision = await latest(tx, actor, mailboxId, contextId);
		if (decision?.status !== "active") return { status: 409 };
		const evidence = await readContextEvidence(tx, actor, mailboxId, contextId);
		if (
			evidence.status !== 200 ||
			evidence.evidenceFormat !== decision.evidenceFormat ||
			evidence.evidenceDigest !== decision.evidenceDigest ||
			evidence.sourceHash !== decision.sourceHash ||
			evidence.sourceSize !== decision.sourceSize
		)
			return { status: 409 };
		const clock = await tx.execute<{ now: Date }>(
			sql`select clock_timestamp() as now`,
		);
		const now = new Date(clock.rows[0].now);
		if (decision.expiresAt <= now || decision.createdAt > now)
			return { status: 409 };
		return {
			status: 200,
			categoryComplete: true as const,
			decisionId: decision.id,
			decisionVersion: decision.version,
			contextId: decision.contextId,
			evidenceFormat: decision.evidenceFormat,
			evidenceDigest: decision.evidenceDigest,
			category: decision.category,
			authority: "explicit_owner_review" as const,
			actorId: decision.actorId,
			expiresAt: decision.expiresAt,
			observedAt: now,
		};
	});
}
