import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
	type CalendarEvidence,
	parseCalendarEvidence,
} from "./calendar-evidence";
import { parseCalendarCommand } from "./calendar-store";
import { planPolicyHistory } from "./policy-selection";

const fixture = (): CalendarEvidence => ({
	venueId: "synthetic_venue",
	timezone: "America/New_York",
	cutoffMinute: 240,
	sourceDescription: "Owner reviewed fictional venue calendar",
	sourceReference: "Manual schedule revision June 1",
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
			evidenceReference: "Manual event schedule night",
		},
	],
});
test("calendar records explicit no-event coverage and overnight occurrence identity", () => {
	const f = fixture();
	assert.deepEqual(parseCalendarEvidence(f), f);
	f.coverage.reverse();
	assert.deepEqual(parseCalendarEvidence(f)?.coverage, fixture().coverage);
});
test("calendar rejects undeclared, duplicate and contradictory coverage", () => {
	for (const mutate of [
		(f: CalendarEvidence) => f.coverage.push(f.coverage[0]),
		(f: CalendarEvidence) => f.coverage[0].occurrenceIds.push("night"),
		(f: CalendarEvidence) => {
			f.coverage[0].state = "no_events";
		},
		(f: CalendarEvidence) => {
			f.coverage = [];
		},
		(f: CalendarEvidence) => {
			f.coverage[0].occurrenceIds = ["missing"];
		},
		(f: CalendarEvidence) => {
			f.occurrences[0].tradingDate = "2026-06-03";
		},
		(f: CalendarEvidence) => f.occurrences.push(f.occurrences[0]),
	]) {
		const f = fixture();
		mutate(f);
		assert.equal(parseCalendarEvidence(f), null);
	}
	const f = fixture();
	assert.equal(
		parseCalendarEvidence({
			...f,
			coverage: [{ ...f.coverage[1], state: "events" }],
		}),
		null,
	);
});
test("calendar intervals must fit their trading window and cannot overlap", () => {
	for (const patch of [
		{ startsAt: "2026-06-01T07:00:00.000Z" },
		{ endsAt: "2026-06-02T09:00:00.000Z" },
		{ endsAt: "2026-06-02T01:00:00.000Z" },
		{ startsAt: "tonight" },
	]) {
		const f = fixture();
		Object.assign(f.occurrences[0], patch);
		assert.equal(parseCalendarEvidence(f), null);
	}
	const f = fixture();
	f.occurrences.push({ ...f.occurrences[0], id: "overlap" });
	f.coverage[0].occurrenceIds.push("overlap");
	assert.equal(parseCalendarEvidence(f), null);
});
test("DST missing/repeated cutoffs fail closed while overnight daylight changes remain valid", () => {
	for (const [day, cutoff] of [
		["2026-03-08", 150],
		["2026-11-01", 90],
	] as const) {
		const f = fixture();
		f.cutoffMinute = cutoff;
		f.coverage = [{ tradingDate: day, state: "no_events", occurrenceIds: [] }];
		f.occurrences = [];
		assert.equal(parseCalendarEvidence(f), null);
	}
	for (const [day, start, end] of [
		["2026-03-07", "2026-03-08T06:00:00.000Z", "2026-03-08T07:30:00.000Z"],
		["2026-10-31", "2026-11-01T05:00:00.000Z", "2026-11-01T08:00:00.000Z"],
	]) {
		const f = fixture();
		f.coverage = [
			{ tradingDate: day, state: "events", occurrenceIds: ["night"] },
		];
		f.occurrences[0] = {
			...f.occurrences[0],
			tradingDate: day,
			startsAt: start,
			endsAt: end,
		};
		assert(parseCalendarEvidence(f));
	}
});
test("multiple non-overlapping occurrences stay explicitly ambiguous to policy selection", () => {
	const f = fixture();
	f.occurrences.push({
		id: "afternoon",
		tradingDate: "2026-06-01",
		startsAt: "2026-06-01T18:00:00.000Z",
		endsAt: "2026-06-01T20:00:00.000Z",
		evidenceReference: "Manual afternoon schedule",
	});
	f.coverage[0].occurrenceIds.push("afternoon");
	assert(parseCalendarEvidence(f));
	const input = {
		scope: {
			organizationId: "org",
			mailboxId: "box",
			venueId: f.venueId,
			audience: "public",
			subject: "price",
			unit: "person",
			currency: "USD",
			currencyMinorDigits: 2,
			tax: "included" as const,
			minimumQuantity: 1,
		},
		at: "2026-06-02T02:00:00.000Z",
		timezone: f.timezone,
		cutoffMinute: f.cutoffMinute,
		historyComplete: true,
		history: [],
		schedule: {
			complete: true,
			venueId: f.venueId,
			dates: f.coverage.map((d) => d.tradingDate),
			observedAt: f.observedAt,
			freshUntil: f.freshUntil,
			evidenceId: "calendar-revision",
			events: f.occurrences.map((e) => ({
				...e,
				venueId: f.venueId,
				evidenceId: `calendar-revision:${e.id}`,
			})),
		},
	};
	assert.deepEqual(planPolicyHistory(input), {
		status: "review",
		reason: "ambiguous_events",
	});
	input.schedule.dates = [];
	assert.deepEqual(planPolicyHistory(input), {
		status: "review",
		reason: "incomplete_schedule",
	});
});
test("calendar freshness, references and shape are bounded", () => {
	for (const patch of [
		{ freshUntil: "2026-06-03T12:00:00.000Z" },
		{ sourceReference: "https://user:password@example.test/calendar" },
		{ sourceReference: "https://example.test/calendar?token=secret" },
		{ sourceReference: "http://example.test/calendar" },
		{ timezone: "Unknown/Zone" },
		{ cutoffMinute: 1440 },
		{ venueId: "" },
	])
		assert.equal(parseCalendarEvidence({ ...fixture(), ...patch }), null);
	assert(
		parseCalendarEvidence({
			...fixture(),
			sourceReference: "https://example.test/calendar",
		}),
	);
	assert.equal(
		parseCalendarEvidence({ ...fixture(), automaticVerification: true }),
		null,
	);
});
test("attestation requires authority and completeness confirmations; disable does not need expired content", () => {
	const c = {
		operationId: randomUUID(),
		venueId: "synthetic_venue",
		expectedVersion: 0,
		reason: "Reviewed manual calendar",
		action: "attest",
		configuration: fixture(),
		confirmVenueAuthority: true,
		confirmCompleteCoverage: true,
	};
	assert(parseCalendarCommand(c));
	assert.equal(
		parseCalendarCommand({ ...c, confirmVenueAuthority: false }),
		null,
	);
	assert.equal(
		parseCalendarCommand({ ...c, confirmCompleteCoverage: undefined }),
		null,
	);
	assert(
		parseCalendarCommand({ ...c, action: "disable", configuration: undefined }),
	);
});

test("calendar venue identity matches the established 128-character policy scope", () => {
	const venueId = "v".repeat(128),
		configuration = { ...fixture(), venueId };
	assert(parseCalendarEvidence(configuration));
	assert(
		parseCalendarCommand({
			operationId: randomUUID(),
			venueId,
			expectedVersion: 0,
			reason: "Maximum existing venue identifier",
			action: "attest",
			configuration,
			confirmVenueAuthority: true,
			confirmCompleteCoverage: true,
		}),
	);
	assert.equal(
		parseCalendarEvidence({ ...configuration, venueId: `${venueId}x` }),
		null,
	);
});
