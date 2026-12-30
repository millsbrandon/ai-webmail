import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
	parseExtractionCapture,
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
