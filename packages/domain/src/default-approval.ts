import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	organizationMemberships,
	policyApprovalDecisions,
	policyApprovalHeads,
	policyApprovalNodes,
	policyApprovalValues,
} from "@ai-webmail/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { readCalendarEvidence } from "./calendar-store";
import {
	approvalHistoryDigest,
	conditionalApprovalProposal,
	parseApprovalCondition,
	prepareConditionalApproval,
} from "./conditional-policy";
import {
	loadDecisionAuthority,
	parseDecisionScope,
} from "./decision-authority";
import { parseFactProposal } from "./fact-proposal";
import { readFactProposal } from "./fact-proposal-store";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import { priceProposalBase } from "./price-proposal";
import { loadSourceConsent } from "./source-consent";

import { erasedSourceReason } from "./source-retention";

const object = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);
const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const hash = (v: unknown): v is string =>
	typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const instant = (v: unknown): v is string =>
	typeof v === "string" &&
	Number.isFinite(Date.parse(v)) &&
	new Date(v).toISOString() === v;
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
/** Narrow admission contract: factual approval never guesses unresolved extraction fields. */
export function defaultApprovalProposal(input: unknown) {
	const p = parseFactProposal(input);
	if (
		p?.condition.kind !== "default" ||
		p.statementKind !== "general_policy" ||
		parseApprovalCondition(object(input) ? input.condition : null)?.kind !==
			"default"
	)
		return null;
	return priceProposalBase(p, "default");
}
export function parseDefaultApprovalCommand(v: unknown) {
	if (
		!object(v) ||
		!uuid(v.operationId) ||
		!hash(v.scopeDigest) ||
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
		scopeDigest: v.scopeDigest,
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
	};
	if (v.action === "revoke" && uuid(v.factId))
		return {
			...base,
			action: "revoke" as const,
			factId: v.factId.toLowerCase(),
		};
	if (
		v.action !== "approve" ||
		!uuid(v.proposalId) ||
		!uuid(v.proposalRevisionId) ||
		!uuid(v.consentId) ||
		!uuid(v.authorityId) ||
		!instant(v.expiresAt) ||
		v.confirmInterpretation !== true ||
		v.confirmScope !== true ||
		v.confirmValidity !== true ||
		v.confirmSourceAuthority !== true
	)
		return null;
	return {
		...base,
		action: "approve" as const,
		proposalId: v.proposalId.toLowerCase(),
		proposalRevisionId: v.proposalRevisionId.toLowerCase(),
		consentId: v.consentId.toLowerCase(),
		authorityId: v.authorityId.toLowerCase(),
		expiresAt: v.expiresAt,
		confirmation: "reviewed_default_policy_v1" as const,
	};
}
/** Conditional decisions bind the explicitly reviewed calendar; revocation needs only retained identity. */
export function parseConditionalApprovalCommand(input: unknown) {
	const base = parseDefaultApprovalCommand(input);
	if (!base || !object(input)) return null;
	if (base.action === "revoke")
		return { ...base, mode: "conditional" as const };
	if (!uuid(input.calendarRevisionId) || input.confirmCalendar !== true)
		return null;
	return {
		...base,
		confirmation: "reviewed_conditional_policy_v1" as const,
		calendarRevisionId: input.calendarRevisionId.toLowerCase(),
		mode: "conditional" as const,
	};
}
type ApprovalMode = "default" | "conditional";
function approvalProposal(mode: ApprovalMode, input: unknown) {
	if (mode === "conditional") return conditionalApprovalProposal(input);
	const fact = defaultApprovalProposal(input);
	return fact ? { ...fact, condition: { kind: "default" as const } } : null;
}
async function clock(db: WebmailDatabase) {
	const r = await db.execute<{ now: Date }>(sql`select clock_timestamp() now`);
	return new Date(r.rows[0].now);
}
async function ownerLock(db: WebmailDatabase, a: MailboxActor, box: string) {
	if (!(await getAccessibleMailbox(db, a, box, "read"))) return false;
	await db
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.where(
			and(
				eq(mailboxes.organizationId, a.organizationId),
				eq(mailboxes.id, box),
			),
		)
		.for("update");
	if (!(await getAccessibleMailbox(db, a, box, "read", true))) return false;
	return !!(
		await db
			.select({ id: organizationMemberships.userId })
			.from(organizationMemberships)
			.where(
				and(
					eq(organizationMemberships.organizationId, a.organizationId),
					eq(organizationMemberships.userId, a.userId),
					eq(organizationMemberships.role, "owner"),
				),
			)
			.for("share")
	)[0];
}
async function getHead(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	scopeDigest: string,
) {
	return (
		await db
			.select()
			.from(policyApprovalHeads)
			.where(
				and(
					eq(policyApprovalHeads.organizationId, a.organizationId),
					eq(policyApprovalHeads.mailboxId, box),
					eq(policyApprovalHeads.scopeDigest, scopeDigest),
				),
			)
			.limit(1)
	)[0];
}
/** Validate the original stored shape before any receipt, mutation or content path. */
function headScope(
	h: typeof policyApprovalHeads.$inferSelect,
	mode: ApprovalMode,
) {
	const scope = parseDecisionScope(h.scope),
		condition = parseApprovalCondition(h.condition);
	return scope &&
		condition &&
		(mode === "default"
			? condition.kind === "default"
			: condition.kind !== "default") &&
		approvalHistoryDigest(h.scope, h.condition) === h.scopeDigest
		? { scope, condition }
		: null;
}
/** Metadata-only complete history. No private prices/provenance are loaded. */
async function history(
	db: WebmailDatabase,
	h: typeof policyApprovalHeads.$inferSelect,
) {
	const nodes = await db
		.select()
		.from(policyApprovalNodes)
		.where(eq(policyApprovalNodes.headId, h.id))
		.limit(101);
	return validateHistory(h, nodes);
}
function validateHistory(
	h: typeof policyApprovalHeads.$inferSelect,
	nodes: Array<typeof policyApprovalNodes.$inferSelect>,
) {
	if (nodes.length !== h.declaredCount || nodes.length > 100) return null;
	const byId = new Map(nodes.map((n) => [n.id, n]));
	let cursor = byId.get(h.lastFactId);
	const visited = new Set<string>();
	if (!cursor) return null;
	while (cursor) {
		if (visited.has(cursor.id)) return null;
		visited.add(cursor.id);
		if (!cursor.supersedes) break;
		const prior = byId.get(cursor.supersedes);
		if (
			!prior ||
			prior.validFrom > cursor.validFrom ||
			prior.declaredAt > cursor.declaredAt
		)
			return null;
		cursor = prior;
	}
	return visited.size === nodes.length ? nodes : null;
}
class ApprovalConflict extends Error {}
/** Shared disconnected recorded decision, not permission to draft or send. */
async function changeApproval(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
	mode: ApprovalMode,
) {
	const c =
		mode === "default"
			? parseDefaultApprovalCommand(input)
			: parseConditionalApprovalCommand(input);
	if (!c || !uuid(box)) return { status: 400 };
	const requestHash = digest(JSON.stringify(c));
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await ownerLock(tx, a, box))) return { status: 404 };
			const h = await getHead(tx, a, box, c.scopeDigest);
			if (h && !headScope(h, mode)) return { status: 409 };
			const [receipt] = await tx
				.select({
					id: policyApprovalDecisions.id,
					headId: policyApprovalDecisions.headId,
					actorId: policyApprovalDecisions.actorId,
					requestHash: policyApprovalDecisions.requestHash,
					factId: policyApprovalDecisions.factId,
					version: policyApprovalDecisions.version,
				})
				.from(policyApprovalDecisions)
				.where(eq(policyApprovalDecisions.id, c.operationId));
			if (receipt)
				return h &&
					receipt.headId === h.id &&
					receipt.actorId === a.userId &&
					receipt.requestHash === requestHash
					? {
							status: 200,
							decisionId: receipt.id,
							factId: receipt.factId,
							version: receipt.version,
							replayed: true,
						}
					: { status: 409 };
			if ((h?.version ?? 0) !== c.expectedVersion) return { status: 409 };
			const now = await clock(tx),
				version = c.expectedVersion + 1;
			if (c.action === "revoke") {
				if (!h) return { status: 404 };
				const [node] = await tx
					.select()
					.from(policyApprovalNodes)
					.where(
						and(
							eq(policyApprovalNodes.headId, h.id),
							eq(policyApprovalNodes.id, c.factId),
						),
					);
				if (!node) return { status: 404 };
				if (node.revoked) return { status: 409 };
				const [provenance] = await tx
					.select({ erasedAt: policyApprovalValues.erasedAt })
					.from(policyApprovalValues)
					.where(
						and(
							eq(policyApprovalValues.organizationId, a.organizationId),
							eq(policyApprovalValues.mailboxId, box),
							eq(policyApprovalValues.factId, node.id),
						),
					)
					.limit(1);
				const erasedAt = provenance?.erasedAt ?? (!provenance ? now : null);
				await tx
					.update(policyApprovalNodes)
					.set({ revoked: true })
					.where(eq(policyApprovalNodes.id, node.id));
				await tx
					.update(policyApprovalHeads)
					.set({ version })
					.where(eq(policyApprovalHeads.id, h.id));
				const [saved] = await tx
					.insert(policyApprovalDecisions)
					.values({
						id: c.operationId,
						organizationId: a.organizationId,
						mailboxId: box,
						headId: h.id,
						factId: node.id,
						version,
						action: "revoke",
						actorId: a.userId,
						requestHash,
						reason: erasedAt ? erasedSourceReason : c.reason,
						erasedAt,
						createdAt: now,
					})
					.onConflictDoNothing()
					.returning({ id: policyApprovalDecisions.id });
				if (!saved) throw new ApprovalConflict();
				return {
					status: 200,
					decisionId: saved.id,
					factId: node.id,
					version,
					replayed: false,
				};
			}
			const nodes = h ? await history(tx, h) : [];
			if (!nodes) return { status: 409 };
			const count = await tx.execute<{ n: number }>(
				sql`select greatest((select count(*)::integer from ${policyApprovalNodes} where organization_id=${a.organizationId} and mailbox_id=${box}), (select count(*)::integer from ${policyApprovalHeads} where organization_id=${a.organizationId} and mailbox_id=${box})) n`,
			);
			if (nodes.length >= 100 || count.rows[0].n >= 1000)
				return { status: 409 };
			const proposal = await readFactProposal(tx, a, box, c.proposalId);
			if (
				proposal.status !== 200 ||
				proposal.revisionId !== c.proposalRevisionId ||
				!proposal.proposal ||
				!proposal.sourceReviewerId ||
				!proposal.candidateRevisionId ||
				!proposal.assessmentId ||
				!proposal.expiresAt
			)
				return { status: 409 };
			const fact = approvalProposal(mode, proposal.proposal);
			if (
				!fact ||
				approvalHistoryDigest(fact.scope, fact.condition) !== c.scopeDigest
			)
				return { status: 409 };
			const authority = await loadDecisionAuthority(
				tx,
				a,
				box,
				fact.scope,
				proposal.sourceReviewerId,
			);
			if (
				authority.status !== 200 ||
				authority.authorityId !== c.authorityId ||
				authority.timezone !== fact.timezone ||
				authority.cutoffMinute !== fact.cutoffMinute ||
				!authority.expiresAt
			)
				return { status: 403 };
			const intentId = proposal.intentId;
			if (!intentId) return { status: 409 };
			const consent = await loadSourceConsent(tx, a, box, intentId, fact.scope);
			if (
				consent.status !== 200 ||
				consent.consentId !== c.consentId ||
				consent.assessmentId !== proposal.assessmentId ||
				consent.senderId !== proposal.sourceReviewerId ||
				!consent.expiresAt
			)
				return { status: 409 };
			const calendar =
				mode === "conditional"
					? await readCalendarEvidence(tx, a, box, fact.scope.venueId)
					: null;
			const prepared =
				calendar?.status === 200
					? prepareConditionalApproval(
							proposal.proposal,
							calendar.configuration,
							(await clock(tx)).toISOString(),
						)
					: null;
			if (
				mode === "conditional" &&
				(!prepared ||
					!calendar?.revisionId ||
					!("calendarRevisionId" in c) ||
					c.calendarRevisionId !== calendar.revisionId ||
					prepared.historyDigest !== c.scopeDigest)
			)
				return { status: 409 };
			const at = await clock(tx),
				expiresAt = new Date(c.expiresAt),
				validFrom = new Date(fact.validFrom),
				validUntil = new Date(fact.validUntil);
			const prior = h ? nodes.find((n) => n.id === h.lastFactId) : undefined;
			if (
				(prepared &&
					(expiresAt <= new Date(prepared.windowStart) ||
						expiresAt > new Date(prepared.calendarFreshUntil) ||
						at >= new Date(prepared.windowEnd))) ||
				expiresAt <= at ||
				expiresAt <= validFrom ||
				expiresAt > validUntil ||
				expiresAt > proposal.expiresAt ||
				expiresAt > authority.expiresAt ||
				expiresAt > consent.expiresAt ||
				validUntil <= at ||
				(prior && (prior.validFrom > validFrom || prior.declaredAt > at))
			)
				return { status: 409 };
			const headId = h?.id ?? randomUUID(),
				factId = c.operationId;
			if (h) {
				await tx
					.update(policyApprovalHeads)
					.set({
						version,
						declaredCount: h.declaredCount + 1,
						lastFactId: factId,
					})
					.where(eq(policyApprovalHeads.id, h.id));
			} else
				await tx.insert(policyApprovalHeads).values({
					id: headId,
					organizationId: a.organizationId,
					mailboxId: box,
					scopeDigest: c.scopeDigest,
					scope: fact.scope,
					condition: fact.condition,
					version,
					declaredCount: 1,
					lastFactId: factId,
				});
			await tx.insert(policyApprovalNodes).values({
				id: factId,
				organizationId: a.organizationId,
				mailboxId: box,
				headId,
				supersedes: prior?.id ?? null,
				declaredAt: at,
				validFrom,
				validUntil,
			});
			await tx.insert(policyApprovalValues).values({
				factId,
				organizationId: a.organizationId,
				mailboxId: box,
				valueMinor: fact.valueMinor,
				confidence: fact.confidence,
				intentId,
				proposalId: c.proposalId,
				proposalRevisionId: c.proposalRevisionId,
				candidateRevisionId: proposal.candidateRevisionId,
				assessmentId: proposal.assessmentId,
				consentId: c.consentId,
				authorityId: c.authorityId,
				sourceReviewerId: proposal.sourceReviewerId,
				approverId: a.userId,
				timezone: fact.timezone,
				cutoffMinute: fact.cutoffMinute,
				expiresAt,
				confirmation: c.confirmation,
				calendarRevisionId:
					mode === "conditional" ? calendar?.revisionId : null,
			});
			const [saved] = await tx
				.insert(policyApprovalDecisions)
				.values({
					id: c.operationId,
					organizationId: a.organizationId,
					mailboxId: box,
					headId,
					factId,
					version,
					action: "approve",
					actorId: a.userId,
					requestHash,
					reason: c.reason,
					createdAt: at,
				})
				.onConflictDoNothing()
				.returning({ id: policyApprovalDecisions.id });
			const completedAt = await clock(tx);
			if (
				!saved ||
				expiresAt <= completedAt ||
				(prepared && new Date(prepared.windowEnd) <= completedAt)
			)
				throw new ApprovalConflict();
			return {
				status: 200,
				decisionId: saved.id,
				factId,
				version,
				replayed: false,
			};
		});
	} catch (e) {
		if (
			e instanceof ApprovalConflict ||
			(object(e) && object(e.cause) && e.cause.code === "23505")
		)
			return { status: 409 };
		throw e;
	}
}

/** Owner metadata history, including unavailable/revoked ancestors. Never returns retained prices. */
async function readApprovalHistory(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	scopeDigest: string,
	mode: ApprovalMode,
) {
	if (!uuid(box) || !hash(scopeDigest)) return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await ownerLock(tx, a, box))) return { status: 404 };
		const h = await getHead(tx, a, box, scopeDigest);
		if (!h) return { status: 404 };
		const identity = headScope(h, mode);
		if (!identity) return { status: 409 };
		const { scope, condition } = identity;
		const nodes = await history(tx, h);
		if (!nodes) return { status: 409 };
		return {
			status: 200,
			scope,
			condition,
			version: h.version,
			lastFactId: h.lastFactId,
			historyComplete: true,
			nodes,
		};
	});
}
/** Owner-only inspection under current proofs. Review-only, never a runtime-selected policy or staff-facing value. */
async function readApproval(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	factId: string,
	mode: ApprovalMode,
) {
	if (!uuid(box) || !uuid(factId)) return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await ownerLock(tx, a, box))) return { status: 404 };
		const [node] = await tx
			.select()
			.from(policyApprovalNodes)
			.where(
				and(
					eq(policyApprovalNodes.organizationId, a.organizationId),
					eq(policyApprovalNodes.mailboxId, box),
					eq(policyApprovalNodes.id, factId),
				),
			);
		if (!node || node.revoked) return { status: 404 };
		const [h] = await tx
			.select()
			.from(policyApprovalHeads)
			.where(eq(policyApprovalHeads.id, node.headId));
		if (!h || !(await history(tx, h))) return { status: 404 };
		const identity = headScope(h, mode);
		if (!identity) return { status: 404 };
		const { scope, condition } = identity;
		const decisions = await tx
			.select({
				id: policyApprovalDecisions.id,
				action: policyApprovalDecisions.action,
				actorId: policyApprovalDecisions.actorId,
			})
			.from(policyApprovalDecisions)
			.where(eq(policyApprovalDecisions.factId, factId))
			.limit(3);
		const approval = decisions.find((d) => d.action === "approve");
		if (!approval || decisions.some((d) => d.action === "revoke"))
			return { status: 404 };
		const [v] = await tx
			.select({
				erasedAt: policyApprovalValues.erasedAt,
				confirmation: policyApprovalValues.confirmation,
				calendarRevisionId: policyApprovalValues.calendarRevisionId,
				approverId: policyApprovalValues.approverId,
				expiresAt: policyApprovalValues.expiresAt,
				proposalId: policyApprovalValues.proposalId,
				proposalRevisionId: policyApprovalValues.proposalRevisionId,
				candidateRevisionId: policyApprovalValues.candidateRevisionId,
				assessmentId: policyApprovalValues.assessmentId,
				intentId: policyApprovalValues.intentId,
				sourceReviewerId: policyApprovalValues.sourceReviewerId,
				authorityId: policyApprovalValues.authorityId,
				consentId: policyApprovalValues.consentId,
				timezone: policyApprovalValues.timezone,
				cutoffMinute: policyApprovalValues.cutoffMinute,
			})
			.from(policyApprovalValues)
			.where(eq(policyApprovalValues.factId, factId))
			.for("share");
		if (
			!v ||
			v.erasedAt ||
			(mode === "default"
				? v.confirmation !== "reviewed_default_policy_v1" ||
					v.calendarRevisionId !== null
				: v.confirmation !== "reviewed_conditional_policy_v1" ||
					!v.calendarRevisionId) ||
			v.approverId !== approval.actorId ||
			v.expiresAt <= (await clock(tx))
		)
			return { status: 404 };
		const proposal = await readFactProposal(tx, a, box, v.proposalId);
		if (
			proposal.status !== 200 ||
			proposal.revisionId !== v.proposalRevisionId ||
			proposal.candidateRevisionId !== v.candidateRevisionId ||
			proposal.assessmentId !== v.assessmentId ||
			proposal.intentId !== v.intentId ||
			proposal.sourceReviewerId !== v.sourceReviewerId ||
			!proposal.expiresAt
		)
			return { status: 404 };
		const fact = approvalProposal(mode, proposal.proposal);
		if (
			!fact ||
			approvalHistoryDigest(fact.scope, fact.condition) !== h.scopeDigest ||
			fact.validFrom !== node.validFrom.toISOString() ||
			fact.validUntil !== node.validUntil.toISOString() ||
			fact.timezone !== v.timezone ||
			fact.cutoffMinute !== v.cutoffMinute
		)
			return { status: 404 };
		const authority = await loadDecisionAuthority(
			tx,
			{ organizationId: a.organizationId, userId: v.approverId },
			box,
			scope,
			v.sourceReviewerId,
		);
		if (
			authority.status !== 200 ||
			authority.authorityId !== v.authorityId ||
			authority.timezone !== v.timezone ||
			authority.cutoffMinute !== v.cutoffMinute ||
			!authority.expiresAt
		)
			return { status: 404 };
		const consent = await loadSourceConsent(tx, a, box, v.intentId, scope);
		if (
			consent.status !== 200 ||
			consent.consentId !== v.consentId ||
			consent.assessmentId !== v.assessmentId ||
			consent.senderId !== v.sourceReviewerId ||
			!consent.expiresAt
		)
			return { status: 404 };
		const calendar =
			mode === "conditional"
				? await readCalendarEvidence(tx, a, box, scope.venueId)
				: null;
		const prepared =
			calendar?.status === 200
				? prepareConditionalApproval(
						proposal.proposal,
						calendar.configuration,
						(await clock(tx)).toISOString(),
					)
				: null;
		if (
			mode === "conditional" &&
			(!prepared ||
				calendar?.revisionId !== v.calendarRevisionId ||
				prepared.historyDigest !== h.scopeDigest)
		)
			return { status: 404 };
		const at = await clock(tx),
			expiresAt = new Date(
				Math.min(
					...(prepared
						? [
								Date.parse(prepared.calendarFreshUntil),
								Date.parse(prepared.windowEnd),
							]
						: []),
					v.expiresAt.getTime(),
					proposal.expiresAt.getTime(),
					authority.expiresAt.getTime(),
					consent.expiresAt.getTime(),
				),
			);
		if (expiresAt <= at || node.validUntil <= at || node.declaredAt > at)
			return { status: 404 };
		// Current permissions and exact bindings are established before reading the retained price.
		const [price] = await tx
			.select({
				valueMinor: policyApprovalValues.valueMinor,
				confidence: policyApprovalValues.confidence,
			})
			.from(policyApprovalValues)
			.where(eq(policyApprovalValues.factId, factId));
		if (
			!price ||
			price.valueMinor !== fact.valueMinor ||
			price.confidence !== fact.confidence ||
			expiresAt <= (await clock(tx))
		)
			return { status: 404 };
		return {
			status: 200,
			reviewOnly: true as const,
			selectable: false as const,
			factId,
			scope,
			condition,
			calendarRevisionId: v.calendarRevisionId,
			valueMinor: price.valueMinor,
			confidence: price.confidence,
			declaredAt: node.declaredAt,
			validFrom: node.validFrom,
			validUntil: node.validUntil,
			supersedes: node.supersedes,
			expiresAt,
			timezone: v.timezone,
			cutoffMinute: v.cutoffMinute,
			sourceId: v.intentId,
			evidenceId: v.candidateRevisionId,
			approvalId: approval.id,
			proposalRevisionId: v.proposalRevisionId,
			authorityId: v.authorityId,
			consentId: v.consentId,
		};
	});
}

/** Existing API: default decisions preserve request serialization and reject all conditional heads. */
export const changeDefaultApproval = (
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) => changeApproval(db, a, box, input, "default");
export const readDefaultApprovalHistory = (
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	digest: string,
) => readApprovalHistory(db, a, box, digest, "default");
export const readDefaultApproval = (
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	factId: string,
) => readApproval(db, a, box, factId, "default");
/** Disconnected owner review only. Conditional approval never grants draft or send permission. */
export const changeConditionalApproval = (
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) => changeApproval(db, a, box, input, "conditional");
export const readConditionalApprovalHistory = (
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	digest: string,
) => readApprovalHistory(db, a, box, digest, "conditional");
export const readConditionalApproval = (
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	factId: string,
) => readApproval(db, a, box, factId, "conditional");

/** Complete bounded metadata for one exact price scope across all conditions. Never loads retained private values. */
export async function readApprovalScopeHistory(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	inputScope: unknown,
) {
	const scope = parseDecisionScope(inputScope);
	if (
		!uuid(box) ||
		scope?.conditionKind !== "default" ||
		approvalHistoryDigest(inputScope, { kind: "default" }) === null
	)
		return { status: 400 };
	const { conditionKind: _kind, ...priceScope } = scope;
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await ownerLock(tx, a, box))) return { status: 404 };
		const heads = await tx
			.select()
			.from(policyApprovalHeads)
			.where(
				and(
					eq(policyApprovalHeads.organizationId, a.organizationId),
					eq(policyApprovalHeads.mailboxId, box),
					sql`${policyApprovalHeads.scope} @> ${JSON.stringify(priceScope)}::jsonb`,
				),
			)
			.orderBy(policyApprovalHeads.id)
			.limit(1001);
		if (heads.length > 1000) return { status: 409 };
		const identities = heads.map((h) =>
			headScope(
				h,
				(h.condition as { kind?: string } | null)?.kind === "default"
					? "default"
					: "conditional",
			),
		);
		if (identities.some((i) => !i)) return { status: 409 };
		const stored = heads.length
			? await tx
					.select()
					.from(policyApprovalNodes)
					.where(
						and(
							eq(policyApprovalNodes.organizationId, a.organizationId),
							eq(policyApprovalNodes.mailboxId, box),
							inArray(
								policyApprovalNodes.headId,
								heads.map((h) => h.id),
							),
						),
					)
					.limit(1001)
			: [];
		if (stored.length > 1000) return { status: 409 };
		const nodes: Array<
			typeof policyApprovalNodes.$inferSelect & {
				condition: NonNullable<ReturnType<typeof parseApprovalCondition>>;
			}
		> = [];
		for (let i = 0; i < heads.length; i++) {
			const h = heads[i],
				identity = identities[i];
			const complete = validateHistory(
				h,
				stored.filter((n) => n.headId === h.id),
			);
			if (!identity || !complete) return { status: 409 };
			nodes.push(
				...complete.map((n) => ({ ...n, condition: identity.condition })),
			);
		}
		return { status: 200, scope, historyComplete: true, nodes };
	});
}
