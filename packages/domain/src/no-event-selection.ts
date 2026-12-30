import type { WebmailDatabase } from "@ai-webmail/db/client";
import { sql } from "drizzle-orm";
import type { CalendarCoverage } from "./calendar-evidence";
import { readCalendarEvidence } from "./calendar-store";
import { decisionScopeDigest, parseDecisionScope } from "./decision-authority";
import {
	readDefaultApproval,
	readDefaultApprovalHistory,
} from "./default-approval";
import type { MailboxActor } from "./mailbox-access";
import {
	type PolicyEligibility,
	type PolicyPlanInput,
	type PolicyResult,
	planPolicyHistory,
	selectPolicy,
} from "./policy-selection";
import { createTradingCalendar } from "./trading-calendar";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
async function clock(db: WebmailDatabase) {
	const r = await db.execute<{ now: Date }>(sql`select clock_timestamp() now`);
	return new Date(r.rows[0].now);
}
const review = (
	reason:
		| "calendar_unavailable"
		| "calendar_coverage_required"
		| "event_policy_not_supported"
		| "timezone_mismatch",
) => ({
	status: 200,
	mode: "no_event_default_only" as const,
	selection: { status: "review" as const, reason },
});
/** Shared before/after-wait boundary gate; metadata planning alone conveys no permission. */
export function planNoEventDefault(
	metadata: PolicyPlanInput,
	coverage: CalendarCoverage[],
) {
	const plan = planPolicyHistory(metadata);
	if (plan.status !== "planned") return plan;
	const days = coverage.filter((d) => d.tradingDate === plan.tradingDate);
	if (days.length !== 1)
		return {
			status: "review" as const,
			reason: "calendar_coverage_required" as const,
		};
	const day = days[0];
	if (
		day.state !== "no_events" ||
		day.occurrenceIds.length ||
		plan.occurrenceId !== null
	)
		return {
			status: "review" as const,
			reason: "event_policy_not_supported" as const,
		};
	return plan;
}
/** Owner-only disconnected selection. All current records and proof checks share the caller transaction's mailbox and permission locks. */
export async function selectNoEventDefaultPolicy(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	inputScope: unknown,
) {
	const scope = parseDecisionScope(inputScope);
	if (
		!uuid(mailboxId) ||
		scope?.conditionKind !== "default" ||
		!inputScope ||
		typeof inputScope !== "object" ||
		Object.keys(inputScope).some(
			(k) =>
				![
					"venueId",
					"audience",
					"subject",
					"unit",
					"currency",
					"currencyMinorDigits",
					"tax",
					"minimumQuantity",
					"conditionKind",
				].includes(k),
		)
	)
		return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		// History access establishes owner/read and retains the mailbox lock before any private value is fetched.
		const history = await readDefaultApprovalHistory(
			tx,
			actor,
			mailboxId,
			decisionScopeDigest(scope),
		);
		if (history.status !== 200 || !history.nodes || !history.historyComplete)
			return { status: history.status };
		const calendar = await readCalendarEvidence(
			tx,
			actor,
			mailboxId,
			scope.venueId,
		);
		if (
			calendar.status !== 200 ||
			!calendar.configuration ||
			!calendar.revisionId
		)
			return review("calendar_unavailable");
		const c = calendar.configuration,
			revisionId = calendar.revisionId;
		const { conditionKind: _conditionKind, ...priceScope } = scope;
		const metadata: PolicyPlanInput = {
			scope: { ...priceScope, organizationId: actor.organizationId, mailboxId },
			at: (await clock(tx)).toISOString(),
			timezone: c.timezone,
			cutoffMinute: c.cutoffMinute,
			historyComplete: true,
			history: history.nodes.map((n) => ({
				...priceScope,
				organizationId: actor.organizationId,
				mailboxId,
				id: n.id,
				declaredAt: n.declaredAt.toISOString(),
				validFrom: n.validFrom.toISOString(),
				validUntil: n.validUntil.toISOString(),
				supersedes: n.supersedes,
				condition: { kind: "default" },
			})),
			schedule: {
				complete: true,
				venueId: c.venueId,
				dates: c.coverage.map((d) => d.tradingDate),
				observedAt: c.observedAt,
				freshUntil: c.freshUntil,
				evidenceId: revisionId,
				events: c.occurrences.map((e) => ({
					id: e.id,
					venueId: c.venueId,
					tradingDate: e.tradingDate,
					startsAt: e.startsAt,
					endsAt: e.endsAt,
					evidenceId: `${revisionId}:${e.id}`,
				})),
			},
		};
		const plan = planNoEventDefault(metadata, c.coverage);
		if (plan.status !== "planned")
			return {
				status: 200,
				mode: "no_event_default_only" as const,
				selection: plan,
			};
		const eligibility: PolicyEligibility[] = [],
			authorities = new Set<string>();
		for (const node of plan.applicable) {
			const fact = await readDefaultApproval(tx, actor, mailboxId, node.id);
			if (
				fact.status !== 200 ||
				fact.valueMinor === undefined ||
				!fact.sourceId ||
				!fact.evidenceId ||
				!fact.approvalId ||
				!fact.authorityId ||
				!fact.expiresAt ||
				fact.confidence === undefined
			) {
				eligibility.push({
					nodeId: node.id,
					state: "unavailable",
					reason: "evidence_unavailable",
				});
				continue;
			}
			if (fact.timezone !== c.timezone || fact.cutoffMinute !== c.cutoffMinute)
				return review("timezone_mismatch");
			eligibility.push({
				nodeId: node.id,
				state: "eligible",
				valueMinor: fact.valueMinor,
				sourceId: fact.sourceId,
				evidenceId: fact.evidenceId,
				approvalId: fact.approvalId,
				authorityId: fact.authorityId,
				approvedAt: node.declaredAt,
				eligibleUntil: fact.expiresAt.toISOString(),
				confidence: fact.confidence,
			});
			authorities.add(fact.authorityId);
		}
		// Replan after all awaited proofs. A newly effective successor has no preloaded value and therefore requires review.
		const finalAt = await clock(tx);
		metadata.at = finalAt.toISOString();
		const finalPlan = planNoEventDefault(metadata, c.coverage);
		if (finalPlan.status !== "planned")
			return {
				status: 200,
				mode: "no_event_default_only" as const,
				selection: finalPlan,
			};
		const selection: PolicyResult = selectPolicy({
			...metadata,
			eligibility,
			eligibilityComplete: true,
			authorities: [...authorities],
		});
		if (selection.status !== "selected")
			return { status: 200, mode: "no_event_default_only" as const, selection };
		const currentIds = new Set(finalPlan.applicable.map((n) => n.id));
		const nextDay = new Date(
			Date.parse(`${finalPlan.tradingDate}T00:00:00.000Z`) + 86400000,
		)
			.toISOString()
			.slice(0, 10);
		const cutoffEnd = createTradingCalendar(c.timezone).boundary(
			nextDay,
			c.cutoffMinute,
		);
		return {
			status: 200,
			mode: "no_event_default_only" as const,
			selection,
			checkedAt: finalAt,
			calendarRevisionId: revisionId,
			calendarVerification: calendar.verification,
			expiresAt: new Date(
				Math.min(
					Date.parse(c.freshUntil),
					cutoffEnd ?? finalAt.getTime(),
					...finalPlan.applicable.map((n) => Date.parse(n.validUntil)),
					...metadata.history
						.map((n) => Date.parse(n.validFrom))
						.filter((t) => t > finalAt.getTime()),
					...eligibility
						.filter(
							(e): e is Extract<PolicyEligibility, { state: "eligible" }> =>
								e.state === "eligible" && currentIds.has(e.nodeId),
						)
						.map((e) => Date.parse(e.eligibleUntil)),
				),
			),
		};
	});
}
