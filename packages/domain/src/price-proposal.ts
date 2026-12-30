import { type DecisionScope, parseDecisionScope } from "./decision-authority";
import type { FactProposal } from "./fact-proposal";
import { currencyMinorDigits } from "./price-qualifiers";
/** Shared exact-price validation; callers separately enforce statement and condition semantics. */
export function priceProposalBase(
	p: FactProposal,
	conditionKind: DecisionScope["conditionKind"],
) {
	if (
		p.category !== "price" ||
		p.value.kind !== "money_exact" ||
		p.condition.kind !== conditionKind ||
		p.attribution !== "sender_statement" ||
		p.temporal.kind !== "absolute" ||
		!p.temporal.timezone ||
		p.temporal.cutoffMinute === null ||
		p.tax === "unknown" ||
		p.minimumQuantity === null ||
		p.confidence < 0.95
	)
		return null;
	const digits = currencyMinorDigits(p.value.currency);
	if (digits === null) return null;
	const scope = parseDecisionScope({
		venueId: p.venueId,
		audience: p.audience,
		subject: p.subject,
		unit: p.unit,
		currency: p.value.currency,
		currencyMinorDigits: digits,
		tax: p.tax,
		minimumQuantity: p.minimumQuantity,
		conditionKind,
	});
	if (!scope) return null;
	return {
		scope,
		valueMinor: p.value.minor,
		confidence: p.confidence,
		validFrom: p.temporal.validFrom,
		validUntil: p.temporal.validUntil,
		timezone: p.temporal.timezone,
		cutoffMinute: p.temporal.cutoffMinute,
	};
}
