import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { type MailDraft, validMailDraft } from "@ai-webmail/domain/mail-draft";
import { parseMimeMessage } from "@ai-webmail/domain/mail-mime";
import { draftSnapshot } from "./draft-snapshot";

const draftId = "10000000-0000-4000-8000-000000000001";
const originalId = "10000000-0000-4000-8000-000000000002";
const attachment = Buffer.from([0, 255, 13, 10, 100, 10, 1]);
const content: MailDraft = {
	format: "mail-v1",
	recipient: "customer@example.test",
	cc: "coworker@example.test",
	bcc: "private@example.test",
	subject: "Unsent résumé",
	body: "First line\nSecond line — café",
	replyToMessageId: originalId,
	attachments: [
		{
			name: "fixture.bin",
			type: "application/octet-stream",
			data: attachment.toString("base64"),
			size: attachment.length,
		},
	],
};
const base = {
	replySourceId: originalId,
	address: "mailbox@example.test",
	draftId,
	version: 7,
	createdAt: new Date("2026-12-29T12:34:56Z"),
	content,
	replyHeaders: {
		inReplyTo: "original@example.test",
		references: ["root@example.test", "original@example.test"],
	},
};

test("private draft MIME preserves recipients, reply headers, Unicode and exact binary attachments", async () => {
	const snapshot = await draftSnapshot(base);
	assert.equal(snapshot.state, "ready");
	if (snapshot.state !== "ready") return;
	assert.equal(
		snapshot.contentHash,
		createHash("sha256").update(snapshot.raw).digest("hex"),
	);
	assert.equal(snapshot.messageId, `<draft-${draftId}-v7@example.test>`);
	const headers = snapshot.raw
		.toString()
		.split("\r\n\r\n")[0]
		.replace(/\r\n[ \t]+/g, " ");
	assert.match(headers, /^Bcc: private@example\.test$/m);
	assert.match(
		headers,
		new RegExp(`^X-AI-Webmail-Draft-ID: ${draftId}$`, "mi"),
	);
	assert.match(headers, /^X-AI-Webmail-Draft-Version: 7$/im);
	assert.match(headers, /^Date: Tue, 29 Dec 2026 12:34:56 \+0000$/m);
	const parsed = await parseMimeMessage(snapshot.raw);
	assert.ok(parsed.ok);
	assert.equal(parsed.message.from?.address, base.address);
	assert.deepEqual(
		parsed.message.to.map((a) => a.address),
		[content.recipient],
	);
	assert.deepEqual(
		parsed.message.cc.map((a) => a.address),
		[content.cc],
	);
	assert.equal(parsed.message.subject, content.subject);
	assert.equal(
		parsed.message.text.replaceAll("\r\n", "\n").trim(),
		content.body,
	);
	assert.equal(parsed.message.inReplyTo, base.replyHeaders.inReplyTo);
	assert.deepEqual(parsed.message.references, base.replyHeaders.references);
	assert.equal(parsed.message.attachments.length, 1);
	assert.equal(
		parsed.message.attachments[0].sha256,
		createHash("sha256").update(attachment).digest("hex"),
	);
	assert.equal(parsed.message.attachments[0].size, attachment.length);
	assert.deepEqual(
		Buffer.from(parsed.message.attachments[0].content),
		attachment,
	);
});
test("blank recipient drafts serialize but unfinished recipients stay local without being rewritten", async () => {
	const blank: MailDraft = {
		format: "mail-v1",
		recipient: "",
		subject: "",
		body: "",
		attachments: [],
	};
	const snapshot = await draftSnapshot({
		...base,
		content: blank,
		replyHeaders: null,
		replySourceId: null,
	});
	assert.equal(snapshot.state, "ready");
	for (const recipients of [
		{ recipient: "person@" },
		{ recipient: "", cc: "partial" },
		{ recipient: "", bcc: "partial" },
	]) {
		const unfinished = { ...blank, ...recipients };
		assert.ok(validMailDraft(unfinished));
		assert.deepEqual(
			await draftSnapshot({
				...base,
				content: unfinished,
				replyHeaders: null,
				replySourceId: null,
			}),
			{ state: "incomplete_recipients" },
		);
		assert.deepEqual(unfinished, { ...blank, ...recipients });
	}
	const onlyBcc = await draftSnapshot({
		...base,
		content: { ...blank, bcc: "private@example.test" },
		replyHeaders: null,
		replySourceId: null,
	});
	assert.equal(onlyBcc.state, "ready");
	if (onlyBcc.state === "ready")
		assert.match(onlyBcc.raw.toString(), /^Bcc: private@example\.test$/m);
});
test("invalid snapshot identities, injected headers, attachment paths and unbound replies are rejected", async () => {
	for (const patch of [
		{ address: "other@example.test, mailbox@example.test" },
		{ draftId: "bad" },
		{ version: 0 },
		{ version: 2147483647 },
		{ createdAt: new Date(Number.NaN) },
		{ content: { ...content, subject: "Hello\r\nBcc: intruder@example.test" } },
		{
			content: {
				...content,
				recipient: "customer@example.test\r\nX-Injected: yes",
			},
		},
		{
			content: {
				...content,
				attachments: [{ ...content.attachments[0], name: "../private.txt" }],
			},
		},
		{
			content: {
				...content,
				attachments: [{ ...content.attachments[0], data: "not-base64" }],
			},
		},
		{ content: { ...content, internalNote: "Must not enter MIME" } },
		{ replySourceId: null },
		{ content: { ...content, replyToMessageId: undefined } },
		{ replyHeaders: { inReplyTo: "bad\r\nInjected", references: [] } },
	])
		await assert.rejects(
			draftSnapshot({ ...base, ...patch }),
			/Invalid provider draft snapshot/,
		);
});

test("a verified reply source without a usable wire Message-ID remains a valid unthreaded draft", async () => {
	const result = await draftSnapshot({ ...base, replyHeaders: null });
	assert.equal(result.state, "ready");
	if (result.state !== "ready") return;
	const headers = result.raw.toString().split("\r\n\r\n")[0];
	assert.doesNotMatch(headers, /^In-Reply-To:|^References:/im);
	const parsed = await parseMimeMessage(result.raw);
	assert.ok(parsed.ok);
	assert.equal(parsed.message.subject, content.subject);
	assert.equal(parsed.message.inReplyTo, null);
	assert.deepEqual(parsed.message.references, []);
	await assert.rejects(
		draftSnapshot({ ...base, replySourceId: draftId }),
		/Invalid provider draft snapshot/,
	);
});
