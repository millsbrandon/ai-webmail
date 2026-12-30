import assert from "node:assert/strict";
import { test } from "node:test";
import { newSendScheduleAllowed, parseSendSchedule } from "./send-schedule";

test("immutable schedules accept canonical UTC and bound new sends to 90 days", () => {
	const now = new Date("2026-01-01T00:00:00.000Z");
	assert.equal(parseSendSchedule(undefined), null);
	for (const value of [
		"2026-01-01",
		"2026-02-30T00:00:00.000Z",
		"2026-01-01T00:00:00+01:00",
		10,
		{},
		"invalid",
	])
		assert.equal(parseSendSchedule(value), undefined);
	assert.equal(parseSendSchedule(now.toISOString())?.getTime(), now.getTime());
	assert.equal(newSendScheduleAllowed(null, now), true);
	assert.equal(newSendScheduleAllowed(now, now), false);
	assert.equal(newSendScheduleAllowed(new Date(now.getTime() + 1), now), true);
	assert.equal(
		newSendScheduleAllowed(new Date(now.getTime() + 90 * 86400000), now),
		true,
	);
	assert.equal(
		newSendScheduleAllowed(new Date(now.getTime() + 90 * 86400000 + 1), now),
		false,
	);
});
