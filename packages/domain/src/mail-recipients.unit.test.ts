import assert from "node:assert/strict";
import { test } from "node:test";
import {
	recipientFieldLimit,
	recipientLists,
	validRecipientField,
} from "./mail-recipients";

test("recipient groups preserve local case and deduplicate without leaking Bcc", () => {
	assert.deepEqual(
		recipientLists(
			" Person@EXAMPLE.test, second@example.test ",
			"second@example.test, cc@example.test",
			"hidden@example.test, cc@example.test",
		),
		{
			to: ["Person@example.test", "second@example.test"],
			cc: ["cc@example.test"],
			bcc: ["hidden@example.test"],
			envelope: [
				"Person@example.test",
				"second@example.test",
				"cc@example.test",
				"hidden@example.test",
			],
		},
	);
	assert.deepEqual(recipientLists("", "", "hidden@example.test")?.envelope, [
		"hidden@example.test",
	]);
	assert.equal(recipientLists("", "", ""), null);
});
test("recipient parsing rejects ambiguous syntax and controls before submission", () => {
	for (const input of [
		"Name <one@example.test>",
		"one@example.test;two@example.test",
		"one@example.test,",
		"one@example.test\r\nBcc: hidden@example.test",
		"a\0b@example.test",
		'a"b@example.test',
		"a(comment)@example.test",
		"group:one@example.test;",
	])
		assert.equal(recipientLists(input), null, input);
	assert.equal(recipientLists("okay@example.test", 7), null);
	assert.equal(recipientLists("okay@example.test", "", null), null);
	assert.equal(validRecipientField("unfinished@"), true);
	assert.equal(validRecipientField("x".repeat(recipientFieldLimit + 1)), false);
});
test("all recipient groups share the bound with no silent truncation", () => {
	const addresses = Array.from(
		{ length: 50 },
		(_, i) => `person${i}@example.test`,
	).join(", ");
	assert.equal(recipientLists(addresses)?.envelope.length, 50);
	assert.equal(recipientLists(addresses, "extra@example.test"), null);
});

test("metadata flags recipient overflow instead of concealing truncation", async () => {
	const { completeReplyAddresses, replyAddresses } = await import(
		"./mail-reply"
	);
	const addresses = Array.from({ length: 51 }, (_, i) => ({
		address: `person${i}@example.test`,
	}));
	assert.equal(replyAddresses(addresses).length, 50);
	assert.equal(completeReplyAddresses(addresses), false);
	assert.equal(completeReplyAddresses(addresses.slice(0, 50)), true);
});

test("international domains normalize before SMTP result matching", () => {
	assert.deepEqual(
		recipientLists("Person@bücher.example", "", "Other@xn--bcher-kva.example")
			?.envelope,
		["Person@xn--bcher-kva.example", "Other@xn--bcher-kva.example"],
	);
	for (const domain of [
		"example.test/path",
		"example.test#fragment",
		"example.test?query",
		"-bad.example",
		"example..test",
	])
		assert.equal(recipientLists(`person@${domain}`), null);
});
