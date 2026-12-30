import { type PriceQualifiers, validPriceQualifiers } from "./price-qualifiers";
import { parseSendSchedule } from "./send-schedule";

// Pure policy evaluation over trusted, authorized repository records; not an auth boundary.
export type PolicyScope = PriceQualifiers & {
	organizationId: string;
	mailboxId: string;
	venueId: string;
	audience: string;
	subject: string;
	unit: string;
	currency: string;
};
export type PolicyCondition =
	| { kind: "default" }
	| { kind: "event"; occurrenceId: string; tradingDate: string }
	| { kind: "override"; tradingDate: string; occurrenceId: string | null };
export type PolicyFact = PolicyScope & {
	id: string;
	sourceId: string;
	evidenceId: string;
	authorityId: string;
	approvalId: string;
	approvedAt: string;
	status: "approved" | "revoked";
	visibility: "shared" | "private";
	confidence: number;
	valueMinor: number;
	validFrom: string;
	validUntil: string;
	approvedUntil: string;
	supersedes: string | null;
	condition: PolicyCondition;
};
export type PolicyOccurrence = {
	id: string;
	venueId: string;
	tradingDate: string;
	startsAt: string;
	endsAt: string;
	evidenceId: string;
};
export type PolicyInput = {
	scope: PolicyScope;
	at: string;
	timezone: string;
	cutoffMinute: number;
	factsComplete: boolean;
	facts: PolicyFact[];
	authorities: string[];
	schedule: {
		complete: boolean;
		venueId: string;
		dates: string[];
		observedAt: string;
		freshUntil: string;
		evidenceId: string;
		events: PolicyOccurrence[];
	};
};
export type PolicyReviewReason =
	| "invalid_input"
	| "capacity"
	| "incomplete_facts"
	| "scope_mismatch"
	| "untrusted_fact"
	| "broken_history"
	| "ambiguous_cutoff"
	| "incomplete_schedule"
	| "invalid_schedule"
	| "ambiguous_events"
	| "conflicting_facts"
	| "no_current_fact"
	| "policy_review_required";
export type PolicyResult =
	| { status: "review"; reason: PolicyReviewReason }
	| {
			status: "selected";
			valueMinor: number;
			currencyMinorDigits: number;
			tax: PriceQualifiers["tax"];
			minimumQuantity: number;
			currency: string;
			unit: string;
			tradingDate: string;
			occurrenceId: string | null;
			condition: PolicyCondition["kind"];
			factIds: string[];
			sourceIds: string[];
			occurrenceEvidenceId: string | null;
			evidenceIds: string[];
			approvalIds: string[];
			scheduleEvidenceId: string;
			reason:
				| "current_default"
				| "event_exception"
				| "explicit_occurrence_override";
	  };
const review = (reason: PolicyReviewReason): PolicyResult => ({
	status: "review",
	reason,
});
const id = (s: unknown): s is string =>
	typeof s === "string" && s.length > 0 && s.length <= 128;
const time = (s: unknown) =>
	typeof s === "string" && s >= "1900-01-01" && s < "2200-01-01"
		? (parseSendSchedule(s)?.getTime() ?? NaN)
		: NaN;
const date = (s: unknown): s is string =>
	typeof s === "string" &&
	s >= "1900-01-01" &&
	s < "2200-01-01" &&
	/^\d{4}-\d{2}-\d{2}$/.test(s) &&
	Number.isFinite(Date.parse(`${s}T00:00:00.000Z`)) &&
	new Date(`${s}T00:00:00.000Z`).toISOString().slice(0, 10) === s;
const dayAfter = (s: string, amount: number) => {
	const d = new Date(`${s}T00:00:00.000Z`);
	d.setUTCDate(d.getUTCDate() + amount);
	return d.toISOString().slice(0, 10);
};
const keys = [
	"organizationId",
	"mailboxId",
	"venueId",
	"audience",
	"subject",
	"unit",
	"currency",
] as const;
const conditionKey = (c: PolicyCondition) =>
	c.kind === "default"
		? "default"
		: c.kind === "event"
			? JSON.stringify(["event", c.tradingDate, c.occurrenceId])
			: JSON.stringify(["override", c.tradingDate, c.occurrenceId]);
function calendar(zone: string) {
	const f = new Intl.DateTimeFormat("en-CA", {
		timeZone: zone,
		calendar: "iso8601",
		numberingSystem: "latn",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	});
	const parts = (ms: number) => {
		const p = Object.fromEntries(
			f.formatToParts(ms).map((v) => [v.type, v.value]),
		);
		return {
			day: `${p.year}-${p.month}-${p.day}`,
			hour: Number(p.hour),
			minute: Number(p.minute),
			second: Number(p.second),
		};
	};
	// Enumerate observed offsets around the calendar day, then verify each exact wall time.
	// Missing/repeated cutoff wall times fail closed; no implicit DST choice.
	const boundary = (day: string, minute: number) => {
		const naive = Date.parse(`${day}T00:00:00.000Z`) + minute * 60000;
		const offsets = new Set<number>();
		for (let h = -36; h <= 36; h += 3) {
			const sample = naive + h * 3600000,
				p = parts(sample);
			offsets.add(
				Date.parse(`${p.day}T00:00:00.000Z`) +
					(p.hour * 3600 + p.minute * 60 + p.second) * 1000 -
					sample,
			);
		}
		const candidates = [...offsets]
			.map((offset) => naive - offset)
			.filter((candidate) => {
				const p = parts(candidate);
				return (
					p.day === day && p.hour * 60 + p.minute === minute && p.second === 0
				);
			});
		return candidates.length === 1 ? candidates[0] : null;
	};
	return { parts, boundary };
}
export function selectPolicy(input: PolicyInput): PolicyResult {
	// Runtime validation is intentional even though callers have a TypeScript contract.
	if (
		!input?.scope ||
		!input.schedule ||
		!Array.isArray(input.facts) ||
		!Array.isArray(input.authorities) ||
		!Array.isArray(input.schedule.events) ||
		!Array.isArray(input.schedule.dates)
	)
		return review("invalid_input");
	if (
		input.facts.length > 1000 ||
		input.authorities.length > 100 ||
		input.schedule.events.length > 100 ||
		input.schedule.dates.length > 366
	)
		return review("capacity");
	const at = time(input.at);
	if (
		!Number.isFinite(at) ||
		!keys.every((k) => id(input.scope[k])) ||
		!validPriceQualifiers(input.scope) ||
		!/^[a-z][a-z0-9_-]{0,31}$/.test(input.scope.unit) ||
		!id(input.timezone) ||
		!Number.isInteger(input.cutoffMinute) ||
		input.cutoffMinute < 0 ||
		input.cutoffMinute >= 1440 ||
		!input.authorities.every(id)
	)
		return review("invalid_input");
	if (input.factsComplete !== true) return review("incomplete_facts");
	let cal: ReturnType<typeof calendar>;
	try {
		cal = calendar(input.timezone);
	} catch {
		return review("invalid_input");
	}
	const localDay = cal.parts(at).day;
	const localCutoff = cal.boundary(localDay, input.cutoffMinute);
	if (localCutoff === null) return review("ambiguous_cutoff");
	const tradingDate = at < localCutoff ? dayAfter(localDay, -1) : localDay;
	const start = cal.boundary(tradingDate, input.cutoffMinute),
		end = cal.boundary(dayAfter(tradingDate, 1), input.cutoffMinute);
	if (start === null || end === null) return review("ambiguous_cutoff");
	const schedule = input.schedule;
	if (
		schedule.complete !== true ||
		schedule.venueId !== input.scope.venueId ||
		!schedule.dates.every(date) ||
		new Set(schedule.dates).size !== schedule.dates.length ||
		!schedule.dates.includes(tradingDate) ||
		!id(schedule.evidenceId) ||
		!Number.isFinite(time(schedule.observedAt)) ||
		time(schedule.observedAt) > at ||
		!Number.isFinite(time(schedule.freshUntil)) ||
		time(schedule.freshUntil) <= at
	)
		return review("incomplete_schedule");
	const events = new Map<string, PolicyOccurrence>();
	for (const e of schedule.events) {
		if (
			!e ||
			!id(e.id) ||
			events.has(e.id) ||
			e.venueId !== input.scope.venueId ||
			!date(e.tradingDate) ||
			!schedule.dates.includes(e.tradingDate) ||
			!id(e.evidenceId) ||
			!Number.isFinite(time(e.startsAt)) ||
			!Number.isFinite(time(e.endsAt)) ||
			time(e.startsAt) >= time(e.endsAt)
		)
			return review("invalid_schedule");
		// An occurrence is approved for one trading date; it cannot drift across cutoffs.
		const a = cal.boundary(e.tradingDate, input.cutoffMinute),
			b = cal.boundary(dayAfter(e.tradingDate, 1), input.cutoffMinute);
		if (a === null || b === null) return review("ambiguous_cutoff");
		if (time(e.startsAt) < a || time(e.endsAt) > b)
			return review("invalid_schedule");
		events.set(e.id, e);
	}
	const tonight = [...events.values()].filter(
		(e) => e.tradingDate === tradingDate,
	);
	if (tonight.length > 1) return review("ambiguous_events"); // No event disambiguation UI yet.
	const occurrence = tonight[0];
	const facts = new Map<string, PolicyFact>();
	for (const f of input.facts) {
		if (
			!f ||
			!id(f.id) ||
			facts.has(f.id) ||
			!id(f.sourceId) ||
			!id(f.evidenceId) ||
			!id(f.approvalId) ||
			!f.condition ||
			!["default", "event", "override"].includes(f.condition.kind) ||
			!Number.isSafeInteger(f.valueMinor) ||
			f.valueMinor < 0 ||
			!Number.isFinite(time(f.validFrom)) ||
			!Number.isFinite(time(f.validUntil)) ||
			time(f.validFrom) >= time(f.validUntil) ||
			!Number.isFinite(time(f.approvedUntil)) ||
			!Number.isFinite(time(f.approvedAt)) ||
			time(f.approvedAt) > at ||
			time(f.approvedAt) >= time(f.approvedUntil) ||
			(f.supersedes !== null && !id(f.supersedes))
		)
			return review("invalid_input");
		if (
			!keys.every((k) => f[k] === input.scope[k]) ||
			f.tax !== input.scope.tax ||
			f.minimumQuantity !== input.scope.minimumQuantity ||
			f.currencyMinorDigits !== input.scope.currencyMinorDigits
		)
			return review("scope_mismatch");
		if (
			!input.authorities.includes(f.authorityId) ||
			f.visibility !== "shared" ||
			!["approved", "revoked"].includes(f.status) ||
			!Number.isFinite(f.confidence) ||
			f.confidence < 0.95 ||
			f.confidence > 1
		)
			return review("untrusted_fact");
		if (
			f.condition.kind === "event" &&
			(!id(f.condition.occurrenceId) || !date(f.condition.tradingDate))
		)
			return review("invalid_input");
		if (
			f.condition.kind === "override" &&
			(!date(f.condition.tradingDate) ||
				(f.condition.occurrenceId !== null && !id(f.condition.occurrenceId)))
		)
			return review("invalid_input");
		if (
			f.condition.kind !== "default" &&
			f.condition.tradingDate === tradingDate &&
			f.condition.occurrenceId !== null &&
			events.get(f.condition.occurrenceId)?.tradingDate !== tradingDate
		)
			return review("incomplete_schedule");
		facts.set(f.id, f);
	}
	const successors = new Map<string, PolicyFact>();
	for (const f of facts.values()) {
		if (f.supersedes) {
			const prior = facts.get(f.supersedes);
			if (
				!prior ||
				successors.has(prior.id) ||
				conditionKey(prior.condition) !== conditionKey(f.condition) ||
				time(f.validFrom) < time(prior.validFrom)
			)
				return review("broken_history");
			successors.set(prior.id, f);
		}
		const seen = new Set<string>();
		let cur: PolicyFact | undefined = f;
		while (cur) {
			if (seen.has(cur.id)) return review("broken_history");
			seen.add(cur.id);
			cur = cur.supersedes ? facts.get(cur.supersedes) : undefined;
		}
	}
	const applicable: PolicyFact[] = [];
	for (const f of facts.values()) {
		if (time(f.validFrom) > at) continue;
		let later = successors.get(f.id),
			superseded = false;
		while (later) {
			if (time(later.validFrom) <= at) {
				superseded = true;
				break;
			}
			later = successors.get(later.id);
		}
		if (superseded || time(f.validUntil) <= at) continue;
		const c = f.condition;
		if (
			c.kind === "default" ||
			(c.kind === "event" &&
				c.tradingDate === tradingDate &&
				c.occurrenceId === occurrence?.id) ||
			(c.kind === "override" &&
				c.tradingDate === tradingDate &&
				c.occurrenceId === (occurrence?.id ?? null))
		) {
			if (f.status === "revoked" || time(f.approvedUntil) <= at)
				return review("policy_review_required");
			applicable.push(f);
		}
	}
	const rank = (f: PolicyFact) =>
		f.condition.kind === "override" ? 2 : f.condition.kind === "event" ? 1 : 0;
	if (!applicable.length) return review("no_current_fact");
	// Contradictory current facts at any applicable tier need explicit human resolution.
	for (const tier of [0, 1, 2])
		if (
			new Set(
				applicable.filter((f) => rank(f) === tier).map((f) => f.valueMinor),
			).size > 1
		)
			return review("conflicting_facts");
	const highest = Math.max(...applicable.map(rank));
	const chosen = applicable
		.filter((f) => rank(f) === highest)
		.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const first = chosen[0];
	return {
		status: "selected",
		valueMinor: first.valueMinor,
		currencyMinorDigits: input.scope.currencyMinorDigits,
		tax: input.scope.tax,
		minimumQuantity: input.scope.minimumQuantity,
		currency: input.scope.currency,
		unit: input.scope.unit,
		tradingDate,
		occurrenceId: occurrence?.id ?? null,
		condition: first.condition.kind,
		factIds: chosen.map((f) => f.id),
		sourceIds: [...new Set(chosen.map((f) => f.sourceId))].sort(),
		occurrenceEvidenceId: occurrence?.evidenceId ?? null,
		evidenceIds: [...new Set(chosen.map((f) => f.evidenceId))].sort(),
		approvalIds: [...new Set(chosen.map((f) => f.approvalId))].sort(),
		scheduleEvidenceId: schedule.evidenceId,
		reason:
			highest === 2
				? "explicit_occurrence_override"
				: highest === 1
					? "event_exception"
					: "current_default",
	};
}
