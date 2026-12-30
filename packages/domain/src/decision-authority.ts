import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	decisionAuthorityRevisions,
	mailboxes,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { loadLearningAuthorization } from "./learning-authorization";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import { type PriceQualifiers, validPriceQualifiers } from "./price-qualifiers";
export type DecisionScope = PriceQualifiers & {
	venueId: string;
	audience: string;
	subject: string;
	unit: string;
	conditionKind: "default" | "event" | "override";
};
export type DecisionConfiguration = {
	scope: DecisionScope;
	timezone: string;
	cutoffMinute: number;
	approverIds: string[];
	sourceReviewerIds: string[];
	expiresAt: string;
};
const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const hash = (v: unknown): v is string =>
	typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
const object = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);
const key = (v: unknown): v is string =>
	typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v);
const instant = (v: unknown): v is string =>
	typeof v === "string" &&
	Number.isFinite(Date.parse(v)) &&
	new Date(v).toISOString() === v;
const ids = (v: unknown): v is string[] =>
	Array.isArray(v) &&
	v.length > 0 &&
	v.length <= 100 &&
	v.every(uuid) &&
	new Set(v.map((x) => x.toLowerCase())).size === v.length;
export function parseDecisionScope(v: unknown): DecisionScope | null {
	if (
		!object(v) ||
		!key(v.venueId) ||
		!key(v.audience) ||
		!key(v.subject) ||
		typeof v.unit !== "string" ||
		!/^[a-z][a-z0-9_-]{0,31}$/.test(v.unit) ||
		!["default", "event", "override"].includes(v.conditionKind as string) ||
		!validPriceQualifiers(v as unknown as PriceQualifiers)
	)
		return null;
	return {
		venueId: v.venueId,
		audience: v.audience,
		subject: v.subject,
		unit: v.unit,
		currency: v.currency as string,
		currencyMinorDigits: v.currencyMinorDigits as number,
		tax: v.tax as PriceQualifiers["tax"],
		minimumQuantity: v.minimumQuantity as number,
		conditionKind: v.conditionKind as DecisionScope["conditionKind"],
	};
}
export function decisionScopeDigest(scope: DecisionScope) {
	return digest(
		JSON.stringify([
			scope.venueId,
			scope.audience,
			scope.subject,
			scope.unit,
			scope.currency,
			scope.currencyMinorDigits,
			scope.tax,
			scope.minimumQuantity,
			scope.conditionKind,
		]),
	);
}
export function parseDecisionConfiguration(
	v: unknown,
): DecisionConfiguration | null {
	if (!object(v)) return null;
	const scope = parseDecisionScope(v.scope);
	if (
		!scope ||
		typeof v.timezone !== "string" ||
		v.timezone.length > 100 ||
		!/^(?:UTC|[A-Za-z_]+\/[A-Za-z0-9_+/-]+)$/.test(v.timezone) ||
		!Number.isSafeInteger(v.cutoffMinute) ||
		Number(v.cutoffMinute) < 0 ||
		Number(v.cutoffMinute) >= 1440 ||
		!ids(v.approverIds) ||
		!ids(v.sourceReviewerIds) ||
		!instant(v.expiresAt)
	)
		return null;
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: v.timezone }).format(0);
	} catch {
		return null;
	}
	const configuration = {
		scope,
		timezone: v.timezone,
		cutoffMinute: Number(v.cutoffMinute),
		approverIds: v.approverIds.map((x) => x.toLowerCase()).sort(),
		sourceReviewerIds: v.sourceReviewerIds.map((x) => x.toLowerCase()).sort(),
		expiresAt: v.expiresAt,
	};
	return Buffer.byteLength(JSON.stringify(configuration)) <= 12000
		? configuration
		: null;
}
export function parseDecisionAuthorityCommand(v: unknown) {
	if (
		!object(v) ||
		!uuid(v.operationId) ||
		!Number.isSafeInteger(v.expectedVersion) ||
		Number(v.expectedVersion) < 0 ||
		typeof v.reason !== "string" ||
		!v.reason.trim() ||
		Buffer.byteLength(v.reason) > 1000 ||
		Buffer.from(v.reason).toString("utf8") !== v.reason ||
		Array.from(v.reason).some(
			(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
		)
	)
		return null;
	const base = {
		operationId: v.operationId.toLowerCase(),
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
	};
	if (v.action === "disable" && hash(v.scopeDigest))
		return { ...base, action: "disable" as const, scopeDigest: v.scopeDigest };
	const configuration = parseDecisionConfiguration(v.configuration);
	if (v.action !== "replace" || !configuration) return null;
	return {
		...base,
		action: "replace" as const,
		scopeDigest: decisionScopeDigest(configuration.scope),
		configuration,
	};
}
async function isOwner(tx: WebmailDatabase, actor: MailboxActor) {
	return !!(
		await tx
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
async function lockOwner(
	tx: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
) {
	if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read"))) return false;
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
	return (
		!!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)) &&
		(await isOwner(tx, actor))
	);
}
async function latest(
	tx: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	scopeDigest: string,
) {
	return (
		await tx
			.select()
			.from(decisionAuthorityRevisions)
			.where(
				and(
					eq(decisionAuthorityRevisions.organizationId, actor.organizationId),
					eq(decisionAuthorityRevisions.mailboxId, mailboxId),
					eq(decisionAuthorityRevisions.scopeDigest, scopeDigest),
				),
			)
			.orderBy(desc(decisionAuthorityRevisions.version))
			.limit(1)
	)[0];
}
async function now(tx: WebmailDatabase) {
	const r = await tx.execute<{ now: Date }>(
		sql`select clock_timestamp() as now`,
	);
	return new Date(r.rows[0].now);
}
class AuthorityConflict extends Error {}
/** Owner administration is distinct from the explicit approver/source sets. No facts are approved by configuration. */
export async function changeDecisionAuthority(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: unknown,
) {
	const command = parseDecisionAuthorityCommand(input);
	if (!command || !uuid(mailboxId)) return { status: 400 };
	const requestHash = digest(JSON.stringify(command));
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await lockOwner(tx, actor, mailboxId))) return { status: 404 };
			const [receipt] = await tx
				.select()
				.from(decisionAuthorityRevisions)
				.where(eq(decisionAuthorityRevisions.id, command.operationId));
			if (receipt)
				return receipt.organizationId === actor.organizationId &&
					receipt.mailboxId === mailboxId &&
					receipt.actorId === actor.userId &&
					receipt.requestHash === requestHash
					? {
							status: 200,
							revisionId: receipt.id,
							version: receipt.version,
							scopeDigest: receipt.scopeDigest,
							replayed: true,
						}
					: { status: 409 };
			const current = await latest(tx, actor, mailboxId, command.scopeDigest);
			if (
				(current?.version ?? 0) !== command.expectedVersion ||
				current?.terminal
			)
				return { status: 409 };
			if (command.action === "disable" && !current) return { status: 404 };
			const count = await tx.execute<{ n: number }>(
				sql`select count(*)::int n from ${decisionAuthorityRevisions} where organization_id=${actor.organizationId} and mailbox_id=${mailboxId}`,
			);
			const atCapacity =
				(current?.version ?? 0) >= 100 || count.rows[0].n >= 1000;
			if (atCapacity && command.action !== "disable") return { status: 409 };
			const configuration =
				command.action === "replace"
					? command.configuration
					: current?.configuration;
			let expiration: Date | null = null;
			if (command.action === "replace") {
				for (const userId of command.configuration.approverIds) {
					const target = { organizationId: actor.organizationId, userId };
					if (
						!(await getAccessibleMailbox(
							tx,
							target,
							mailboxId,
							"read",
							true,
						)) ||
						!(await isOwner(tx, target))
					)
						return { status: 400 };
				}
				for (const userId of command.configuration.sourceReviewerIds) {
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
				}
				expiration = new Date(command.configuration.expiresAt);
				const at = await now(tx);
				if (
					expiration <= at ||
					expiration.getTime() > at.getTime() + 90 * 86400000
				)
					return { status: 400 };
			}
			const inserted = await tx
				.insert(decisionAuthorityRevisions)
				.values({
					id: command.operationId,
					organizationId: actor.organizationId,
					mailboxId,
					scopeDigest: command.scopeDigest,
					version: command.expectedVersion + 1,
					actorId: actor.userId,
					requestHash,
					reason: command.reason,
					enabled: command.action === "replace",
					terminal: atCapacity,
					configuration,
					createdAt: await now(tx),
				})
				.onConflictDoNothing()
				.returning({ id: decisionAuthorityRevisions.id });
			if (!inserted.length || (expiration && expiration <= (await now(tx))))
				throw new AuthorityConflict();
			return {
				status: 200,
				revisionId: command.operationId,
				scopeDigest: command.scopeDigest,
				version: command.expectedVersion + 1,
				replayed: false,
			};
		});
	} catch (error) {
		if (error instanceof AuthorityConflict) return { status: 409 };
		throw error;
	}
}
/** Internal current delegation check; future approval/selection must call within its transaction and retain all locks. */
export async function loadDecisionAuthority(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	scopeInput: unknown,
	sourceReviewerId: string,
) {
	const scope = parseDecisionScope(scopeInput);
	if (!scope || !uuid(mailboxId) || !uuid(sourceReviewerId))
		return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await lockOwner(tx, actor, mailboxId))) return { status: 404 };
		const scopeDigest = decisionScopeDigest(scope),
			revision = await latest(tx, actor, mailboxId, scopeDigest);
		if (!revision?.enabled || revision.terminal) return { status: 403 };
		const configuration = parseDecisionConfiguration(revision.configuration);
		if (
			!configuration ||
			decisionScopeDigest(configuration.scope) !== scopeDigest ||
			!configuration.approverIds.includes(actor.userId) ||
			!configuration.sourceReviewerIds.includes(sourceReviewerId)
		)
			return { status: 403 };
		const learning = await loadLearningAuthorization(
			tx,
			{ organizationId: actor.organizationId, userId: sourceReviewerId },
			mailboxId,
		);
		if (
			learning.status !== 200 ||
			!learning.reviewerIds?.includes(sourceReviewerId) ||
			!learning.expiresAt ||
			!learning.rulesComplete ||
			!learning.rules
		)
			return { status: 403 };
		const at = await now(tx),
			expiresAt = new Date(
				Math.min(
					Date.parse(configuration.expiresAt),
					Date.parse(learning.expiresAt),
					...learning.rules.map((r) => Date.parse(r.expiresAt)),
				),
			);
		if (expiresAt <= at || revision.createdAt > at) return { status: 403 };
		return {
			status: 200,
			authorityId: revision.id,
			version: revision.version,
			scopeDigest,
			scope: configuration.scope,
			timezone: configuration.timezone,
			cutoffMinute: configuration.cutoffMinute,
			approverId: actor.userId,
			sourceReviewerId,
			learningPolicyId: learning.policyId,
			learningPolicyVersion: learning.version,
			expiresAt,
			observedAt: at,
		};
	});
}
