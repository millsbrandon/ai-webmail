import assert from "node:assert/strict";
import { test } from "node:test";
import type { ImapFlow } from "imapflow";
import {
	readThreadHeaders,
	threadHeaderByteLimit,
} from "./read-thread-headers";

const client = (headers: Buffer, responseUid = 7) =>
	({
		fetchOne: async (uid: string, query: unknown, options: unknown) => {
			assert.equal(uid, "7");
			assert.deepEqual(query, {
				uid: true,
				bodyParts: [
					{ key: "HEADER", start: 0, maxLength: threadHeaderByteLimit + 1 },
				],
			});
			assert.deepEqual(options, { uid: true });
			return { uid: responseUid, headers };
		},
	}) as unknown as Pick<ImapFlow, "fetchOne">;
test("header recovery requests a bounded UID header section and preserves independent ancestry", async () => {
	const result = await readThreadHeaders(
		client(
			Buffer.from(
				"Message-ID: <Case@x>\r\nIn-Reply-To: <Parent@x>\r\nReferences: <Root@x>\r\n\r\n",
			),
		),
		7,
	);
	assert.equal(result.complete, true);
	assert.equal(result.inReplyTo, "Parent@x");
	assert.deepEqual(result.references, ["Root@x"]);
});
test("oversized and unterminated headers remain incomplete; bad transport identity throws", async () => {
	assert.equal(
		(
			await readThreadHeaders(
				client(Buffer.alloc(threadHeaderByteLimit + 1, 65)),
				7,
			)
		).truncated,
		true,
	);
	assert.equal(
		(await readThreadHeaders(client(Buffer.from("Message-ID: <a@x>\r\n")), 7))
			.invalid,
		true,
	);
	await assert.rejects(
		readThreadHeaders(client(Buffer.alloc(threadHeaderByteLimit + 2)), 7),
		/bound/,
	);
	await assert.rejects(
		readThreadHeaders(client(Buffer.from("\r\n"), 8), 7),
		/Incomplete/,
	);
	await assert.rejects(
		readThreadHeaders(client(Buffer.from("\r\n")), -1),
		/UID/,
	);
	assert.equal(
		(await readThreadHeaders(client(Buffer.from("\r\n")), 7)).complete,
		true,
	);
});
