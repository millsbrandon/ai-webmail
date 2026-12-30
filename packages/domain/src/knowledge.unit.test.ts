import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { parseKnowledgeCommand } from "./knowledge";

test("knowledge boundary rejects oversized, malformed and implicit source inputs", () => {
	const v = {
		action: "create",
		operationId: randomUUID(),
		sourceId: randomUUID(),
		expectedVersion: 0,
		reason: "Synthetic shared FAQ review",
		kind: "faq",
		content: {
			title: "Locker price",
			body: "Synthetic default 15 USD",
			evidence: "Synthetic fixture only",
			validFrom: "2026-01-01T00:00:00.000Z",
			validUntil: "2027-01-01T00:00:00.000Z",
		},
	};
	assert.deepEqual(parseKnowledgeCommand(v), v);
	for (const patch of [
		{ action: "fetch_url" },
		{ kind: "email" },
		{ expectedVersion: 1 },
		{ expectedVersion: NaN },
		{ operationId: "not-a-uuid" },
		{ reason: "" },
		{ content: { ...v.content, body: "é".repeat(8193) } },
		{ content: { ...v.content, body: "text\0hidden" } },
		{ content: { ...v.content, validUntil: v.content.validFrom } },
		{ content: { ...v.content, validFrom: "tomorrow" } },
	])
		assert.equal(parseKnowledgeCommand({ ...v, ...patch }), null);
	assert.equal(parseKnowledgeCommand(null), null);
});
