import { createHash } from "node:crypto";
import { parseCalendarEvidence } from "./calendar-evidence";
import { decisionScopeDigest, parseDecisionScope } from "./decision-authority";
import { parseFactProposal } from "./fact-proposal";
import type { PolicyCondition } from "./policy-selection";
import { priceProposalBase } from "./price-proposal";
import { createTradingCalendar } from "./trading-calendar";

const object = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);
const instant = (v: unknown): v is string =>
	typeof v === "string" &&
	v >= "1900-01-01" &&
	v < "2200-01-01" &&
	Number.isFinite(Date.parse(v)) &&
	new Date(v).toISOString() === v;
const date = (v: unknown): v is string =>
	typeof v === "string" &&
	/^\d{4}-\d{2}-\d{2}$/.test(v) &&
	instant(`${v}T00:00:00.000Z`);
const occurrence = (v: unknown): v is string =>
	typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(v);
export function parseApprovalCondition(v: unknown): PolicyCondition | null {
	if (!object(v)) return null;
	if (v.kind === "default")
		return Object.keys(v).length === 1 ? { kind: "default" } : null;
	if (
		!["event", "override"].includes(v.kind as string) ||
		Object.keys(v).some(
			(k) => !["kind", "tradingDate", "occurrenceId"].includes(k),
		) ||
		!date(v.tradingDate)
	)
		return null;
	if (v.kind === "event")
		return occurrence(v.occurrenceId)
			? {
					kind: "event",
					tradingDate: v.tradingDate,
					occurrenceId: v.occurrenceId,
				}
			: null;
	return v.occurrenceId === null || occurrence(v.occurrenceId)
		? {
				kind: "override",
				tradingDate: v.tradingDate,
				occurrenceId: v.occurrenceId,
			}
		: null;
}
/** Delegation scope remains distinct from exact condition-history identity. Default IDs preserve existing records. */
export function approvalHistoryDigest(
	scopeInput: unknown,
	conditionInput: unknown,
) {
	const scope = parseDecisionScope(scopeInput),
		condition = parseApprovalCondition(conditionInput);
	if (
		!scope ||
		!condition ||
		scope.conditionKind !== condition.kind ||
		!object(scopeInput) ||
		Object.keys(scopeInput).some(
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
		return null;
	const delegation = decisionScopeDigest(scope);
	return condition.kind === "default"
		? delegation
		: createHash("sha256")
				.update(
					JSON.stringify([
						"conditional_history_v1",
						delegation,
						condition.kind,
						condition.tradingDate,
						condition.occurrenceId,
					]),
				)
				.digest("hex");
}
/** Pure interpretation gate only. Current source, consent, decision authority and calendar revision still require transactional verification. */
export function conditionalApprovalProposal(input: unknown) {
	const p = parseFactProposal(input);
	if (!p) return null;
	const condition = parseApprovalCondition(
		object(input) ? input.condition : null,
	);
	if (
		!condition ||
		condition.kind === "default" ||
		p.statementKind !==
			(condition.kind === "event" ? "event_exception" : "temporary_override")
	)
		return null;
	const fact = priceProposalBase(p, condition.kind);
	return fact ? { ...fact, condition } : null;
}
/** Full trading-day semantics only; never expands a partially declared validity interval. Not a persisted approval or authorization token. */
export function prepareConditionalApproval(
	proposalInput: unknown,
	calendarInput: unknown,
	atInput: unknown,
) {
	const fact = conditionalApprovalProposal(proposalInput),
		calendar = parseCalendarEvidence(calendarInput);
	if (
		!fact ||
		!calendar ||
		!instant(atInput) ||
		calendar.venueId !== fact.scope.venueId ||
		calendar.timezone !== fact.timezone ||
		calendar.cutoffMinute !== fact.cutoffMinute ||
		Date.parse(calendar.observedAt) > Date.parse(atInput) ||
		Date.parse(calendar.freshUntil) <= Date.parse(atInput)
	)
		return null;
	const condition = fact.condition,
		day = calendar.coverage.find(
			(d) => d.tradingDate === condition.tradingDate,
		);
	if (!day) return null;
	if (condition.kind === "override" && condition.occurrenceId === null) {
		if (day.state !== "no_events" || day.occurrenceIds.length) return null;
	} else if (
		day.state !== "events" ||
		day.occurrenceIds.length !== 1 ||
		day.occurrenceIds[0] !== condition.occurrenceId ||
		!calendar.occurrences.some(
			(e) =>
				e.id === condition.occurrenceId &&
				e.tradingDate === condition.tradingDate,
		)
	)
		return null;
	const cal = createTradingCalendar(calendar.timezone),
		nextDay = new Date(
			Date.parse(`${condition.tradingDate}T00:00:00.000Z`) + 86400000,
		)
			.toISOString()
			.slice(0, 10);
	const start = cal.boundary(condition.tradingDate, calendar.cutoffMinute),
		end = cal.boundary(nextDay, calendar.cutoffMinute);
	if (
		start === null ||
		end === null ||
		end <= Date.parse(atInput) ||
		Date.parse(fact.validFrom) > start ||
		Date.parse(fact.validUntil) < end ||
		Date.parse(calendar.freshUntil) <= start
	)
		return null;
	return {
		fact,
		historyDigest: approvalHistoryDigest(fact.scope, condition),
		windowStart: new Date(start).toISOString(),
		windowEnd: new Date(end).toISOString(),
		calendarFreshUntil: calendar.freshUntil,
	};
}
