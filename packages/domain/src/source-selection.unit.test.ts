import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { selectSourceFragment } from "./source-selection";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
test("source sharing confirms exact bounded Unicode codepoint selection without exposing the rest of the body", () => {
	const body = "Private name. 😀 Shared fictional policy. Private reference.";
	const points = Array.from(body),
		start = points.indexOf("😀"),
		text = "😀 Shared fictional policy.";
	const result = selectSourceFragment(
		body,
		start,
		start + Array.from(text).length,
		hash(text),
	);
	assert.equal(result?.text, text);
	assert(!result?.text.includes("Private"));
	assert.equal(
		selectSourceFragment(
			body,
			start,
			start + Array.from(text).length,
			hash("edited"),
		),
		null,
	);
	assert.equal(selectSourceFragment(body, -1, 2, hash("x")), null);
	assert.equal(selectSourceFragment(body, 0, 9999, hash("x")), null);
	assert.equal(selectSourceFragment(body, 0.5, 1, hash("x")), null);
	assert.equal(
		selectSourceFragment(" ".repeat(3), 0, 3, hash(" ".repeat(3))),
		null,
	);
	assert.equal(
		selectSourceFragment("😀".repeat(3000), 0, 3000, hash("😀".repeat(3000))),
		null,
	);
	assert.equal(selectSourceFragment("\ud800", 0, 1, hash("\ud800")), null);
	assert.equal(
		selectSourceFragment("x".repeat(8192), 0, 8192, hash("x".repeat(8192)))
			?.text.length,
		8192,
	);
});
