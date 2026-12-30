import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type PolicyInput as EvidenceInput,
	type PolicyCondition,
	type PolicyScope,
	selectPolicy as selectEvidencePolicy,
} from "./policy-selection";

type PolicyFact = PolicyScope & {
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
type PolicyInput = Omit<
	EvidenceInput,
	"history" | "eligibility" | "historyComplete" | "eligibilityComplete"
> & { facts: PolicyFact[]; factsComplete: boolean };
const selectPolicy = (input: PolicyInput) => {
	const { facts: _facts, factsComplete: _complete, ...base } = input;
	return selectEvidencePolicy({
		...base,
		historyComplete: input.factsComplete,
		eligibilityComplete: true,
		history: input.facts.map((f) => ({
			organizationId: f.organizationId,
			mailboxId: f.mailboxId,
			venueId: f.venueId,
			audience: f.audience,
			subject: f.subject,
			unit: f.unit,
			currency: f.currency,
			currencyMinorDigits: f.currencyMinorDigits,
			tax: f.tax,
			minimumQuantity: f.minimumQuantity,
			id: f.id,
			declaredAt: f.approvedAt,
			validFrom: f.validFrom,
			validUntil: f.validUntil,
			supersedes: f.supersedes,
			condition: f.condition,
		})),
		eligibility: input.facts.map((f) =>
			f.status === "revoked" || f.visibility !== "shared"
				? {
						nodeId: f.id,
						state: "unavailable" as const,
						reason:
							f.status === "revoked"
								? ("approval_revoked" as const)
								: ("source_withdrawn" as const),
					}
				: {
						nodeId: f.id,
						state: "eligible" as const,
						valueMinor: f.valueMinor,
						sourceId: f.sourceId,
						evidenceId: f.evidenceId,
						authorityId: f.authorityId,
						approvalId: f.approvalId,
						approvedAt: f.approvedAt,
						eligibleUntil: f.approvedUntil,
						confidence: f.confidence,
					},
		),
	});
};

const scope = {
	organizationId: "org",
	mailboxId: "box",
	venueId: "venue",
	audience: "general_public",
	subject: "synthetic_locker",
	unit: "locker",
	currency: "USD",
	currencyMinorDigits: 2,
	tax: "included" as const,
	minimumQuantity: 1,
};
const fact = (
	id: string,
	valueMinor: number,
	patch: Partial<PolicyFact> = {},
): PolicyFact => ({
	...scope,
	id,
	valueMinor,
	sourceId: "synthetic-only",
	evidenceId: `evidence-${id}`,
	approvalId: `approval-${id}`,
	approvedAt: "2026-01-01T00:00:00.000Z",
	authorityId: "approved-owner",
	status: "approved",
	visibility: "shared",
	confidence: 1,
	validFrom: "2026-01-01T00:00:00.000Z",
	validUntil: "2027-01-01T00:00:00.000Z",
	approvedUntil: "2027-01-01T00:00:00.000Z",
	supersedes: null,
	condition: { kind: "default" },
	...patch,
});
const fixture = (): PolicyInput => ({
	scope,
	at: "2026-06-02T02:00:00.000Z",
	timezone: "America/New_York",
	cutoffMinute: 240,
	factsComplete: true,
	authorities: ["approved-owner"],
	facts: [fact("default-15", 1500)],
	schedule: {
		complete: true,
		venueId: "venue",
		dates: ["2026-06-01", "2026-06-02"],
		observedAt: "2026-01-01T00:00:00.000Z",
		freshUntil: "2027-01-01T00:00:00.000Z",
		evidenceId: "synthetic-calendar",
		events: [],
	},
});
const addEvent = (input: PolicyInput) => {
	input.schedule.events.push({
		id: "night",
		venueId: "venue",
		tradingDate: "2026-06-01",
		startsAt: "2026-06-01T23:00:00.000Z",
		endsAt: "2026-06-02T07:00:00.000Z",
		evidenceId: "synthetic-night",
	});
	input.facts.push(
		fact("event-20", 2000, {
			condition: {
				kind: "event",
				occurrenceId: "night",
				tradingDate: "2026-06-01",
			},
		}),
	);
};
const selected = (input: PolicyInput, value: number, kind = "default") => {
	const r = selectPolicy(input);
	assert.equal(r.status, "selected");
	if (r.status === "selected") {
		assert.equal(r.valueMinor, value);
		assert.equal(r.condition, kind);
	}
	return r;
};
test("synthetic K02 prices distinguish global revision, event exception and explicit occurrence override", () => {
	const global = fixture();
	global.facts.push(
		fact("default-20", 2000, {
			supersedes: "default-15",
			validFrom: "2026-05-01T00:00:00.000Z",
		}),
	);
	selected(global, 2000);
	const event = fixture();
	addEvent(event);
	selected(event, 2000, "event");
	event.at = "2026-06-03T02:00:00.000Z";
	selected(event, 1500);
	event.at = "2026-06-02T02:00:00.000Z";
	event.facts.push(
		fact("tonight-15", 1500, {
			condition: {
				kind: "override",
				tradingDate: "2026-06-01",
				occurrenceId: "night",
			},
			validFrom: "2026-06-01T08:00:00.000Z",
			validUntil: "2026-06-02T08:00:00.000Z",
		}),
	);
	const r = selected(event, 1500, "override");
	if (r.status === "selected") {
		assert.deepEqual(r.factIds, ["tonight-15"]);
		assert.deepEqual(r.evidenceIds, ["evidence-tonight-15"]);
		assert.equal(r.occurrenceId, "night");
		assert.equal(r.tradingDate, "2026-06-01");
	}
	event.facts.reverse();
	assert.deepEqual(selectPolicy(event), r);
	event.at = "2026-06-03T02:00:00.000Z";
	selected(event, 1500);
});
test("expired replacement never resurrects superseded default; expired exception reveals current policy", () => {
	const x = fixture();
	x.facts.push(
		fact("new", 2000, {
			supersedes: "default-15",
			validFrom: "2026-05-01T00:00:00.000Z",
			validUntil: "2026-06-01T00:00:00.000Z",
		}),
	);
	assert.deepEqual(selectPolicy(x), {
		status: "review",
		reason: "no_current_fact",
	});
	x.facts[1].validUntil = "2027-01-01T00:00:00.000Z";
	x.facts[1].status = "revoked";
	assert.equal(selectPolicy(x).status, "review");
	x.facts[1].status = "approved";
	x.facts[1].approvedUntil = "2026-06-01T00:00:00.000Z";
	assert.equal(selectPolicy(x).status, "review");
	const y = fixture();
	addEvent(y);
	y.facts.push(
		fact("expired-override", 1500, {
			condition: {
				kind: "override",
				tradingDate: "2026-06-01",
				occurrenceId: "night",
			},
			validUntil: "2026-06-02T01:00:00.000Z",
		}),
	);
	selected(y, 2000, "event");
});
test("conflicts, incomplete evidence, unauthorized/private facts and malformed history require review", () => {
	for (const mutate of [
		(x: PolicyInput) => {
			x.facts.push(fact("contradiction", 2000));
		},
		(x: PolicyInput) => {
			x.factsComplete = false;
		},
		(x: PolicyInput) => {
			x.schedule.complete = false;
		},
		(x: PolicyInput) => {
			x.schedule.dates = [];
		},
		(x: PolicyInput) => {
			x.schedule.freshUntil = x.at;
		},
		(x: PolicyInput) => {
			x.schedule.observedAt = "2027-01-01T00:00:00.000Z";
		},
		(x: PolicyInput) => {
			x.facts[0].authorityId = "text-claims-owner";
		},
		(x: PolicyInput) => {
			x.facts[0].visibility = "private";
		},
		(x: PolicyInput) => {
			x.facts[0].confidence = 0.5;
		},
		(x: PolicyInput) => {
			x.facts[0].organizationId = "other";
		},
		(x: PolicyInput) => {
			x.facts[0].mailboxId = "other";
		},
		(x: PolicyInput) => {
			x.facts[0].venueId = "other";
		},
		(x: PolicyInput) => {
			x.facts[0].currency = "EUR";
		},
		(x: PolicyInput) => {
			x.facts[0].unit = "person";
		},
		(x: PolicyInput) => {
			x.facts[0].supersedes = "missing";
		},
		(x: PolicyInput) => {
			x.facts[0].supersedes = x.facts[0].id;
		},
		(x: PolicyInput) => {
			x.facts.push(
				fact("branch-a", 2000, { supersedes: "default-15" }),
				fact("branch-b", 2500, { supersedes: "default-15" }),
			);
		},
		(x: PolicyInput) => {
			addEvent(x);
			x.facts[1].supersedes = "default-15";
		},
		(x: PolicyInput) => {
			addEvent(x);
			x.schedule.events = [];
		},
		(x: PolicyInput) => {
			addEvent(x);
			x.schedule.events.push({ ...x.schedule.events[0], id: "another-night" });
		},
		(x: PolicyInput) => {
			x.facts[0].valueMinor = 15.1;
		},
		(x: PolicyInput) => {
			x.timezone = "Invalid/Zone";
		},
		(x: PolicyInput) => {
			x.timezone = "";
		},
		(x: PolicyInput) => {
			x.facts = Array.from({ length: 1001 }, (_, i) => fact(String(i), 1500));
		},
	]) {
		const x = fixture();
		mutate(x);
		assert.equal(selectPolicy(x).status, "review", mutate.toString());
	}
});
test("venue calendar handles midnight, inclusive cutoff, DST and ambiguous cutoff without fixed-day arithmetic", () => {
	const x = fixture();
	x.schedule.events = [];
	x.schedule.dates = ["2026-03-07", "2026-03-08", "2026-10-31", "2026-11-01"];
	for (const [at, day] of [
		["2026-03-08T05:00:00.000Z", "2026-03-07"],
		["2026-03-08T07:59:59.999Z", "2026-03-07"],
		["2026-03-08T08:00:00.000Z", "2026-03-08"],
		["2026-11-01T05:30:00.000Z", "2026-10-31"],
		["2026-11-01T06:30:00.000Z", "2026-10-31"],
		["2026-11-01T09:00:00.000Z", "2026-11-01"],
	]) {
		x.at = at;
		const r = selected(x, 1500);
		if (r.status === "selected") assert.equal(r.tradingDate, day);
	}
	x.at = "2026-03-08T08:30:00.000Z";
	x.cutoffMinute = 150;
	assert.deepEqual(selectPolicy(x), {
		status: "review",
		reason: "ambiguous_cutoff",
	});
	x.at = "2026-11-01T10:00:00.000Z";
	x.cutoffMinute = 90;
	assert.deepEqual(selectPolicy(x), {
		status: "review",
		reason: "ambiguous_cutoff",
	});
	const tokyo = fixture();
	tokyo.timezone = "Asia/Tokyo";
	tokyo.at = "2026-06-01T15:30:00.000Z";
	const r = selected(tokyo, 1500);
	if (r.status === "selected") assert.equal(r.tradingDate, "2026-06-01");
});

test("stale approval or revocation never falls through to a cheaper policy", () => {
	for (const kind of ["event", "override"])
		for (const invalid of ["expired", "revoked"]) {
			const x = fixture();
			addEvent(x);
			if (kind === "override")
				x.facts.push(
					fact("override", 1500, {
						condition: {
							kind: "override",
							tradingDate: "2026-06-01",
							occurrenceId: "night",
						},
					}),
				);
			const target = x.facts[x.facts.length - 1];
			if (invalid === "expired")
				target.approvedUntil = "2026-06-01T00:00:00.000Z";
			else target.status = "revoked";
			assert.deepEqual(selectPolicy(x), {
				status: "review",
				reason: "policy_review_required",
			});
		}
});
test("calendar extremes and future approvals return review without throwing", () => {
	for (const at of [
		"0000-01-01T00:00:00.000Z",
		"9999-12-31T12:00:00.000Z",
		"2200-01-01T00:00:00.000Z",
	]) {
		const x = fixture();
		x.at = at;
		assert.deepEqual(selectPolicy(x), {
			status: "review",
			reason: "invalid_input",
		});
	}
	const x = fixture();
	x.schedule.dates = ["9999-12-31"];
	assert.equal(selectPolicy(x).status, "review");
	const y = fixture();
	y.facts[0].validUntil = "9999-12-31T12:00:00.000Z";
	assert.equal(selectPolicy(y).status, "review");
	const z = fixture();
	z.facts[0].approvedAt = "2026-07-01T00:00:00.000Z";
	assert.equal(selectPolicy(z).status, "review");
});
test("future successors and corroborating facts preserve deterministic evidence", () => {
	const x = fixture();
	x.facts.push(
		fact("later", 2000, {
			supersedes: "default-15",
			validFrom: "2026-07-01T00:00:00.000Z",
		}),
	);
	selected(x, 1500);
	x.facts.push(
		fact("corroboration", 1500, { sourceId: "independent-approved-source" }),
	);
	const r = selected(x, 1500);
	x.facts.reverse();
	assert.deepEqual(selectPolicy(x), r);
	const cycle = fixture();
	cycle.facts.push(fact("second", 2000, { supersedes: "default-15" }));
	cycle.facts[0].supersedes = "second";
	assert.deepEqual(selectPolicy(cycle), {
		status: "review",
		reason: "broken_history",
	});
});

test("policy scope includes audience and never crosses public and restricted prices", () => {
	const input = fixture();
	input.facts = [fact("staff-only", 500, { audience: "staff" })];
	assert.equal(selectPolicy(input).status, "review");
	input.facts = [
		fact("public", 1500),
		fact("staff-only", 500, { audience: "staff" }),
	];
	assert.equal(selectPolicy(input).status, "review"); // Repository must supply the exact scoped set, not silently mix audiences.
});

test("price selection does not mix tax, quantity or currency minor-unit conventions", () => {
	for (const patch of [
		{ tax: "excluded" as const },
		{ minimumQuantity: 2 },
		{ currencyMinorDigits: 0 },
	]) {
		const input = fixture();
		input.facts = [fact("different-basis", 1500, patch)];
		assert.equal(selectPolicy(input).status, "review");
	}
	const unsupported = fixture();
	unsupported.scope = { ...unsupported.scope, currency: "ZZZ" };
	assert.equal(selectPolicy(unsupported).status, "review");
	const wrongDigits = fixture();
	wrongDigits.scope = { ...wrongDigits.scope, currencyMinorDigits: 0 };
	assert.equal(selectPolicy(wrongDigits).status, "review");
});
