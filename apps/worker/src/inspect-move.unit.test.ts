import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
	inspectMove,
	type MoveEvidence,
	type MoveInspector,
} from "./inspect-move";

const raw = Buffer.from("Subject: Fixture\r\n\r\nOriginal bytes");
const evidence: MoveEvidence = {
	source: "INBOX",
	destination: "Archive",
	uid: 4,
	uidValidity: 7,
	destinationUidValidity: 8,
	destinationStartUidNext: 10,
	sourceContentHash: createHash("sha256").update(raw).digest("hex"),
	sourceSize: raw.length,
};
function fixture() {
	let current = "",
		original = true,
		target: Buffer | undefined,
		validity = 8n,
		next = 11;
	const calls: string[] = [];
	const client: MoveInspector = {
		async mailboxOpen(path, options) {
			assert.equal(options.readOnly, true);
			current = path;
			calls.push(`open:${path}`);
			return {
				path,
				readOnly: true,
				uidValidity: path === "INBOX" ? 7n : validity,
				uidNext: path === "INBOX" ? 5 : next,
			};
		},
		async fetchOne(uid, query, options) {
			assert.equal(options.uid, true);
			calls.push(`fetch:${current}:${uid}`);
			const bytes = current === "INBOX" ? (original ? raw : undefined) : target;
			const expected = current === "INBOX" ? 4 : 10;
			if (Number(uid) !== expected || !bytes) return false;
			return {
				uid: expected,
				size: bytes.length,
				...(query.source ? { source: bytes } : {}),
			};
		},
		async fetchAll(range, query, options) {
			assert.equal(range, "10:10");
			assert.equal(query.size, true);
			assert.equal(options.uid, true);
			return target ? [{ uid: 10, size: target.length }] : [];
		},
	};
	return {
		client,
		calls,
		setSource: (v: boolean) => {
			original = v;
		},
		setTarget: (v: Buffer | undefined) => {
			target = v;
		},
		setValidity: (v: bigint) => {
			validity = v;
		},
		setNext: (v: number) => {
			next = v;
		},
	};
}
test("read-only recovery confirms original only when no new matching destination copy exists", async () => {
	const f = fixture();
	assert.deepEqual(await inspectMove(f.client, evidence), {
		state: "not_moved",
	});
	f.setTarget(raw);
	assert.equal((await inspectMove(f.client, evidence)).state, "blocked");
	f.setTarget(Buffer.from("Different bytes"));
	assert.deepEqual(await inspectMove(f.client, evidence), {
		state: "not_moved",
	});
});
test("explicit destination review needs a post-attempt exact copy and absent original", async () => {
	const f = fixture();
	f.setTarget(raw);
	assert.equal((await inspectMove(f.client, evidence, 10)).state, "blocked");
	f.setSource(false);
	assert.deepEqual(await inspectMove(f.client, evidence, 10), {
		state: "moved",
		uid: 10,
		uidValidity: 8,
	});
	for (const candidate of [0, 9, 11, NaN])
		assert.equal(
			(await inspectMove(f.client, evidence, candidate)).state,
			"blocked",
		);
	f.setTarget(Buffer.from("Subject: Fixture\r\n\r\nChanged! bytes"));
	assert.equal((await inspectMove(f.client, evidence, 10)).state, "blocked");
});
test("missing evidence, UID reset, network failure and inconsistent inventory remain blocked", async () => {
	const f = fixture();
	assert.equal(
		(await inspectMove(f.client, { ...evidence, sourceContentHash: null }))
			.state,
		"blocked",
	);
	assert.equal(f.calls.length, 0);
	f.setValidity(9n);
	assert.equal((await inspectMove(f.client, evidence)).state, "blocked");
	f.setValidity(8n);
	f.client.fetchAll = async () => {
		throw Error("Disconnected");
	};
	assert.equal((await inspectMove(f.client, evidence)).state, "blocked");
	f.client.fetchAll = async () => [{ uid: 9, size: raw.length }];
	assert.equal((await inspectMove(f.client, evidence)).state, "blocked");
	f.setNext(1012);
	assert.equal((await inspectMove(f.client, evidence)).state, "blocked");
});
test("a changing destination or incomplete bytes cannot clear uncertainty", async () => {
	const f = fixture();
	const open = f.client.mailboxOpen;
	let opens = 0;
	f.client.mailboxOpen = async (...args) => {
		const result = await open(...args);
		if (args[0] === "Archive" && ++opens === 3) result.uidNext++;
		return result;
	};
	assert.equal((await inspectMove(f.client, evidence)).state, "blocked");
	const g = fixture();
	g.setSource(false);
	g.setTarget(raw);
	const fetch = g.client.fetchOne;
	g.client.fetchOne = async (...args) => {
		const row = await fetch(...args);
		return row && args[1].source ? { ...row, source: raw.subarray(0, 4) } : row;
	};
	assert.equal((await inspectMove(g.client, evidence, 10)).state, "blocked");
});
