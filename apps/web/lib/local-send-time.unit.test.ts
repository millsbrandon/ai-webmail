import assert from "node:assert/strict";
import { test } from "node:test";
import { localSendCandidates } from "./local-send-time";

test("local scheduling rejects DST gaps and exposes both repeated occurrences", () => {
	const previous = process.env.TZ;
	try {
		process.env.TZ = "America/New_York";
		assert.deepEqual(localSendCandidates("2027-03-14T02:30"), []);
		assert.deepEqual(localSendCandidates("2027-11-07T01:30"), [
			"2027-11-07T05:30:00.000Z",
			"2027-11-07T06:30:00.000Z",
		]);
		assert.deepEqual(localSendCandidates("2027-02-30T12:00"), []);
		assert.deepEqual(localSendCandidates("2027-01-01T12:00"), [
			"2027-01-01T17:00:00.000Z",
		]);
		process.env.TZ = "Australia/Lord_Howe";
		assert.deepEqual(localSendCandidates("2027-04-04T01:45"), [
			"2027-04-03T14:45:00.000Z",
			"2027-04-03T15:15:00.000Z",
		]);
	} finally {
		if (previous === undefined) delete process.env.TZ;
		else process.env.TZ = previous;
	}
});
