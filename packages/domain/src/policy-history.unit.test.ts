import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type PolicyEligibility,
	type PolicyHistoryNode,
	type PolicyInput,
	planPolicyHistory,
	selectPolicy,
} from "./policy-selection";

const scope = {
	organizationId: "org",
	mailboxId: "mailbox",
	venueId: "venue",
	audience: "public",
	subject: "synthetic_admission",
	unit: "person",
	currency: "USD",
	currencyMinorDigits: 2,
	tax: "included" as const,
	minimumQuantity: 1,
};
const node = (
	id: string,
	patch: Partial<PolicyHistoryNode> = {},
): PolicyHistoryNode => ({
	...scope,
	id,
	declaredAt: "2026-01-01T00:00:00.000Z",
	validFrom: "2026-01-01T00:00:00.000Z",
	validUntil: "2027-01-01T00:00:00.000Z",
	supersedes: null,
	condition: { kind: "default" },
	...patch,
});
const value = (n: PolicyHistoryNode, amount: number): PolicyEligibility => ({
	nodeId: n.id,
	state: "eligible",
	valueMinor: amount,
	sourceId: `source-${n.id}`,
	evidenceId: `evidence-${n.id}`,
	authorityId: "current-authority",
	approvalId: `approval-${n.id}`,
	approvedAt: n.declaredAt,
	eligibleUntil: "2027-01-01T00:00:00.000Z",
	confidence: 1,
});
const withheld = (
	n: PolicyHistoryNode,
	reason: Extract<
		PolicyEligibility,
		{ state: "unavailable" }
	>["reason"] = "source_withdrawn",
): PolicyEligibility => ({ nodeId: n.id, state: "unavailable", reason });
const fixture = (): PolicyInput => {
	const old = node("old");
	return {
		scope,
		at: "2026-06-02T02:00:00.000Z",
		timezone: "America/New_York",
		cutoffMinute: 240,
		historyComplete: true,
		eligibilityComplete: true,
		history: [old],
		eligibility: [value(old, 1500)],
		authorities: ["current-authority"],
		schedule: {
			complete: true,
			venueId: "venue",
			dates: ["2026-06-01", "2026-06-02", "2026-06-03"],
			observedAt: "2026-01-01T00:00:00.000Z",
			freshUntil: "2027-01-01T00:00:00.000Z",
			evidenceId: "calendar",
			events: [],
		},
	};
};
const selected = (input: PolicyInput, amount: number) => {
	const result = selectPolicy(input);
	assert.equal(result.status, "selected");
	if (result.status === "selected") assert.equal(result.valueMinor, amount);
	return result;
};
test("superseded historical metadata needs no withheld price or private provenance", () => {
	const input = fixture(),
		old = input.history[0],
		next = node("current", {
			supersedes: old.id,
			declaredAt: "2026-02-01T00:00:00.000Z",
			validFrom: "2026-05-01T00:00:00.000Z",
		});
	input.history.push(next);
	input.eligibility = [withheld(old), value(next, 2000)];
	const result = selected(input, 2000);
	assert(!JSON.stringify(result).includes("old"));
	assert(!JSON.stringify(input.history).includes("valueMinor"));
	assert(!JSON.stringify(input.history).includes("sourceId"));
	input.eligibility = [value(next, 2000)];
	assert.deepEqual(
		selectPolicy(input),
		result,
		"irrelevant ancestor needs no current value record",
	);
	input.history.reverse();
	assert.deepEqual(selectPolicy(input), result);
});
test("future successors preserve the current predecessor's independent authorization", () => {
	const input = fixture(),
		old = input.history[0],
		future = node("future", {
			supersedes: old.id,
			validFrom: "2026-07-01T00:00:00.000Z",
		});
	input.history.push(future);
	input.eligibility = [value(old, 1500), withheld(future, "authority_lost")];
	selected(input, 1500);
	input.eligibility = [withheld(old), value(future, 2000)];
	assert.deepEqual(selectPolicy(input), {
		status: "review",
		reason: "policy_review_required",
	});
});
test("effective unavailable successors and multi-hop ancestry never resurrect old prices", () => {
	for (const reason of [
		"source_withdrawn",
		"authority_lost",
		"approval_revoked",
		"approval_expired",
		"evidence_unavailable",
	] as const) {
		const input = fixture(),
			old = input.history[0],
			next = node("next", {
				supersedes: old.id,
				validFrom: "2026-05-01T00:00:00.000Z",
			});
		input.history.push(next);
		input.eligibility = [value(old, 1500), withheld(next, reason)];
		assert.deepEqual(selectPolicy(input), {
			status: "review",
			reason: "policy_review_required",
		});
	}
	const input = fixture(),
		old = input.history[0],
		middle = node("middle", {
			supersedes: old.id,
			validFrom: "2026-04-01T00:00:00.000Z",
		}),
		last = node("last", {
			supersedes: middle.id,
			validFrom: "2026-05-01T00:00:00.000Z",
		});
	input.history.push(middle, last);
	input.eligibility = [withheld(old), withheld(middle), value(last, 2500)];
	selected(input, 2500);
	last.validUntil = "2026-06-01T00:00:00.000Z";
	assert.deepEqual(selectPolicy(input), {
		status: "review",
		reason: "no_current_fact",
	});
	input.history = input.history.filter((n) => n.id !== middle.id);
	assert.deepEqual(selectPolicy(input), {
		status: "review",
		reason: "broken_history",
	});
});
test("applicable unavailable exceptions block cheaper fallback until declared applicability ends", () => {
	const input = fixture(),
		old = input.history[0],
		event = node("event", {
			validFrom: "2026-06-01T08:00:00.000Z",
			condition: {
				kind: "event",
				tradingDate: "2026-06-01",
				occurrenceId: "night",
			},
		});
	input.schedule.events = [
		{
			id: "night",
			venueId: "venue",
			tradingDate: "2026-06-01",
			startsAt: "2026-06-01T23:00:00.000Z",
			endsAt: "2026-06-02T07:00:00.000Z",
			evidenceId: "night-evidence",
		},
	];
	input.history.push(event);
	input.eligibility = [value(old, 1500), withheld(event, "approval_expired")];
	assert.deepEqual(selectPolicy(input), {
		status: "review",
		reason: "policy_review_required",
	});
	event.validUntil = "2026-06-02T01:00:00.000Z";
	selected(input, 1500);
	input.schedule.events = [];
	selected(input, 1500);
	const override = node("override", {
		condition: {
			kind: "override",
			tradingDate: "2026-06-01",
			occurrenceId: null,
		},
	});
	input.history.push(override);
	input.eligibility.push(withheld(override));
	assert.deepEqual(selectPolicy(input), {
		status: "review",
		reason: "policy_review_required",
	});
});
test("unrelated past exceptions need history only while unauthorized applicable lower tiers remain conservative", () => {
	const input = fixture(),
		old = input.history[0],
		past = node("past", {
			condition: {
				kind: "event",
				tradingDate: "2026-05-01",
				occurrenceId: "past-event",
			},
		});
	input.history.push(past);
	input.eligibility = [value(old, 1500)];
	selected(input, 1500);
	const override = node("override", {
		condition: {
			kind: "override",
			tradingDate: "2026-06-01",
			occurrenceId: null,
		},
	});
	input.history.push(override);
	input.eligibility = [withheld(old), value(override, 2000)];
	assert.deepEqual(selectPolicy(input), {
		status: "review",
		reason: "policy_review_required",
	});
});
test("missing, contradictory or content-bearing history fails closed with non-disclosing diagnostics", () => {
	for (const mutate of [
		(input: PolicyInput) => {
			input.history = [
				node("a", { supersedes: "b" }),
				node("b", { supersedes: "a" }),
			];
			input.eligibility = [];
		},
		(input: PolicyInput) => {
			input.history.push(
				node("cross-condition", {
					supersedes: "old",
					condition: {
						kind: "event",
						occurrenceId: "past",
						tradingDate: "2026-05-01",
					},
				}),
			);
		},
		(input: PolicyInput) => {
			input.historyComplete = false;
		},
		(input: PolicyInput) => {
			input.eligibilityComplete = false;
		},
		(input: PolicyInput) => {
			input.eligibility = [];
		},
		(input: PolicyInput) => {
			input.history[0].supersedes = "missing";
		},
		(input: PolicyInput) => {
			input.history.push(
				node("a", { supersedes: "old" }),
				node("b", { supersedes: "old" }),
			);
		},
		(input: PolicyInput) => {
			Object.assign(input.history[0], {
				valueMinor: 987654321,
				quote: "WITHHELD_PRIVATE_QUOTE",
			});
		},
		(input: PolicyInput) => {
			Object.assign(input.history[0].condition, {
				quote: "WITHHELD_PRIVATE_QUOTE",
			});
		},
		(input: PolicyInput) => {
			input.eligibility = [
				Object.assign(withheld(input.history[0]), {
					valueMinor: 987654321,
					sourceId: "WITHHELD_PRIVATE_PROVENANCE",
				}),
			];
		},
		(input: PolicyInput) => {
			input.eligibility.push(input.eligibility[0]);
		},
		(input: PolicyInput) => {
			input.eligibility = [value(node("unknown"), 2000)];
		},
		(input: PolicyInput) => {
			input.history[0].declaredAt = "2027-01-01T00:00:00.000Z";
		},
	]) {
		const input = fixture();
		mutate(input);
		const result = selectPolicy(input);
		assert.equal(result.status, "review");
		const output = JSON.stringify(result);
		assert(!output.includes("987654321"));
		assert(!output.includes("WITHHELD"));
	}
});
test("currently eligible price proof must match the immutable declaration time", () => {
	const input = fixture();
	const current = input.eligibility[0];
	assert(current.state === "eligible");
	current.approvedAt = "2026-02-01T00:00:00.000Z";
	assert.deepEqual(selectPolicy(input), {
		status: "review",
		reason: "untrusted_fact",
	});
});

test("metadata planning identifies relevant nodes without returning a price or authorizing use", () => {
	const input = fixture(),
		old = input.history[0],
		next = node("new", {
			supersedes: old.id,
			validFrom: "2026-05-01T00:00:00.000Z",
		});
	input.history.push(next);
	const {
		eligibility: _values,
		eligibilityComplete: _complete,
		authorities: _authorities,
		...metadata
	} = input;
	const plan = planPolicyHistory(metadata);
	assert.equal(plan.status, "planned");
	if (plan.status === "planned")
		assert.deepEqual(
			plan.applicable.map((n) => n.id),
			["new"],
		);
	assert(!JSON.stringify(plan).includes("valueMinor"));
	assert(!JSON.stringify(plan).includes("sourceId"));
	assert.equal(selectPolicy({ ...input, eligibility: [] }).status, "review");
	next.validFrom = "2026-07-01T00:00:00.000Z";
	const future = planPolicyHistory(metadata);
	if (future.status === "planned")
		assert.deepEqual(
			future.applicable.map((n) => n.id),
			["old"],
		);
	else assert.fail("Expected metadata plan");
});
