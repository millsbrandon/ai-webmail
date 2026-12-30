import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	type LearningPolicyConfiguration,
	type LearningPolicyRule,
	learningPolicyRevisions,
	mailboxes,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { recipientLists } from "./mail-recipients";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const instant = (v: unknown): v is string =>
	typeof v === "string" &&
	/^\d{4}-/.test(v) &&
	Number.isFinite(Date.parse(v)) &&
	new Date(v).toISOString() === v;
const ids = (v: unknown): v is string[] =>
	Array.isArray(v) &&
	v.length <= 100 &&
	v.every(uuid) &&
	new Set(v.map((id) => id.toLowerCase())).size === v.length;
export type LearningPolicyCommand = {
	operationId: string;
	expectedVersion: number;
	reason: string;
	configuration: LearningPolicyConfiguration;
};
export function parseLearningPolicyCommand(
	input: unknown,
): LearningPolicyCommand | null {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		!uuid(v.operationId) ||
		!Number.isSafeInteger(v.expectedVersion) ||
		Number(v.expectedVersion) < 0 ||
		typeof v.reason !== "string" ||
		!v.reason.trim() ||
		Buffer.byteLength(v.reason) > 1000 ||
		Array.from(v.reason).some(
			(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
		) ||
		!v.configuration ||
		typeof v.configuration !== "object" ||
		Array.isArray(v.configuration)
	)
		return null;
	const c = v.configuration as Record<string, unknown>;
	if (
		typeof c.enabled !== "boolean" ||
		!ids(c.learnerIds) ||
		!ids(c.reviewerIds) ||
		!instant(c.expiresAt) ||
		!Array.isArray(c.rules) ||
		c.rules.length > 100
	)
		return null;
	const reviewerIds = c.reviewerIds.map((id) => id.toLowerCase());
	const rules: LearningPolicyRule[] = [];
	for (const value of c.rules) {
		if (!value || typeof value !== "object" || Array.isArray(value))
			return null;
		const r = value as Record<string, unknown>;
		if (
			!uuid(r.id) ||
			!["allow", "deny"].includes(r.effect as string) ||
			!["all_customer", "contact", "domain"].includes(r.target as string) ||
			typeof r.value !== "string" ||
			r.value.length > 254 ||
			typeof r.subdomains !== "boolean" ||
			!ids(r.reviewerIds) ||
			!r.reviewerIds.every((id) => reviewerIds.includes(id.toLowerCase())) ||
			!instant(r.expiresAt) ||
			r.expiresAt > c.expiresAt
		)
			return null;
		let canonical = r.value;
		if (r.target === "all_customer") {
			if (r.value !== "" || r.subdomains) return null;
		} else {
			const parsed = recipientLists(
				r.target === "domain" ? `rule@${r.value}` : r.value,
			);
			if (parsed?.envelope.length !== 1) return null;
			canonical =
				r.target === "domain"
					? parsed.envelope[0].split("@")[1]
					: parsed.envelope[0];
			if (r.target === "contact" && r.subdomains) return null;
		}
		if (r.effect === "allow" && !r.reviewerIds.length) return null;
		rules.push({
			id: r.id.toLowerCase(),
			effect: r.effect as "allow" | "deny",
			target: r.target as LearningPolicyRule["target"],
			value: canonical,
			subdomains: r.subdomains,
			reviewerIds: r.reviewerIds.map((id) => id.toLowerCase()).sort(),
			expiresAt: r.expiresAt,
		});
	}
	if (new Set(rules.map((r) => r.id)).size !== rules.length) return null;
	const configuration = {
		enabled: c.enabled,
		learnerIds: c.learnerIds.map((id) => id.toLowerCase()).sort(),
		reviewerIds: reviewerIds.sort(),
		expiresAt: c.expiresAt,
		rules: rules.sort((a, b) => a.id.localeCompare(b.id)),
	};
	if (Buffer.byteLength(JSON.stringify(configuration)) > 49152) return null;
	return {
		operationId: v.operationId.toLowerCase(),
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
		configuration,
	};
}
async function owner(db: WebmailDatabase, actor: MailboxActor) {
	return (
		await db
			.select({ id: organizationMemberships.userId })
			.from(organizationMemberships)
			.where(
				and(
					eq(organizationMemberships.organizationId, actor.organizationId),
					eq(organizationMemberships.userId, actor.userId),
					eq(organizationMemberships.role, "owner"),
				),
			)
			.for("share")
	)[0];
}
async function latest(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
) {
	return (
		await db
			.select()
			.from(learningPolicyRevisions)
			.where(
				and(
					eq(learningPolicyRevisions.organizationId, actor.organizationId),
					eq(learningPolicyRevisions.mailboxId, mailboxId),
				),
			)
			.orderBy(desc(learningPolicyRevisions.version))
			.limit(1)
	)[0];
}
class PolicyConflict extends Error {}
/** Disconnected owner configuration. A successful receipt is not a reusable learning permit. */
export async function changeLearningPolicy(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: unknown,
) {
	const command = parseLearningPolicyCommand(input);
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
			if (
				!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)) ||
				!(await owner(tx, actor))
			)
				return { status: 404 };
			const [receipt] = await tx
				.select()
				.from(learningPolicyRevisions)
				.where(eq(learningPolicyRevisions.id, command.operationId));
			if (receipt)
				return receipt.organizationId === actor.organizationId &&
					receipt.mailboxId === mailboxId &&
					receipt.actorId === actor.userId &&
					receipt.requestHash === requestHash
					? { status: 200, revision: receipt, replayed: true }
					: { status: 409 };
			const current = await latest(tx, actor, mailboxId);
			if ((current?.version ?? 0) !== command.expectedVersion)
				return { status: 409 };
			// Reserve one terminal shutdown revision: capacity can never trap learning on.
			if (
				(current?.version ?? 0) >= 1000 &&
				!(current?.version === 1000 && !command.configuration.enabled)
			)
				return { status: 409 };
			for (const userId of command.configuration.learnerIds)
				if (
					!(await getAccessibleMailbox(
						tx,
						{ organizationId: actor.organizationId, userId },
						mailboxId,
						"read",
						true,
					))
				)
					return { status: 400 };
			for (const userId of command.configuration.reviewerIds)
				if (
					!(await getAccessibleMailbox(
						tx,
						{ organizationId: actor.organizationId, userId },
						mailboxId,
						"send",
						true,
					))
				)
					return { status: 400 };
			const clock = await tx.execute<{ now: Date }>(
				sql`select clock_timestamp() as now`,
			);
			const now = new Date(clock.rows[0].now);
			if (
				Date.parse(command.configuration.expiresAt) <= now.getTime() ||
				Date.parse(command.configuration.expiresAt) >
					now.getTime() + 90 * 86400000 ||
				command.configuration.rules.some(
					(r) => Date.parse(r.expiresAt) <= now.getTime(),
				)
			)
				return { status: 400 };
			const [revision] = await tx
				.insert(learningPolicyRevisions)
				.values({
					id: command.operationId,
					organizationId: actor.organizationId,
					mailboxId,
					version: command.expectedVersion + 1,
					actorId: actor.userId,
					reason: command.reason,
					requestHash,
					configuration: command.configuration,
					createdAt: now,
				})
				.onConflictDoNothing()
				.returning();
			if (!revision) throw new PolicyConflict();
			return { status: 200, revision, replayed: false };
		});
	} catch (error) {
		if (error instanceof PolicyConflict) return { status: 409 };
		throw error;
	}
}
/** Complete bounded configuration snapshot, not a durable authorization token.
 * Future candidate persistence must call inside its transaction and retain locks/version fencing.
 */
export async function loadLearningAuthorization(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
) {
	if (!uuid(mailboxId)) return { status: 400 };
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
			.for("share");
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)))
			return { status: 404 };
		const revision = await latest(tx, actor, mailboxId);
		if (!revision) return { status: 403 };
		const parsed = parseLearningPolicyCommand({
			operationId: revision.id,
			expectedVersion: revision.version - 1,
			reason: revision.reason,
			configuration: revision.configuration,
		});
		if (
			!parsed?.configuration.enabled ||
			!parsed.configuration.learnerIds.includes(actor.userId)
		)
			return { status: 403 };
		const reviewers: string[] = [];
		for (const userId of parsed.configuration.reviewerIds)
			if (
				await getAccessibleMailbox(
					tx,
					{ organizationId: actor.organizationId, userId },
					mailboxId,
					"send",
					true,
				)
			)
				reviewers.push(userId);
		const clock = await tx.execute<{ now: Date }>(
			sql`select clock_timestamp() as now`,
		);
		const now = new Date(clock.rows[0].now);
		// Expired deny rules remain a blocking error, never disappear through filtering.
		if (
			Date.parse(parsed.configuration.expiresAt) <= now.getTime() ||
			parsed.configuration.rules.some(
				(r) => Date.parse(r.expiresAt) <= now.getTime(),
			)
		)
			return { status: 409 };
		return {
			status: 200,
			rulesComplete: true as const,
			policyId: revision.id,
			version: revision.version,
			observedAt: now,
			expiresAt: parsed.configuration.expiresAt,
			rules: parsed.configuration.rules.map((r) => ({
				...r,
				organizationId: actor.organizationId,
				mailboxId,
				active: true,
				reviewerIds: r.reviewerIds.filter((id) => reviewers.includes(id)),
			})),
			grant: {
				id: revision.id,
				organizationId: actor.organizationId,
				mailboxId,
				userId: actor.userId,
				active: true,
				permissions: ["read", "learn"] as Array<"read" | "learn">,
			},
			reviewerIds: reviewers,
		};
	});
}
