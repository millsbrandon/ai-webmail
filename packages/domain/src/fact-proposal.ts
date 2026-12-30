import { selectSourceFragment } from "./source-selection";
export type ProposedValue =
	| { kind: "money_exact"; minor: number; currency: string }
	| {
			kind: "money_range";
			minimumMinor: number;
			maximumMinor: number;
			currency: string;
	  }
	| { kind: "text"; text: string }
	| { kind: "unknown"; explanation: string };
export type ProposedCondition =
	| { kind: "default" }
	| { kind: "event"; occurrenceId: string | null; tradingDate: string | null }
	| {
			kind: "override";
			occurrenceId: string | null;
			tradingDate: string | null;
	  }
	| { kind: "unresolved"; description: string };
export type ProposedTime =
	| {
			kind: "absolute";
			validFrom: string;
			validUntil: string;
			timezone: string | null;
			cutoffMinute: number | null;
	  }
	| {
			kind: "unresolved";
			expression: string;
			referenceAt: string | null;
			timezone: string | null;
			cutoffMinute: number | null;
	  };
export const statementKinds = [
	"general_policy",
	"event_exception",
	"temporary_override",
	"quotation",
	"estimate",
	"one_off_offer",
	"uncertain",
] as const;
export type FactProposal = {
	subject: string;
	venueId: string;
	audience: string;
	unit: string;
	category: "price" | "service" | "policy";
	value: ProposedValue;
	condition: ProposedCondition;
	temporal: ProposedTime;
	statementKind: (typeof statementKinds)[number];
	attribution: "sender_statement" | "quoted_third_party" | "unclear";
	tax: "included" | "excluded" | "unknown" | "not_applicable";
	minimumQuantity: number | null;
	confidence: number;
	reason: string;
	quote: { start: number; end: number; digest: string };
};
const text = (v: unknown, max: number): v is string =>
	typeof v === "string" &&
	v.trim().length > 0 &&
	Buffer.byteLength(v) <= max &&
	Buffer.from(v).toString("utf8") === v &&
	!Array.from(v).some(
		(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
	);
const key = (v: unknown): v is string =>
	typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(v);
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
const minor = (v: unknown): v is number =>
	Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= 1000000000000;
const currency = (v: unknown): v is string =>
	typeof v === "string" && /^[A-Z]{3}$/.test(v);
function timezone(v: unknown): v is string | null {
	if (v === null) return true;
	if (
		typeof v !== "string" ||
		v.length > 100 ||
		!/^(?:UTC|[A-Za-z_]+\/[A-Za-z0-9_+/-]+)$/.test(v)
	)
		return false;
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: v }).format(0);
		return true;
	} catch {
		return false;
	}
}
/** Bounded explicit extraction proposal only. Values/scope are asserted by the proposer, never inferred from mail text. */
export function parseFactProposal(input: unknown): FactProposal | null {
	if (!object(input)) return null;
	const v = input;
	if (
		!key(v.subject) ||
		!key(v.venueId) ||
		!key(v.audience) ||
		!key(v.unit) ||
		!["price", "service", "policy"].includes(v.category as string) ||
		!statementKinds.includes(
			v.statementKind as FactProposal["statementKind"],
		) ||
		!["sender_statement", "quoted_third_party", "unclear"].includes(
			v.attribution as string,
		) ||
		!["included", "excluded", "unknown", "not_applicable"].includes(
			v.tax as string,
		) ||
		!(
			v.minimumQuantity === null ||
			(Number.isSafeInteger(v.minimumQuantity) &&
				Number(v.minimumQuantity) >= 1 &&
				Number(v.minimumQuantity) <= 100000)
		) ||
		typeof v.confidence !== "number" ||
		!Number.isFinite(v.confidence) ||
		v.confidence < 0 ||
		v.confidence > 1 ||
		!text(v.reason, 1000) ||
		!object(v.value) ||
		!object(v.condition) ||
		!object(v.temporal) ||
		!object(v.quote)
	)
		return null;
	const x = v.value;
	let value: ProposedValue;
	if (x.kind === "money_exact" && minor(x.minor) && currency(x.currency))
		value = { kind: x.kind, minor: x.minor, currency: x.currency };
	else if (
		x.kind === "money_range" &&
		minor(x.minimumMinor) &&
		minor(x.maximumMinor) &&
		x.minimumMinor < x.maximumMinor &&
		currency(x.currency)
	)
		value = {
			kind: x.kind,
			minimumMinor: x.minimumMinor,
			maximumMinor: x.maximumMinor,
			currency: x.currency,
		};
	else if (x.kind === "text" && text(x.text, 2000))
		value = { kind: x.kind, text: x.text };
	else if (x.kind === "unknown" && text(x.explanation, 1000))
		value = { kind: x.kind, explanation: x.explanation };
	else return null;
	const c = v.condition;
	let condition: ProposedCondition;
	if (c.kind === "default") condition = { kind: c.kind };
	else if (
		(c.kind === "event" || c.kind === "override") &&
		(c.occurrenceId === null || key(c.occurrenceId)) &&
		(c.tradingDate === null || date(c.tradingDate))
	)
		condition = {
			kind: c.kind,
			occurrenceId: c.occurrenceId,
			tradingDate: c.tradingDate,
		};
	else if (c.kind === "unresolved" && text(c.description, 1000))
		condition = { kind: c.kind, description: c.description };
	else return null;
	const t = v.temporal;
	if (
		!timezone(t.timezone) ||
		!(
			t.cutoffMinute === null ||
			(Number.isSafeInteger(t.cutoffMinute) &&
				Number(t.cutoffMinute) >= 0 &&
				Number(t.cutoffMinute) < 1440)
		)
	)
		return null;
	const timeBase = {
		timezone: t.timezone,
		cutoffMinute: t.cutoffMinute as number | null,
	};
	let temporal: ProposedTime;
	if (
		t.kind === "absolute" &&
		instant(t.validFrom) &&
		instant(t.validUntil) &&
		Date.parse(t.validFrom) < Date.parse(t.validUntil)
	)
		temporal = {
			kind: t.kind,
			...timeBase,
			validFrom: t.validFrom,
			validUntil: t.validUntil,
		};
	else if (
		t.kind === "unresolved" &&
		text(t.expression, 1000) &&
		(t.referenceAt === null || instant(t.referenceAt))
	)
		temporal = {
			kind: t.kind,
			...timeBase,
			expression: t.expression,
			referenceAt: t.referenceAt,
		};
	else return null;
	const q = v.quote;
	if (
		!Number.isSafeInteger(q.start) ||
		!Number.isSafeInteger(q.end) ||
		Number(q.start) < 0 ||
		Number(q.end) <= Number(q.start) ||
		Number(q.end) > 8192 ||
		typeof q.digest !== "string" ||
		!/^[a-f0-9]{64}$/.test(q.digest)
	)
		return null;
	return {
		subject: v.subject,
		venueId: v.venueId,
		audience: v.audience,
		unit: v.unit,
		category: v.category as FactProposal["category"],
		value,
		condition,
		temporal,
		statementKind: v.statementKind as FactProposal["statementKind"],
		attribution: v.attribution as FactProposal["attribution"],
		tax: v.tax as FactProposal["tax"],
		minimumQuantity: v.minimumQuantity as number | null,
		confidence: v.confidence,
		reason: v.reason,
		quote: { start: Number(q.start), end: Number(q.end), digest: q.digest },
	};
}
export type ProposalReviewReason =
	| "interpretation_not_verified"
	| "authority_not_established"
	| "scope_not_verified"
	| "currency_not_verified"
	| "source_not_general_authority"
	| "attribution_uncertain"
	| "value_unresolved"
	| "condition_unresolved"
	| "time_unresolved"
	| "timezone_unresolved"
	| "tax_unresolved"
	| "low_confidence"
	| "statement_scope_conflict";
/** Quote validation proves only exact selected text. Every result remains pending and requires separate authority/adoption checks. */
export function prepareFactProposal(input: unknown, sharedFragment: unknown) {
	const proposal = parseFactProposal(input);
	if (
		!proposal ||
		typeof sharedFragment !== "string" ||
		Buffer.byteLength(sharedFragment) > 8192
	)
		return null;
	const quote = selectSourceFragment(
		sharedFragment,
		proposal.quote.start,
		proposal.quote.end,
		proposal.quote.digest,
	);
	if (!quote || Buffer.byteLength(quote.text) > 2048) return null;
	const reviewReasons: ProposalReviewReason[] = [
		"authority_not_established",
		"interpretation_not_verified",
		"scope_not_verified",
	];
	if (proposal.value.kind.startsWith("money_"))
		reviewReasons.push("currency_not_verified");
	if (
		["quotation", "estimate", "one_off_offer", "uncertain"].includes(
			proposal.statementKind,
		)
	)
		reviewReasons.push("source_not_general_authority");
	if (proposal.attribution !== "sender_statement")
		reviewReasons.push("attribution_uncertain");
	if (
		proposal.value.kind === "unknown" ||
		proposal.value.kind === "money_range" ||
		(proposal.category === "price" && proposal.value.kind !== "money_exact")
	)
		reviewReasons.push("value_unresolved");
	if (
		proposal.condition.kind === "unresolved" ||
		((proposal.condition.kind === "event" ||
			proposal.condition.kind === "override") &&
			(!proposal.condition.tradingDate ||
				(proposal.condition.kind === "event" &&
					!proposal.condition.occurrenceId)))
	)
		reviewReasons.push("condition_unresolved");
	if (proposal.temporal.kind === "unresolved")
		reviewReasons.push("time_unresolved");
	if (!proposal.temporal.timezone || proposal.temporal.cutoffMinute === null)
		reviewReasons.push("timezone_unresolved");
	if (proposal.tax === "unknown") reviewReasons.push("tax_unresolved");
	if (proposal.confidence < 0.95) reviewReasons.push("low_confidence");
	if (
		(proposal.statementKind === "event_exception" &&
			proposal.condition.kind !== "event") ||
		(proposal.statementKind === "temporary_override" &&
			proposal.condition.kind !== "override") ||
		(proposal.statementKind === "general_policy" &&
			proposal.condition.kind !== "default")
	)
		reviewReasons.push("statement_scope_conflict");
	return {
		state: "pending_review" as const,
		proposal,
		quoteText: quote.text,
		reviewReasons,
	};
}
