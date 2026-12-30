import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { DraftCopy } from "./append-draft";
import {
	type DraftRetireClient,
	inspectDraftCopy,
	retireDraftCopy,
} from "./retire-draft";

const raw = Buffer.from("From: fixture@example.test\r\n\r\nSynthetic\r\n");
const identity = (): DraftCopy => ({
	path: "Drafts",
	uid: 12,
	uidValidity: 8,
	size: raw.length,
	contentHash: createHash("sha256").update(raw).digest("hex"),
});
function fixture() {
	let present = true;
	const calls: string[] = [];
	const client: DraftRetireClient = {
		capabilities: new Map([["UIDPLUS", true]]),
		async list() {
			calls.push("list");
			return [{ path: "Drafts", listed: true, flags: new Set(["\\Drafts"]) }];
		},
		async mailboxOpen(path, options) {
			calls.push(options.readOnly ? "readonly" : "writable");
			return { path, readOnly: options.readOnly, uidValidity: 8n };
		},
		async fetchOne(uid, query, options) {
			calls.push("fetch");
			assert.equal(uid, "12");
			assert.deepEqual(options, { uid: true });
			assert.equal(query.source.maxLength, raw.length + 1);
			return present
				? {
						uid: 12,
						size: raw.length,
						source: Buffer.from(raw),
						flags: new Set(["\\Draft", "\\Seen"]),
					}
				: false;
		},
		async deleteExactUid(uid, options) {
			calls.push("delete");
			assert.equal(uid, "12");
			assert.deepEqual(options, { uid: true });
			present = false;
			return true;
		},
	};
	return {
		client,
		calls,
		missing: () => {
			present = false;
		},
	};
}
test("exact tracked retirement checkpoints before one UID delete and verifies absence read-only", async () => {
	const f = fixture();
	assert.deepEqual(
		await retireDraftCopy(f.client, identity(), async (copy) => {
			f.calls.push("checkpoint");
			assert.deepEqual(copy, identity());
			return true;
		}),
		{ state: "retired" },
	);
	assert.deepEqual(f.calls, [
		"list",
		"writable",
		"fetch",
		"checkpoint",
		"delete",
		"list",
		"readonly",
		"fetch",
	]);
});
test("inspection is read-only and distinguishes missing from changed epoch and unavailable", async () => {
	const f = fixture();
	assert.deepEqual(await inspectDraftCopy(f.client, identity()), {
		state: "matching",
	});
	f.missing();
	assert.deepEqual(await inspectDraftCopy(f.client, identity()), {
		state: "missing",
	});
	f.client.mailboxOpen = async (path) => ({
		path,
		readOnly: true,
		uidValidity: 9n,
	});
	assert.deepEqual(await inspectDraftCopy(f.client, identity()), {
		state: "unavailable",
		reason: "identity",
	});
	assert.ok(!f.calls.includes("delete"));
	assert.ok(!f.calls.includes("writable"));
	f.client.list = async () => {
		throw Error("offline");
	};
	assert.deepEqual(await inspectDraftCopy(f.client, identity()), {
		state: "unavailable",
		reason: "transport",
	});
});
test("unsupported, invalid, changed and denied copies cannot reach delete", async () => {
	for (const kind of [
		"unsupported",
		"invalid",
		"changed",
		"deleted",
		"notdraft",
		"denied",
		"missing",
		"epoch",
		"lostcap",
	]) {
		const f = fixture();
		const copy = identity();
		let checks = 0;
		if (kind === "unsupported") f.client.capabilities.clear();
		if (kind === "invalid") copy.uid = 0;
		if (kind === "changed")
			f.client.fetchOne = async () => ({
				uid: 12,
				size: raw.length,
				source: Buffer.alloc(raw.length),
				flags: new Set(["\\Draft"]),
			});
		if (kind === "deleted" || kind === "notdraft")
			f.client.fetchOne = async () => ({
				uid: 12,
				size: raw.length,
				source: raw,
				flags: new Set(
					kind === "deleted" ? ["\\Draft", "\\Deleted"] : ["\\Seen"],
				),
			});
		if (kind === "missing") f.missing();
		if (kind === "epoch")
			f.client.mailboxOpen = async (path) => ({
				path,
				readOnly: false,
				uidValidity: 9n,
			});
		const result = await retireDraftCopy(f.client, copy, async () => {
			checks++;
			if (kind === "lostcap") f.client.capabilities.clear();
			return kind !== "denied";
		});
		assert.equal(
			result.state,
			kind === "missing" ? "missing" : "blocked",
			kind,
		);
		assert.ok(!f.calls.includes("delete"), kind);
		assert.equal(
			checks,
			["denied", "lostcap", "missing"].includes(kind) ? 1 : 0,
			kind,
		);
	}
});
test("partial/lost delete and unverifiable completion stay unknown without replay", async () => {
	for (const kind of ["false", "throw", "stillpresent", "verifyfailure"]) {
		const f = fixture();
		let writes = 0;
		f.client.deleteExactUid = async () => {
			writes++;
			if (kind === "throw") throw Error("connection lost");
			if (kind === "verifyfailure")
				f.client.list = async () => {
					throw Error("offline");
				};
			return kind !== "false";
		};
		assert.deepEqual(
			await retireDraftCopy(f.client, identity(), async () => true),
			{ state: "unknown" },
		);
		assert.equal(writes, 1);
	}
});
test("caller mutation cannot redirect a retirement after async preflight", async () => {
	const f = fixture();
	const copy = identity();
	const list = f.client.list;
	f.client.list = async () => {
		copy.uid = 999;
		copy.path = "Other";
		return list();
	};
	assert.deepEqual(
		await retireDraftCopy(f.client, copy, async (snapshot) => {
			assert.equal(snapshot.uid, 12);
			assert.equal(snapshot.path, "Drafts");
			return true;
		}),
		{ state: "retired" },
	);
});
