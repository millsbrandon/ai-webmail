import assert from "node:assert/strict";
import { test } from "node:test";
import { planConversationMerges } from "./conversation-merges";

const component = (messageIds: string[], blocked = false) => ({
	messageIds,
	blocked,
	cycle: blocked,
});
test("disconnected evidence never automatically splits an existing membership", () => {
	assert.deepEqual(
		planConversationMerges(
			[{ id: "a", sealed: false }],
			[
				{ id: "1", conversationId: "a" },
				{ id: "2", conversationId: "a" },
			],
			[component(["1"]), component(["2"])],
		),
		{ merges: [], ambiguous: [] },
	);
});
test("a blocked component protects reused membership from merges through a different component", () => {
	const groups = [
		{ id: "a", sealed: false },
		{ id: "b", sealed: false },
	];
	const members = [
		{ id: "1", conversationId: "a" },
		{ id: "2", conversationId: "a" },
		{ id: "3", conversationId: "b" },
	];
	assert.deepEqual(
		planConversationMerges(groups, members, [
			component(["1"], true),
			component(["2", "3"]),
		]),
		{ merges: [], ambiguous: [["a", "b"]] },
	);
});
test("bridges across sealed groups remain ambiguous while one sealed target can receive an unambiguous join", () => {
	const groups = [
		{ id: "a", sealed: true },
		{ id: "b", sealed: false },
		{ id: "c", sealed: true },
	];
	const members = groups.map((group) => ({
		id: group.id,
		conversationId: group.id,
	}));
	assert.deepEqual(
		planConversationMerges(groups, members, [component(["a", "b", "c"])]),
		{ merges: [], ambiguous: [["a", "b", "c"]] },
	);
	assert.deepEqual(
		planConversationMerges(groups, members, [
			component(["b", "c"]),
			component(["a"]),
		]),
		{ merges: [{ target: "c", sources: ["b"] }], ambiguous: [] },
	);
});
test("canonical choice is deterministic and every identity needs exactly one component", () => {
	const groups = [
		{ id: "b", sealed: false },
		{ id: "a", sealed: false },
	];
	const members = groups.map((group) => ({
		id: group.id,
		conversationId: group.id,
	}));
	assert.deepEqual(
		planConversationMerges(groups, members, [component(["b", "a"])]).merges,
		[{ target: "a", sources: ["b"] }],
	);
	assert.throws(
		() => planConversationMerges(groups, members, [component(["a"])]),
		/coverage/,
	);
	assert.throws(
		() =>
			planConversationMerges(groups, members, [
				component(["a", "b"]),
				component(["a"]),
			]),
		/coverage/,
	);
});
