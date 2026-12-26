import assert from "node:assert/strict";
import { test } from "node:test";
import { pollAccount } from "./live-poll";

test("live polling requires explicit opt-in and a complete mailbox binding", () => {
	assert.equal(pollAccount({}), undefined);
	assert.equal(
		pollAccount({ MAIL_POLL_ENABLED: "false", MAIL_PASSWORD: "unused" }),
		undefined,
	);
	assert.throws(() => pollAccount({ MAIL_POLL_ENABLED: "true" }), /incomplete/);
	const env = {
		MAIL_POLL_ENABLED: "true",
		MAIL_ORGANIZATION_ID: "00000000-0000-4000-8000-000000000001",
		MAIL_MAILBOX_ID: "00000000-0000-4000-8000-000000000002",
		MAIL_USER: "fixture@example.test",
		MAIL_PASSWORD: "fixture",
	};
	assert.equal(pollAccount(env)?.user, env.MAIL_USER);
	assert.throws(() =>
		pollAccount({ ...env, MAIL_USER: "fixture@example.test\r\n" }),
	);
});
