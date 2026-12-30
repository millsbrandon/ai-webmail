import assert from "node:assert/strict";
import { test } from "node:test";
import type { CalendarCoverage } from "./calendar-evidence";
import { planNoEventDefault } from "./no-event-selection";
import type { PolicyPlanInput } from "./policy-selection";

const scope = {
	organizationId: "org",
	mailboxId: "box",
	venueId: "venue",
	audience: "public",
	subject: "synthetic_price",
	unit: "person",
	currency: "USD",
	currencyMinorDigits: 2,
	tax: "included" as const,
	minimumQuantity: 1,
};
test("after-wait planning across a trading cutoff rejects an event or unknown next date", async () => {
	for (const next of ["event", "unknown"]) {
		const metadata: PolicyPlanInput = {
			scope,
			timezone: "America/New_York",
			cutoffMinute: 240,
			at: "2026-06-02T07:59:59.900Z",
			historyComplete: true,
			history: [
				{
					...scope,
					id: "default",
					declaredAt: "2026-01-01T00:00:00.000Z",
					validFrom: "2026-01-01T00:00:00.000Z",
					validUntil: "2027-01-01T00:00:00.000Z",
					supersedes: null,
					condition: { kind: "default" },
				},
			],
			schedule: {
				complete: true,
				venueId: "venue",
				dates: next === "event" ? ["2026-06-01", "2026-06-02"] : ["2026-06-01"],
				observedAt: "2026-06-01T12:00:00.000Z",
				freshUntil: "2026-06-02T12:00:00.000Z",
				evidenceId: "calendar",
				events:
					next === "event"
						? [
								{
									id: "night",
									venueId: "venue",
									tradingDate: "2026-06-02",
									startsAt: "2026-06-02T20:00:00.000Z",
									endsAt: "2026-06-03T02:00:00.000Z",
									evidenceId: "calendar-night",
								},
							]
						: [],
			},
		};
		const coverage: CalendarCoverage[] = [
			{ tradingDate: "2026-06-01", state: "no_events", occurrenceIds: [] },
		];
		if (next === "event")
			coverage.push({
				tradingDate: "2026-06-02",
				state: "events",
				occurrenceIds: ["night"],
			});
		assert.equal(planNoEventDefault(metadata, coverage).status, "planned");
		await Promise.resolve();
		metadata.at = "2026-06-02T08:00:00.100Z";
		const after = planNoEventDefault(metadata, coverage);
		assert.equal(after.status, "review");
		assert(!JSON.stringify(after).includes("valueMinor"));
	}
});
test("explicit no-event evidence must match calendar occurrence evidence", () => {
	const scopeInput: PolicyPlanInput = {
		scope,
		timezone: "UTC",
		cutoffMinute: 0,
		at: "2026-06-02T12:00:00.000Z",
		historyComplete: true,
		history: [
			{
				...scope,
				id: "default",
				declaredAt: "2026-01-01T00:00:00.000Z",
				validFrom: "2026-01-01T00:00:00.000Z",
				validUntil: "2027-01-01T00:00:00.000Z",
				supersedes: null,
				condition: { kind: "default" },
			},
		],
		schedule: {
			complete: true,
			venueId: "venue",
			dates: ["2026-06-02"],
			observedAt: "2026-06-02T00:00:00.000Z",
			freshUntil: "2026-06-03T00:00:00.000Z",
			evidenceId: "calendar",
			events: [
				{
					id: "event",
					venueId: "venue",
					tradingDate: "2026-06-02",
					startsAt: "2026-06-02T12:00:00.000Z",
					endsAt: "2026-06-02T13:00:00.000Z",
					evidenceId: "calendar-event",
				},
			],
		},
	};
	assert.deepEqual(
		planNoEventDefault(scopeInput, [
			{ tradingDate: "2026-06-02", state: "no_events", occurrenceIds: [] },
		]),
		{ status: "review", reason: "event_policy_not_supported" },
	);
});

test("legacy no-event planning rechecks a newly applicable null override across cutoff", () => {
	const defaultNode = {
		...scope,
		id: "default",
		declaredAt: "2026-01-01T00:00:00.000Z",
		validFrom: "2026-01-01T00:00:00.000Z",
		validUntil: "2027-01-01T00:00:00.000Z",
		supersedes: null,
		condition: { kind: "default" as const },
	};
	const m: PolicyPlanInput = {
		scope,
		timezone: "UTC",
		cutoffMinute: 0,
		at: "2026-06-01T23:59:59.900Z",
		historyComplete: true,
		history: [
			defaultNode,
			{
				...defaultNode,
				id: "override",
				condition: {
					kind: "override",
					tradingDate: "2026-06-02",
					occurrenceId: null,
				},
			},
		],
		schedule: {
			complete: true,
			venueId: "venue",
			dates: ["2026-06-01", "2026-06-02"],
			observedAt: "2026-06-01T12:00:00.000Z",
			freshUntil: "2026-06-02T12:00:00.000Z",
			evidenceId: "calendar",
			events: [],
		},
	};
	const coverage: CalendarCoverage[] = m.schedule.dates.map((tradingDate) => ({
		tradingDate,
		state: "no_events",
		occurrenceIds: [],
	}));
	assert.equal(planNoEventDefault(m, coverage).status, "planned");
	m.at = "2026-06-02T00:00:00.100Z";
	assert.deepEqual(planNoEventDefault(m, coverage), {
		status: "review",
		reason: "event_policy_not_supported",
	});
});
