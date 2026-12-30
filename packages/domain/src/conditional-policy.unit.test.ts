import assert from "node:assert/strict";
import { test } from "node:test";
import type { CalendarEvidence } from "./calendar-evidence";
import {
	approvalHistoryDigest,
	conditionalApprovalProposal,
	parseApprovalCondition,
	prepareConditionalApproval,
} from "./conditional-policy";
import { decisionScopeDigest } from "./decision-authority";
import { defaultApprovalProposal } from "./default-approval";

const proposal = () => ({
	subject: "fictional_admission",
	venueId: "synthetic_venue",
	audience: "general_public",
	unit: "person",
	category: "price",
	value: { kind: "money_exact", minor: 2000, currency: "USD" },
	condition: {
		kind: "event",
		tradingDate: "2026-06-01",
		occurrenceId: "night",
	},
	temporal: {
		kind: "absolute",
		validFrom: "2026-01-01T00:00:00.000Z",
		validUntil: "2027-01-01T00:00:00.000Z",
		timezone: "America/New_York",
		cutoffMinute: 240,
	},
	statementKind: "event_exception",
	attribution: "sender_statement",
	tax: "included",
	minimumQuantity: 1,
	confidence: 1,
	reason: "Synthetic explicitly reviewed event price",
	quote: { start: 0, end: 20, digest: "a".repeat(64) },
});
const calendar = (): CalendarEvidence => ({
	venueId: "synthetic_venue",
	timezone: "America/New_York",
	cutoffMinute: 240,
	sourceDescription: "Synthetic owner event calendar",
	sourceReference: "Manual synthetic calendar",
	observedAt: "2026-06-01T12:00:00.000Z",
	freshUntil: "2026-06-02T12:00:00.000Z",
	coverage: [
		{ tradingDate: "2026-06-01", state: "events", occurrenceIds: ["night"] },
		{ tradingDate: "2026-06-02", state: "no_events", occurrenceIds: [] },
	],
	occurrences: [
		{
			id: "night",
			tradingDate: "2026-06-01",
			startsAt: "2026-06-02T01:00:00.000Z",
			endsAt: "2026-06-02T06:00:00.000Z",
			evidenceReference: "Synthetic night evidence",
		},
	],
});
const at = "2026-06-01T14:00:00.000Z";
test("default history identity remains compatible; separate nights and qualifiers cannot share conditional ancestry", () => {
	const f = conditionalApprovalProposal(proposal());
	assert(f);
	const d = { ...f.scope, conditionKind: "default" as const };
	assert.equal(
		approvalHistoryDigest(d, { kind: "default" }),
		decisionScopeDigest(d),
	);
	const original = approvalHistoryDigest(f.scope, f.condition);
	assert(original);
	assert.notEqual(original, decisionScopeDigest(f.scope));
	for (const condition of [
		{ ...f.condition, tradingDate: "2026-06-02" },
		{ ...f.condition, occurrenceId: "another" },
	])
		assert.notEqual(approvalHistoryDigest(f.scope, condition), original);
	for (const patch of [
		{ tax: "excluded" },
		{ minimumQuantity: 2 },
		{ audience: "members" },
		{ venueId: "another_venue" },
	])
		assert.notEqual(
			approvalHistoryDigest({ ...f.scope, ...patch }, f.condition),
			original,
		);
	assert.equal(approvalHistoryDigest(d, f.condition), null);
	assert.equal(
		approvalHistoryDigest(
			{ ...f.scope, unreviewedCondition: "extra" },
			f.condition,
		),
		null,
	);
});
test("event and override statements cannot be converted into one another or a default", () => {
	const p = proposal();
	assert(conditionalApprovalProposal(p));
	assert.equal(defaultApprovalProposal(p), null);
	assert.equal(
		conditionalApprovalProposal({ ...p, statementKind: "general_policy" }),
		null,
	);
	assert.equal(
		conditionalApprovalProposal({ ...p, statementKind: "temporary_override" }),
		null,
	);
	const override = {
		...p,
		value: { ...p.value, minor: 1500 },
		condition: { ...p.condition, kind: "override" },
		statementKind: "temporary_override",
	};
	const f = conditionalApprovalProposal(override);
	assert(f);
	assert.equal(f.valueMinor, 1500);
	assert.equal(defaultApprovalProposal(override), null);
	assert.notEqual(
		approvalHistoryDigest(f.scope, f.condition),
		approvalHistoryDigest(f.scope, { ...f.condition, occurrenceId: null }),
	);
	for (const patch of [
		{ statementKind: "quotation" },
		{ attribution: "unclear" },
		{ tax: "unknown" },
		{ confidence: 0.5 },
		{ minimumQuantity: null },
	])
		assert.equal(conditionalApprovalProposal({ ...p, ...patch }), null);
});
test("full overnight trading-window coverage is retained, never silently expanded", () => {
	const p = proposal(),
		r = prepareConditionalApproval(p, calendar(), at);
	assert(r);
	assert.equal(r.windowStart, "2026-06-01T08:00:00.000Z");
	assert.equal(r.windowEnd, "2026-06-02T08:00:00.000Z");
	assert.equal(r.fact.validFrom, p.temporal.validFrom);
	assert.equal(r.fact.validUntil, p.temporal.validUntil);
	assert.equal(
		prepareConditionalApproval(
			{
				...p,
				temporal: { ...p.temporal, validFrom: "2026-06-01T09:00:00.000Z" },
			},
			calendar(),
			at,
		),
		null,
	);
	assert.equal(
		prepareConditionalApproval(
			{
				...p,
				temporal: { ...p.temporal, validUntil: "2026-06-02T07:00:00.000Z" },
			},
			calendar(),
			at,
		),
		null,
	);
});
test("conditional approval needs exact covered date, unique occurrence and matching timezone", () => {
	const p = proposal();
	for (const patch of [
		{ occurrenceId: "unknown" },
		{ tradingDate: "2026-06-02" },
		{ tradingDate: null },
		{ occurrenceId: null },
	])
		assert.equal(
			prepareConditionalApproval(
				{ ...p, condition: { ...p.condition, ...patch } },
				calendar(),
				at,
			),
			null,
		);
	assert.equal(
		prepareConditionalApproval(
			{ ...p, temporal: { ...p.temporal, timezone: "UTC" } },
			calendar(),
			at,
		),
		null,
	);
	const c = calendar();
	c.occurrences.push({
		id: "afternoon",
		tradingDate: "2026-06-01",
		startsAt: "2026-06-01T18:00:00.000Z",
		endsAt: "2026-06-01T20:00:00.000Z",
		evidenceReference: "Synthetic afternoon",
	});
	c.coverage[0].occurrenceIds.push("afternoon");
	assert.equal(prepareConditionalApproval(p, c, at), null);
});
test("null-occurrence overrides require explicit no-event coverage", () => {
	const p = proposal(),
		override = {
			...p,
			condition: {
				kind: "override",
				tradingDate: "2026-06-01",
				occurrenceId: null,
			},
			statementKind: "temporary_override",
		};
	assert.equal(prepareConditionalApproval(override, calendar(), at), null);
	const c = calendar();
	c.coverage[0] = {
		tradingDate: "2026-06-01",
		state: "no_events",
		occurrenceIds: [],
	};
	c.occurrences = [];
	assert(prepareConditionalApproval(override, c, at));
	assert.equal(
		prepareConditionalApproval(
			{
				...override,
				condition: { ...override.condition, occurrenceId: "night" },
			},
			c,
			at,
		),
		null,
	);
});
test("DST trading windows retain their actual duration and ambiguous cutoffs are rejected", () => {
	for (const [day, start, end, observed, eventStart, eventEnd, hours] of [
		[
			"2026-03-07",
			"2026-03-07T09:00:00.000Z",
			"2026-03-08T08:00:00.000Z",
			"2026-03-07T10:00:00.000Z",
			"2026-03-08T01:00:00.000Z",
			"2026-03-08T07:00:00.000Z",
			23,
		],
		[
			"2026-10-31",
			"2026-10-31T08:00:00.000Z",
			"2026-11-01T09:00:00.000Z",
			"2026-10-31T10:00:00.000Z",
			"2026-11-01T05:00:00.000Z",
			"2026-11-01T08:00:00.000Z",
			25,
		],
	] as const) {
		const p = proposal(),
			c = calendar();
		p.condition.tradingDate = day;
		p.temporal.validFrom = start;
		p.temporal.validUntil = end;
		c.observedAt = observed;
		c.freshUntil = new Date(Date.parse(observed) + 86400000).toISOString();
		c.coverage = [
			{ tradingDate: day, state: "events", occurrenceIds: ["night"] },
		];
		c.occurrences = [
			{
				...c.occurrences[0],
				tradingDate: day,
				startsAt: eventStart,
				endsAt: eventEnd,
			},
		];
		const r = prepareConditionalApproval(p, c, observed);
		assert(r);
		assert.equal(
			(Date.parse(r.windowEnd) - Date.parse(r.windowStart)) / 3600000,
			hours,
		);
		c.cutoffMinute = day === "2026-03-07" ? 150 : 90;
		p.temporal.cutoffMinute = c.cutoffMinute;
		assert.equal(prepareConditionalApproval(p, c, observed), null);
	}
});
test("ended dates, stale or future observations and unusable future windows are rejected", () => {
	const p = proposal(),
		c = calendar();
	assert.equal(
		prepareConditionalApproval(p, c, "2026-06-02T08:00:00.000Z"),
		null,
	);
	assert.equal(
		prepareConditionalApproval(
			p,
			{ ...c, observedAt: "2026-06-01T15:00:00.000Z" },
			at,
		),
		null,
	);
	assert.equal(
		prepareConditionalApproval(p, { ...c, freshUntil: at }, at),
		null,
	);
	const future = {
		...p,
		condition: { ...p.condition, tradingDate: "2026-06-03" },
	};
	c.coverage = [
		{ tradingDate: "2026-06-03", state: "events", occurrenceIds: ["night"] },
	];
	c.occurrences = [
		{
			...c.occurrences[0],
			tradingDate: "2026-06-03",
			startsAt: "2026-06-03T20:00:00.000Z",
			endsAt: "2026-06-04T02:00:00.000Z",
		},
	];
	assert.equal(prepareConditionalApproval(future, c, at), null);
});
test("condition identities reject unknown fields and invalid calendar dates", () => {
	assert.equal(
		parseApprovalCondition({ kind: "default", tradingDate: "2026-06-01" }),
		null,
	);
	assert.equal(
		parseApprovalCondition({
			kind: "event",
			tradingDate: "2026-02-30",
			occurrenceId: "night",
		}),
		null,
	);
	assert.equal(
		parseApprovalCondition({
			kind: "event",
			tradingDate: "2026-06-01",
			occurrenceId: "n".repeat(65),
		}),
		null,
	);
	assert.equal(
		parseApprovalCondition({
			kind: "override",
			tradingDate: "2026-06-01",
			occurrenceId: null,
			unreviewed: true,
		}),
		null,
	);
});
