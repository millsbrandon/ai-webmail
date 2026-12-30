import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type ConversationMessage,
	planConversations,
} from "./conversation-plan";

const scope = { organizationId: "org", mailboxId: "box" };
const message = (
	id: string,
	extra: Partial<ConversationMessage> = {},
): ConversationMessage => ({
	...scope,
	id,
	messageId: `${id}@example.test`,
	inReplyTo: null,
	references: [],
	headersComplete: true,
	contentHash: "a".repeat(64),
	size: 100,
	...extra,
});
const plan = (
	messages: ConversationMessage[],
	separations: [string, string][] = [],
) =>
	planConversations(scope, {
		...scope,
		revision: "revision-1",
		complete: true,
		messages,
		separations,
	});
const complete = (result: ReturnType<typeof plan>) => {
	assert.equal(result.kind, "complete");
	if (result.kind !== "complete") throw new Error("Expected complete plan");
	return result;
};

test("explicit ancestors join out-of-order history and absent-parent siblings deterministically", () => {
	const a = message("a", { inReplyTo: "parent@example.test" });
	const b = message("b", { references: ["parent@example.test"] });
	assert.deepEqual(complete(plan([b, a])).components, [
		{ messageIds: ["a", "b"], blocked: false, cycle: false },
	]);
	const parent = message("parent");
	assert.deepEqual(plan([parent, a, b]), plan([b, parent, a]));
	assert.deepEqual(complete(plan([a, b, parent])).components[0]?.messageIds, [
		"a",
		"b",
		"parent",
	]);
});

test("folder copies retain every row; collisions and unknown hashes never bridge by ID", () => {
	const a = message("a");
	const copy = message("copy", { messageId: a.messageId });
	const reply = message("reply", { inReplyTo: a.messageId });
	assert.equal(complete(plan([a, copy, reply])).components.length, 1);
	for (const contentHash of [null, "b".repeat(64)]) {
		const result = complete(plan([a, { ...copy, contentHash }, reply]));
		assert.equal(result.components.length, 3);
		assert.deepEqual(result.collidingMessageIds, [a.messageId]);
	}
});

test("wire identifiers remain case sensitive; unrelated and anonymous messages stay separate", () => {
	assert.equal(
		complete(
			plan([
				message("A"),
				message("a"),
				message("anonymous", { messageId: null }),
			]),
		).components.length,
		3,
	);
});

test("cycles are bounded and block membership changes including dependent descendants", () => {
	const result = complete(
		plan([
			message("a", { inReplyTo: "b@example.test" }),
			message("b", { inReplyTo: "a@example.test" }),
			message("c", { inReplyTo: "b@example.test" }),
		]),
	);
	assert.deepEqual(result.components, [
		{ messageIds: ["a", "b", "c"], cycle: true, blocked: true },
	]);
	assert.equal(
		complete(plan([message("a", { inReplyTo: "a@example.test" })]))
			.components[0]?.blocked,
		true,
	);
});

test("durable split boundaries block an entire proposed bridge, independent of input order", () => {
	const rows = [
		message("a"),
		message("b"),
		message("bridge", { references: ["a@example.test", "b@example.test"] }),
	];
	const result = complete(plan(rows, [["a", "b"]]));
	assert.equal(result.components[0]?.blocked, true);
	assert.deepEqual(
		plan(rows, [["a", "b"]]),
		plan([...rows].reverse(), [["b", "a"]]),
	);
	assert.throws(() => plan(rows, [["a", "missing"]]), /separation/);
});

test("partial inventories, incomplete headers, malformed IDs and bounds produce no membership proposals", () => {
	assert.equal(
		planConversations(scope, {
			...scope,
			revision: "r",
			complete: false,
			messages: [],
			separations: [],
		}).kind,
		"incomplete",
	);
	for (const extra of [
		{ headersComplete: false },
		{ references: ["bad id"] },
		{ references: Array(51).fill("a@x") },
	])
		assert.equal(plan([message("a", extra)]).kind, "incomplete");
	assert.equal(
		plan(Array.from({ length: 10_001 }, (_, i) => message(String(i)))).kind,
		"incomplete",
	);
});

test("scope mixing and duplicate storage identities are rejected", () => {
	assert.throws(() => plan([message("a", { mailboxId: "other" })]), /scope/);
	assert.throws(
		() => plan([message("a", { organizationId: "other" })]),
		/scope/,
	);
	assert.throws(() => plan([message("a"), message("a")]), /identity/);
	assert.throws(
		() =>
			planConversations(scope, {
				...scope,
				mailboxId: "other",
				revision: "r",
				complete: true,
				messages: [],
				separations: [],
			}),
		/scope/,
	);
});

test("aggregate identifier count and UTF-8 byte limits reject the whole proposal", () => {
	const count = plan(
		Array.from({ length: 4000 }, (_, index) =>
			message(String(index), {
				inReplyTo: "parent@x",
				references: Array.from({ length: 50 }, (_, ref) => `${ref}@x`),
			}),
		),
	);
	assert.deepEqual(count, {
		kind: "incomplete",
		revision: "revision-1",
		reason: "limit",
	});
	const bytes = plan(
		Array.from({ length: 200 }, (_, index) =>
			message(String(index), {
				references: Array.from(
					{ length: 50 },
					(_, ref) => `${"x".repeat(900)}${ref}@x`,
				),
			}),
		),
	);
	assert.deepEqual(bytes, {
		kind: "incomplete",
		revision: "revision-1",
		reason: "limit",
	});
});
