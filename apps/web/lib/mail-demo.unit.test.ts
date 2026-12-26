import assert from "node:assert/strict";
import test from "node:test";
import {
	demoOrganization,
	getDemoThreadSummaries,
	isSyntheticInboxPreviewEnabled,
} from "./mail-demo";

test("the synthetic mail preview is unavailable in production", () => {
	assert.equal(isSyntheticInboxPreviewEnabled("production"), false);
	assert.equal(isSyntheticInboxPreviewEnabled("development"), true);
});

test("inbox summaries contain only fictional identities and no message bodies", () => {
	assert.ok(
		demoOrganization.members.every((member) =>
			member.email.endsWith(".invalid"),
		),
	);
	assert.ok(demoOrganization.mailbox.address.endsWith(".invalid"));

	const summaries = getDemoThreadSummaries();
	assert.ok(summaries.length > 0);
	assert.ok(
		summaries.every((thread) => thread.senderAddress.endsWith(".invalid")),
	);
	assert.equal("messages" in summaries[0], false);
});

import { inboxView, readableRows, type ThreadState } from "./inbox-view";

test("scope precedes matching and counts even with overlapping thread IDs", () => {
	const summary = getDemoThreadSummaries()[0];
	const actor = { userId: "A", organizationId: "studio" };
	const grant = { ...actor, mailboxId: "demo", read: true };
	const rows = [
		summary,
		{ ...summary, mailboxId: "management", subject: "Restricted" },
		{ ...summary, organizationId: "other", subject: "Restricted" },
	];
	const grants = [grant, { ...grant, userId: "B", mailboxId: "management" }];
	const scoped = readableRows(rows, grants, actor, "demo");
	assert.deepEqual(scoped, [summary]);
	assert.deepEqual(readableRows(rows, grants, actor, "management"), []);
	assert.deepEqual(readableRows(rows, [], actor, "demo"), []);
	assert.deepEqual(
		readableRows(rows, [{ ...grant, read: false }], actor, "demo"),
		[],
	);
	assert.equal(
		readableRows(rows, grants, { ...actor, userId: "B" }, "management").length,
		1,
	);
	const state: ThreadState = {
		folder: "Inbox",
		labels: [],
		unreadByMember: {},
	};
	const view = inboxView(
		scoped,
		{ [summary.id]: state },
		"A",
		"Inbox",
		"",
		false,
		"restricted",
	);
	assert.equal(view.counts.Inbox, 1);
	assert.deepEqual(view.results, []);
});

test("explicit read and unread markers override changing source flags only for their member", () => {
	const row = getDemoThreadSummaries()[0];
	const state: ThreadState = {
		folder: "Archive",
		labels: ["Orders"],
		unreadByMember: { Alex: false, Casey: true },
	};
	for (const unread of [true, false]) {
		const run = (member: string) =>
			inboxView(
				[{ ...row, unread }],
				{ [row.id]: state },
				member,
				"Archive",
				"Orders",
				true,
				"  RILEY@Example  replacement  ",
			);
		assert.equal(run("Alex").counts.Archive, 0);
		assert.equal(run("Alex").results.length, 0);
		assert.equal(run("Casey").results.length, 1);
		assert.equal(run("Casey").counts.Inbox, 0);
		assert.equal(run("Guest").results.length, Number(unread));
	}
});

import { emptyDraft, validDraft } from "./draft";

test("draft headers reject duplicates, injection, unknown fields and non-fixture addresses", () => {
	const valid = {
		...emptyDraft,
		to: "first@example.invalid, second@example.test",
		cc: "team+review@example.test",
		body: "Two\nlines",
	};
	assert.ok(validDraft(valid));
	for (const patch of [
		{ bcc: "FIRST@example.invalid" },
		{ subject: "Header\r\nBcc: third@example.test" },
		{ to: "bad..name@example.test" },
		{ to: "third@example.com" },
		{ cc: "bad" },
		{ body: "x".repeat(32001) },
		{ attachment: "sample-guide.txt" },
		{ from: "manager@example.test" },
		{ signature: 1 },
		{ body: "line\0" },
	])
		assert.equal(validDraft({ ...valid, ...patch }), false);
});
