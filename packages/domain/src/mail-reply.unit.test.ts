import assert from "node:assert/strict";
import { test } from "node:test";
import {
	outgoingReply,
	replyAddresses,
	validOutgoingReply,
	wireMessageId,
	wireReferences,
} from "./mail-reply";

test("wire reply IDs retain case and reject header injection", () => {
	assert.equal(
		wireMessageId("<CaseSensitive@Example.test>"),
		"CaseSensitive@Example.test",
	);
	for (const value of [
		"<bad id>",
		"x\r\nBcc: hidden@example.test",
		"x\0y",
		"x".repeat(999),
		"",
	])
		assert.equal(wireMessageId(value), null);
	assert.deepEqual(
		wireReferences(
			"<First@Example.test> <Second@example.test> <First@Example.test>",
		),
		["First@Example.test", "Second@example.test"],
	);
	assert.equal(
		validOutgoingReply({ inReplyTo: "x\r\nBcc:y", references: [] }),
		false,
	);
});
test("reply addresses are bounded and references retain the direct parent", () => {
	assert.deepEqual(
		replyAddresses([
			{ address: "Reply@Example.test" },
			{ address: "Reply@Example.test" },
			{ address: "evil\0@example.test" },
			{ address: "x@example.test\r\nBcc:y" },
		]),
		["Reply@example.test"],
	);
	const reply = outgoingReply({
		messageId: "Parent@Example.test",
		replyTo: [],
		to: [],
		cc: [],
		references: Array.from({ length: 60 }, (_, i) => `${i}@example.test`),
	});
	assert(reply);
	assert.equal(reply.references.length, 50);
	assert.equal(reply.references.at(-1), "Parent@Example.test");
	assert(validOutgoingReply(reply));
	assert.equal(outgoingReply(null), null);
});

test("MIME keeps Reply-To and wire reference case separate from reconciliation IDs", async () => {
	const { parseMimeMessage } = await import("./mail-mime");
	const parsed = await parseMimeMessage(
		Buffer.from(
			"From: sender@example.test\r\nReply-To: Reply@Example.test\r\nTo: box@example.test\r\nMessage-ID: <Case@Example.test>\r\nReferences: <Earlier@Example.test>\r\nSubject: Fixture\r\n\r\nHello",
		),
	);
	assert(parsed.ok);
	assert.equal(parsed.message.messageId, "case@example.test");
	assert.deepEqual(parsed.message.replyHeaders, {
		threadEvidence: {
			source: "mime",
			observedIds: ["Case@Example.test", "Earlier@Example.test"],
			complete: true,
			invalid: false,
			truncated: false,
			messageId: "Case@Example.test",
			inReplyTo: null,
			references: ["Earlier@Example.test"],
		},
		addressesComplete: true,
		messageId: "Case@Example.test",
		from: ["sender@example.test"],
		replyTo: ["Reply@example.test"],
		to: ["box@example.test"],
		cc: [],
		references: ["Earlier@Example.test"],
	});
});
