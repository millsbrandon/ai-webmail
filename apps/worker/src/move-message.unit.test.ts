import assert from "node:assert/strict";
import { test } from "node:test";
import {
	type MoveClient,
	type MoveIdentity,
	moveMessage,
} from "./move-message";

const identity: MoveIdentity = {
	source: "INBOX",
	destination: "Archive",
	uid: 42,
	uidValidity: 7,
};
function fixture() {
	const calls: string[] = [];
	const client: MoveClient = {
		capabilities: new Map([
			["MOVE", true],
			["UIDPLUS", true],
		]),
		async list() {
			calls.push("list");
			return [{ path: "Archive", listed: true, flags: new Set() }];
		},
		async mailboxOpen(path, options) {
			calls.push(`open:${path}:${options.readOnly}`);
			return {
				path,
				uidValidity: path === "INBOX" ? 7n : 9n,
				readOnly: options.readOnly,
				uidNext: 1,
			};
		},
		async fetchOne(uid, query, options) {
			assert.deepEqual(query, { uid: true });
			assert.deepEqual(options, { uid: true });
			assert.equal(uid, "42");
			calls.push("fetch");
			return { uid: 42 };
		},
		async messageMove(uid, destination, options) {
			assert.equal(uid, "42");
			assert.equal(destination, "Archive");
			assert.deepEqual(options, { uid: true });
			calls.push("move");
			return {
				path: "INBOX",
				destination: "Archive",
				uidValidity: 9n,
				uidMap: new Map([[42, 84]]),
			};
		},
	};
	return { client, calls };
}
test("native move checks UID identity and destination then returns exact single-message mapping", async () => {
	const { client, calls } = fixture();
	const result = await moveMessage(
		client,
		identity,
		async (validity, uidNext) => {
			assert.equal(validity, 9);
			assert.equal(uidNext, 1);
			calls.push("durable-intent");
			return true;
		},
	);
	assert.deepEqual(result, {
		state: "moved",
		destination: "Archive",
		uid: 84,
		uidValidity: 9,
	});
	assert.deepEqual(calls, [
		"list",
		"open:Archive:true",
		"open:INBOX:false",
		"fetch",
		"durable-intent",
		"move",
	]);
});
test("missing capabilities and invalid identity never enter provider commands", async () => {
	for (const capability of ["MOVE", "UIDPLUS"]) {
		const { client, calls } = fixture();
		client.capabilities.delete(capability);
		assert.deepEqual(await moveMessage(client, identity, async () => true), {
			state: "unsupported",
		});
		assert.deepEqual(calls, []);
	}
	for (const change of [
		{ uid: 0 },
		{ uidValidity: 4294967296 },
		{ source: "INBOX\n" },
		{ destination: "INBOX" },
	]) {
		const { client, calls } = fixture();
		assert.deepEqual(
			await moveMessage(client, { ...identity, ...change }, async () => true),
			{ state: "invalid" },
		);
		assert.deepEqual(calls, []);
	}
});
test("unavailable destination, UIDVALIDITY reset, missing message and revoked intent do not move", async () => {
	for (const scenario of [
		"destination",
		"reset",
		"missing",
		"cancel",
	] as const) {
		const { client, calls } = fixture();
		if (scenario === "destination") client.list = async () => [];
		if (scenario === "reset") {
			const open = client.mailboxOpen;
			client.mailboxOpen = async (path, options) => ({
				...(await open(path, options)),
				uidValidity: 99n,
			});
		}
		if (scenario === "missing") client.fetchOne = async () => false;
		const result = await moveMessage(
			client,
			identity,
			async () => scenario !== "cancel",
		);
		assert.equal(
			result.state,
			{
				destination: "destination_unavailable",
				reset: "stale",
				missing: "missing",
				cancel: "cancelled",
			}[scenario],
		);
		assert.ok(!calls.includes("move"));
	}
});
test("capability loss after the durable callback still cannot invoke fallback", async () => {
	const { client, calls } = fixture();
	assert.deepEqual(
		await moveMessage(client, identity, async () => {
			client.capabilities.delete("MOVE");
			return true;
		}),
		{ state: "unsupported" },
	);
	assert.ok(!calls.includes("move"));
});
test("protocol failure or missing/invalid mapping is uncertain and never retried", async () => {
	for (const mode of [
		"throw",
		"false",
		"no-map",
		"wrong-map",
		"wrong-validity",
	] as const) {
		const { client } = fixture();
		let moves = 0;
		client.messageMove = async () => {
			moves++;
			if (mode === "throw") throw Error("Disconnected after acceptance");
			if (mode === "false") return false;
			return {
				path: "INBOX",
				destination: "Archive",
				uidValidity: mode === "wrong-validity" ? 10n : 9n,
				...(mode === "no-map"
					? {}
					: { uidMap: new Map([[mode === "wrong-map" ? 43 : 42, 84]]) }),
			};
		};
		assert.deepEqual(await moveMessage(client, identity, async () => true), {
			state: "unknown",
		});
		assert.equal(moves, 1);
	}
});
test("preflight failures never submit a move", async () => {
	const { client, calls } = fixture();
	client.fetchOne = async () => {
		throw Error("offline");
	};
	assert.deepEqual(await moveMessage(client, identity, async () => true), {
		state: "preflight_failed",
	});
	assert.ok(!calls.includes("move"));
});
