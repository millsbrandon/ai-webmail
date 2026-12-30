import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyInboxRoute, inboxHref, parseInboxRoute } from "./inbox-route";

test("inbox route round-trips bounded filters without private message content", () => {
	const route = {
		...emptyInboxRoute,
		mailboxId: "11111111-1111-4111-8111-111111111111",
		messageId: "22222222-2222-4222-8222-222222222222",
		labelId: "33333333-3333-4333-8333-333333333333",
		folder: "Archive/Événements & plans",
		query: "reservation + late",
		unread: true,
		assigned: true,
		starred: true,
		offset: 50,
		view: "outgoing" as const,
	};
	const href = inboxHref(route);
	assert(href.startsWith("/inbox?"));
	assert.deepEqual(parseInboxRoute(href.slice(6)), { route, invalid: false });
	assert.equal(inboxHref(emptyInboxRoute), "/inbox");
});
test("malformed or duplicate route fields fail closed instead of choosing another mailbox", () => {
	for (const search of [
		"?mailbox=bad",
		"?message=x",
		"?message=22222222-2222-4222-8222-222222222222",
		"?label=33333333-3333-4333-8333-333333333333",
		"?folder=",
		"?folder=%00",
		"?offset=-50",
		"?offset=51",
		"?offset=10050",
		"?unread=true",
		"?view=https://example.test",
		"?mailbox=bad&mailbox=bad",
		`?q=${"a".repeat(201)}`,
	])
		assert.equal(parseInboxRoute(search).invalid, true, search);
	assert.equal(parseInboxRoute("?utm_source=fixture").invalid, false);
});

test("stable conversation routes are mailbox scoped and cannot select a conflicting copy", () => {
	const mailboxId = "11111111-1111-4111-8111-111111111111",
		conversationId = "22222222-2222-4222-8222-222222222222";
	const route = { ...emptyInboxRoute, mailboxId, conversationId };
	assert.deepEqual(parseInboxRoute(inboxHref(route).slice(6)), {
		route,
		invalid: false,
	});
	for (const suffix of [
		`?conversation=${conversationId}`,
		`?mailbox=${mailboxId}&conversation=${conversationId}&message=${conversationId}`,
		`?mailbox=${mailboxId}&conversation=${conversationId}&view=drafts`,
		`?mailbox=${mailboxId}&conversation=${conversationId}&conversation=${conversationId}`,
	])
		assert.equal(parseInboxRoute(suffix).invalid, true);
});

test("unified conversation routes never carry a conflicting mailbox or target", () => {
	const route = {
		...emptyInboxRoute,
		unified: true,
		allFolders: true,
		view: "conversations" as const,
		query: "needle",
		offset: 50,
	};
	assert.deepEqual(parseInboxRoute(inboxHref(route).slice(6)), {
		route,
		invalid: false,
	});
	for (const query of [
		"?unified=1",
		"?unified=1&view=conversations&mailbox=11111111-1111-4111-8111-111111111111",
		"?unified=true&view=conversations",
		"?all=false",
	])
		assert.equal(parseInboxRoute(query).invalid, true);
});
