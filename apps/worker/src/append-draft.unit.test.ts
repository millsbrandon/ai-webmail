import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { ImapFlow } from "imapflow";
import {
	appendDraftCopy as appendProtocol,
	type DraftAppendClient,
	type DraftCopy,
	maxDraftCopyBytes,
} from "./append-draft";

// Most unit cases use an in-memory receipt sink; dedicated cases verify ordering.
const appendDraftCopy = (
	client: DraftAppendClient,
	path: string,
	bytes: Buffer,
	previous: DraftCopy | undefined,
	before: Parameters<typeof appendProtocol>[4],
	record: Parameters<typeof appendProtocol>[5] = async () => {},
) => appendProtocol(client, path, bytes, previous, before, record);

// Compile-time compatibility with the pinned provider adapter.
const compatible = (client: ImapFlow): DraftAppendClient => client;
void compatible;
const raw = Buffer.from(
	"From: fixture@example.com\r\nSubject: Draft\r\n\r\nUnsent synthetic content.\r\n",
);
const digest = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");
function fixture() {
	const old = Buffer.from("Original unsent draft\r\n");
	const previous: DraftCopy = {
		path: "Drafts",
		uid: 4,
		uidValidity: 8,
		size: old.length,
		contentHash: digest(old),
	};
	const records = new Map<
		number,
		{ uid: number; size: number; flags: Set<string>; source: Buffer }
	>([
		[4, { uid: 4, size: old.length, flags: new Set(["\\Draft"]), source: old }],
	]);
	const folder = {
		path: "Drafts",
		readOnly: true,
		uidValidity: 8n,
		uidNext: 10,
	};
	const appends: Buffer[] = [],
		reads: number[] = [];
	const client: DraftAppendClient = {
		capabilities: new Map([["UIDPLUS", true]]),
		async list() {
			return [{ path: "Drafts", listed: true, flags: new Set<string>() }];
		},
		async mailboxOpen(path, options) {
			assert.equal(path, "Drafts");
			assert.equal(options.readOnly, true);
			return folder;
		},
		async fetchOne(uid, query, options) {
			assert.equal(options.uid, true);
			assert.equal(query.source.start, 0);
			reads.push(query.source.maxLength);
			return records.get(Number(uid)) ?? false;
		},
		async append(path, content, flags) {
			assert.equal(path, "Drafts");
			assert.deepEqual(flags, ["\\Draft", "\\Seen"]);
			appends.push(Buffer.from(content));
			const uid = folder.uidNext++;
			records.set(uid, {
				uid,
				size: content.length,
				flags: new Set(flags),
				source: Buffer.from(content),
			});
			return { destination: path, uid, uidValidity: folder.uidValidity };
		},
	};
	return { client, previous, records, folder, appends, reads };
}
test("draft append records exact preflight bytes and confirms one new copy without retiring old drafts", async () => {
	const f = fixture();
	const bytes = Buffer.from(raw);
	const result = await appendDraftCopy(
		f.client,
		"Drafts",
		bytes,
		f.previous,
		async (snapshot) => {
			assert.deepEqual(snapshot, {
				path: "Drafts",
				uidValidity: 8,
				startUidNext: 10,
				size: raw.length,
				contentHash: digest(raw),
			});
			bytes.fill(0); // caller changes cannot alter the approved snapshot
			assert.equal(f.appends.length, 0);
			return true;
		},
	);
	assert.deepEqual(result, {
		state: "appended",
		copy: {
			path: "Drafts",
			uid: 10,
			uidValidity: 8,
			size: raw.length,
			contentHash: digest(raw),
		},
	});
	assert.equal(f.appends.length, 1);
	assert.deepEqual(f.appends[0], raw);
	assert.ok(f.records.has(4));
	assert.equal(f.records.size, 2);
	assert.deepEqual(f.reads, [f.previous.size + 1, raw.length + 1]);
});
test("first copy needs a selectable exact folder, UIDPLUS and a durable authorization callback", async () => {
	for (const mode of [
		"unsupported",
		"missing",
		"duplicate",
		"too_many",
		"readonly",
		"cancelled",
		"lost_capability",
		"failed_callback",
	] as const) {
		const f = fixture();
		let callbacks = 0;
		if (mode === "unsupported") f.client.capabilities.clear();
		if (mode === "missing") f.client.list = async () => [];
		if (mode === "duplicate")
			f.client.list = async () =>
				Array.from({ length: 2 }, () => ({
					path: "Drafts",
					listed: true,
					flags: new Set<string>(),
				}));
		if (mode === "too_many")
			f.client.list = async () =>
				Array.from({ length: 101 }, (_, i) => ({
					path: i ? `Other${i}` : "Drafts",
					listed: true,
					flags: new Set<string>(),
				}));
		if (mode === "readonly") f.folder.readOnly = false;
		const result = await appendDraftCopy(
			f.client,
			"Drafts",
			raw,
			undefined,
			async () => {
				callbacks++;
				if (mode === "failed_callback")
					throw Error("Lost local transaction response");
				if (mode === "lost_capability") f.client.capabilities.clear();
				return mode !== "cancelled";
			},
		);
		assert.equal(result.state, "blocked", mode);
		assert.equal(f.appends.length, 0, mode);
		if (
			["unsupported", "missing", "duplicate", "too_many", "readonly"].includes(
				mode,
			)
		)
			assert.equal(callbacks, 0);
	}
	const f = fixture();
	assert.equal(
		(
			await appendDraftCopy(
				f.client,
				"Drafts",
				raw,
				undefined,
				async () => true,
			)
		).state,
		"appended",
	);
});
test("changed or missing tracked originals stop before APPEND and preserve provider copies", async () => {
	for (const mode of [
		"epoch",
		"missing",
		"bytes",
		"size",
		"not_draft",
		"deleted",
		"truncated",
	] as const) {
		const f = fixture();
		const original = f.records.get(4);
		assert.ok(original);
		if (mode === "epoch") f.folder.uidValidity++;
		if (mode === "missing") f.records.delete(4);
		if (mode === "bytes") original.source.fill(65);
		if (mode === "size") original.size++;
		if (mode === "not_draft") original.flags.clear();
		if (mode === "deleted") original.flags.add("\\Deleted");
		if (mode === "truncated") original.source = original.source.subarray(1);
		assert.deepEqual(
			await appendDraftCopy(f.client, "Drafts", raw, f.previous, async () => {
				throw Error("Must not be reached");
			}),
			{ state: "blocked", reason: "source_conflict" },
			mode,
		);
		assert.equal(f.appends.length, 0);
	}
});
test("uncertain APPEND, invalid mapping and failed byte verification never replay or retire the original", async () => {
	for (const mode of [
		"throw",
		"false",
		"uid",
		"epoch",
		"path",
		"missing_copy",
		"modified_copy",
		"missing_flag",
		"fetch_failure",
	] as const) {
		const f = fixture();
		const append = f.client.append;
		f.client.append = async (...args) => {
			const result = await append(...args);
			assert.ok(result);
			if (mode === "throw") throw Error("Connection lost after acceptance");
			if (mode === "false") return false;
			if (mode === "uid") return { ...result, uid: 3 };
			if (mode === "epoch") return { ...result, uidValidity: 9n };
			if (mode === "path") return { ...result, destination: "Other" };
			const copy = f.records.get(10);
			assert.ok(copy);
			if (mode === "missing_copy") f.records.delete(10);
			if (mode === "modified_copy") copy.source.fill(66);
			if (mode === "missing_flag") copy.flags.clear();
			if (mode === "fetch_failure")
				f.client.fetchOne = async () => {
					throw Error("Connection lost");
				};
			return result;
		};
		assert.deepEqual(
			await appendDraftCopy(
				f.client,
				"Drafts",
				raw,
				f.previous,
				async () => true,
			),
			[
				"missing_copy",
				"modified_copy",
				"missing_flag",
				"fetch_failure",
			].includes(mode)
				? {
						state: "verification_pending",
						copy: {
							path: "Drafts",
							uid: 10,
							uidValidity: 8,
							size: raw.length,
							contentHash: digest(raw),
						},
					}
				: { state: "unknown" },
			mode,
		);
		assert.equal(f.appends.length, 1, mode);
		assert.ok(f.records.has(4));
	}
});
test("invalid draft identity and oversized content never invoke the provider", async () => {
	for (const [path, bytes, previous] of [
		["Bad\r\nFolder", raw, undefined],
		["Drafts", Buffer.alloc(0), undefined],
		["Drafts", Buffer.alloc(maxDraftCopyBytes + 1), undefined],
		["Drafts", raw, { ...fixture().previous, uid: 0 }],
		["Drafts", raw, { ...fixture().previous, path: "Other" }],
	] as const) {
		const f = fixture();
		f.client.list = async () => {
			throw Error("Must not call provider");
		};
		assert.deepEqual(
			await appendDraftCopy(f.client, path, bytes, previous, async () => true),
			{ state: "blocked", reason: "invalid" },
		);
	}
});

test("acknowledged mapping is checkpointed before verification and survives checkpoint failure", async () => {
	for (const failed of [false, true]) {
		const f = fixture();
		let checkpointed = false;
		const fetch = f.client.fetchOne;
		f.client.fetchOne = async (...args) => {
			if (args[0] === "10") assert.ok(checkpointed);
			return fetch(...args);
		};
		const result = await appendDraftCopy(
			f.client,
			"Drafts",
			raw,
			f.previous,
			async () => true,
			async (copy) => {
				assert.equal(copy.uid, 10);
				assert.equal(copy.path, "Drafts");
				checkpointed = true;
				if (failed) throw Error("Database response lost");
			},
		);
		assert.equal(result.state, failed ? "verification_pending" : "appended");
		assert.ok("copy" in result);
		assert.equal(result.copy.uid, 10);
		assert.equal(f.appends.length, 1);
		assert.ok(f.records.has(4));
	}
});

test("caller mutation of previous identity during preflight cannot redirect verification", async () => {
	const f = fixture();
	const list = f.client.list;
	f.client.list = async () => {
		f.previous.uid = 999;
		f.previous.contentHash = "0".repeat(64);
		return list();
	};
	assert.equal(
		(
			await appendDraftCopy(
				f.client,
				"Drafts",
				raw,
				f.previous,
				async () => true,
			)
		).state,
		"appended",
	);
	assert.ok(f.records.has(4));
});
