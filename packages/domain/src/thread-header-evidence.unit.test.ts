import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMimeMessage } from "./mail-mime";
import { threadHeaderEvidence } from "./thread-header-evidence";

const header = (key: string, value: string) => ({ key, value });
test("MIME preserves explicit parent independently of References and reconciliation case", async () => {
	const result = await parseMimeMessage(
		Buffer.from(
			[
				"From: fixture@example.test",
				"To: box@example.test",
				"Message-ID: <Case@Example.test>",
				"In-Reply-To: <Parent@Example.test>",
				"References: <Root@Example.test>",
				"\t<Older@Example.test>",
				"",
				"Fixture",
			].join("\r\n"),
		),
	);
	assert(result.ok);
	assert.deepEqual(result.message.replyHeaders.threadEvidence, {
		source: "mime",
		complete: true,
		invalid: false,
		truncated: false,
		observedIds: [
			"Case@Example.test",
			"Parent@Example.test",
			"Root@Example.test",
			"Older@Example.test",
		],
		messageId: "Case@Example.test",
		inReplyTo: "Parent@Example.test",
		references: ["Root@Example.test", "Older@Example.test"],
	});
	assert.equal(result.message.messageId, "case@example.test");
});
test("absent fields are complete absence, distinct from invalid or unsupported evidence", () => {
	assert.equal(threadHeaderEvidence([]).complete, true);
	for (const value of [
		"",
		"bare@example.test",
		"<bad id>",
		"<x@example.test> (comment)",
		"<a\0@example.test>",
		"<missing-at>",
		"<a@@b>",
		"<a(b)@c>",
		"<.a@b>",
		"<a..b@c>",
		"<a@b.>",
		'<"a@b>',
		'<a"b@c>',
		"<a@[broken>",
		"<a@[127.0.0.1]>",
	]) {
		const result = threadHeaderEvidence([header("references", value)]);
		assert.equal(result.complete, false, value);
		assert.equal(result.invalid, true, value);
	}
});
test("duplicates, multiple parents and truncated chains cannot assert completeness", () => {
	assert.equal(
		threadHeaderEvidence([
			header("message-id", "<a@x>"),
			header("Message-ID", "<a@x>"),
		]).invalid,
		true,
	);
	assert.equal(
		threadHeaderEvidence([header("in-reply-to", "<a@x> <b@x>")]).truncated,
		true,
	);
	const result = threadHeaderEvidence([
		header(
			"references",
			Array.from({ length: 51 }, (_, i) => `<${i}@x>`).join(" "),
		),
	]);
	assert.equal(result.truncated, true);
	assert.equal(result.complete, false);
	assert.equal(result.references.length, 50);
	assert.equal(
		threadHeaderEvidence([header("references", " ".repeat(65537))]).truncated,
		true,
	);
	assert.equal(
		threadHeaderEvidence(Array(10001).fill(header("subject", "fixture")))
			.truncated,
		true,
	);
});
test("PostalMime duplicate header evidence is retained instead of trusting its selected value", async () => {
	const result = await parseMimeMessage(
		Buffer.from("Message-ID: <a@x>\r\nMessage-ID: <b@x>\r\n\r\nFixture"),
	);
	assert(result.ok);
	assert.equal(result.message.replyHeaders.threadEvidence?.complete, false);
	assert.equal(result.message.replyHeaders.threadEvidence?.invalid, true);
});

test("positive identifiers survive duplicated and truncated fields without claiming completeness", () => {
	const duplicated = threadHeaderEvidence([
		header("message-id", "<first@x>"),
		header("message-id", "<second@x>"),
	]);
	assert.equal(duplicated.complete, false);
	assert.deepEqual(duplicated.observedIds, ["first@x", "second@x"]);
	const truncated = threadHeaderEvidence([
		header("references", `<known@x> ${" ".repeat(65536)}`),
	]);
	assert.equal(truncated.complete, false);
	assert.deepEqual(truncated.observedIds, ["known@x"]);
});
