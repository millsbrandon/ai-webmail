import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
	evaluateFollowup,
	type FollowupBaseline,
	type FollowupObservation,
} from "./followup-condition";

const now = 1800000000000;
const source = randomUUID(),
	other = randomUUID();
const baseline: FollowupBaseline = {
	reviewRevision: "a".repeat(64),
	organizationId: randomUUID(),
	mailboxId: randomUUID(),
	conversationId: randomUUID(),
	conversationRevision: 4,
	sourceLogicalId: source,
	logicalIds: [source, other],
	dueAt: now - 1000,
};
const observation: FollowupObservation = {
	...baseline,
	complete: true,
	folderRevisionsMatch: true,
	verifiedAt: now,
	sourceCopyCount: 1,
};
function decide(change: Partial<Parameters<typeof evaluateFollowup>[0]> = {}) {
	return evaluateFollowup({
		state: "queued",
		baseline,
		observation,
		authorized: true,
		accountMatches: true,
		now,
		...change,
	});
}
test("conditional dispatch requires successful current reconciliation after due time", () => {
	assert.deepEqual(decide(), { action: "ready" });
	for (const change of [
		{ complete: false },
		{ folderRevisionsMatch: false },
		{ verifiedAt: null },
		{ verifiedAt: now - 90001 },
		{ verifiedAt: now + 1 },
		{ mailboxId: randomUUID() },
		{ organizationId: randomUUID() },
	])
		assert.deepEqual(decide({ observation: { ...observation, ...change } }), {
			action: "hold",
			reason: "evidence_unavailable",
		});
	assert.deepEqual(
		decide({ observation: { ...observation, verifiedAt: now - 2000 } }),
		{ action: "hold", reason: "awaiting_due_sync" },
	);
	assert.deepEqual(decide({ baseline: { ...baseline, dueAt: now + 1000 } }), {
		action: "hold",
		reason: "not_due",
	});
});
test("new logical messages and correction history cancel even before the deadline", () => {
	for (const change of [
		{ logicalIds: [source, other, randomUUID()] },
		{ logicalIds: [source] },
		{ conversationRevision: 5 },
		{ conversationId: randomUUID() },
		{ conversationId: null },
	])
		assert.deepEqual(
			decide({
				baseline: { ...baseline, dueAt: now + 1000 },
				observation: { ...observation, ...change },
			}),
			{ action: "cancel", reason: "conversation_changed" },
		);
});
test("exact provider copy replacement and flag-only observations preserve logical condition", () => {
	assert.deepEqual(
		decide({
			observation: {
				...observation,
				logicalIds: [other, source],
				sourceCopyCount: 2,
			},
		}),
		{ action: "ready" },
	);
	assert.deepEqual(
		decide({ observation: { ...observation, sourceCopyCount: 0 } }),
		{ action: "cancel", reason: "source_unavailable" },
	);
});
test("revocation cancels and terminal intents never re-arm when evidence returns", () => {
	assert.deepEqual(decide({ authorized: false }), {
		action: "cancel",
		reason: "access_changed",
	});
	assert.deepEqual(decide({ accountMatches: false }), {
		action: "cancel",
		reason: "access_changed",
	});
	for (const state of [
		"cancelled",
		"submitting",
		"sent",
		"delivery_unknown",
	] as const)
		assert.deepEqual(decide({ state }), { action: "terminal" });
});
test("malformed and unbounded evidence cannot authorize conditional dispatch", () => {
	for (const logicalIds of [
		[],
		[source, source],
		Array.from({ length: 1001 }, () => randomUUID()),
		["invalid"],
	])
		assert.deepEqual(decide({ observation: { ...observation, logicalIds } }), {
			action: "hold",
			reason: "evidence_unavailable",
		});
	assert.deepEqual(decide({ now: NaN }), {
		action: "hold",
		reason: "evidence_unavailable",
	});
	assert.deepEqual(
		decide({ baseline: { ...baseline, sourceLogicalId: randomUUID() } }),
		{ action: "hold", reason: "evidence_unavailable" },
	);
});
