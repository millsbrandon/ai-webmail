import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
	parseExtractionCapture,
	parseExtractionDismissal,
	parseExtractionWithdrawal,
} from "./extraction-records";

test("capture identity is exact source/revision/digest, not a caller-controlled algorithm or retry key", () => {
	const c = {
		intentId: randomUUID(),
		candidateRevisionId: randomUUID(),
		previewDigest: "a".repeat(64),
	};
	assert.deepEqual(parseExtractionCapture(c), c);
	assert.equal(
		parseExtractionCapture({ ...c, intentId: c.intentId.toUpperCase() })
			?.intentId,
		c.intentId,
	);
	for (const patch of [
		{ operationId: randomUUID() },
		{ algorithm: "other" },
		{ previewDigest: "x" },
		{ candidateRevisionId: null },
		{ intentId: "not-a-uuid" },
	])
		assert.equal(parseExtractionCapture({ ...c, ...patch }), null);
});
test("withdrawal requires exact bounded reason and normalized scoped operation identifiers", () => {
	const c = {
		runId: randomUUID(),
		operationId: randomUUID(),
		reason: "Preserve exact reason ",
	};
	assert.deepEqual(parseExtractionWithdrawal(c), c);
	for (const patch of [
		{ reason: "" },
		{ reason: "a".repeat(1001) },
		{ reason: "\ud800" },
		{ reason: "invalid\0" },
		{ operationId: null },
		{ action: "restore" },
	])
		assert.equal(parseExtractionWithdrawal({ ...c, ...patch }), null);
});

test("hint dismissal is a strict terminal command with bounded reason and exact fingerprint", () => {
	const c = {
		runId: randomUUID(),
		operationId: randomUUID(),
		reason: "Synthetic review dismissal",
		fingerprint: "a".repeat(64),
	};
	assert.deepEqual(parseExtractionDismissal(c), c);
	assert.equal(
		parseExtractionDismissal({ ...c, runId: c.runId.toUpperCase() })?.runId,
		c.runId,
	);
	for (const patch of [
		{ fingerprint: "A".repeat(64) },
		{ fingerprint: "a".repeat(63) },
		{ fingerprint: null },
		{ reason: " " },
		{ reason: "😀".repeat(251) },
		{ reason: "\ud800" },
		{ reason: "x\0" },
		{ operationId: null },
		{ action: "restore" },
		{ payload: {} },
	])
		assert.equal(parseExtractionDismissal({ ...c, ...patch }), null);
});
