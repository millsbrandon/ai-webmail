import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import {
	createSecureContext,
	createServer as secureServer,
	TLSSocket,
} from "node:tls";
import { createDatabase } from "@ai-webmail/db/client";
import { importInbox } from "@ai-webmail/domain/inbox-import";
import { draftRetireClient } from "./draft-retire-client";
import { syncTestInbox } from "./read-inbox";
import { readThreadHeaders } from "./read-thread-headers";
import { retireDraftCopy } from "./retire-draft";
import { deliverMessage, verifyMailbox, withMailbox } from "./transport";

const dir = mkdtempSync(join(tmpdir(), "mail-fixture-"));
const auth = { user: "fixture@example.test", pass: randomUUID() };
const commands: string[] = [];
const headerCommands: string[] = [];
const servers: Server[] = [];
const sockets = new Set<Socket>();
let fixture: { imapPort: number; smtpPort: number; ca: Buffer };
let refuseTls = false;
let rejectRecipient = "";
let exists = 1;
let validity = 42;
let seen = false;
let partial = false;
let downloads = 0;
let submitted = "";
let draftMode: "off" | "normal" | "capability_loss" = "off";
let draftExists = true;
let unrelatedDeletedExists = true;
const draftCommands: string[] = [];
const envelopeRecipients: string[] = [];
const raw =
	"From: Fictional <sender@example.test>\r\nTo: fixture@example.test\r\nSubject: Test update\r\nMessage-ID: <one@example.test>\r\n\r\nA fictional message.\r\n";
function lines(socket: Socket, handle: (line: string) => void) {
	let buffer = "";
	socket.on("error", () => {});
	socket.on("data", (chunk) => {
		buffer += chunk.toString();
		while (buffer.includes("\r\n")) {
			const pos = buffer.indexOf("\r\n");
			const line = buffer.slice(0, pos);
			buffer = buffer.slice(pos + 2);
			handle(line);
		}
	});
}
async function listen(server: Server) {
	servers.push(server);
	server.on("connection", (socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const value = server.address();
	assert.ok(value && typeof value !== "string");
	return value.port;
}
before(async () => {
	writeFileSync(
		join(dir, "cert.cnf"),
		"[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=localhost\n[ext]\nsubjectAltName=DNS:localhost\nbasicConstraints=critical,CA:TRUE\n",
	);
	execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-days",
			"1",
			"-config",
			"cert.cnf",
			"-keyout",
			"key.pem",
			"-out",
			"cert.pem",
		],
		{ cwd: dir, stdio: "ignore" },
	);
	const tls = {
		key: readFileSync(join(dir, "key.pem")),
		cert: readFileSync(join(dir, "cert.pem")),
	};
	const imapPort = await listen(
		secureServer(tls, (s) => {
			s.write("* OK [CAPABILITY IMAP4rev1] ready\r\n");
			lines(s, (line) => {
				const [tag, verb] = line.split(" ");
				commands.push(verb);
				if (draftMode !== "off" && !["LOGIN", "AUTHENTICATE"].includes(verb))
					draftCommands.push(line.slice(tag.length + 1));
				if (draftMode !== "off" && verb === "UID" && line.includes(" STORE ")) {
					assert.match(line, / UID STORE 1 /);
					if (draftMode === "capability_loss")
						s.write("* CAPABILITY IMAP4rev1\r\n");
					s.write(`${tag} OK stored\r\n`);
					return;
				}
				if (
					draftMode !== "off" &&
					verb === "UID" &&
					line.includes(" EXPUNGE ")
				) {
					assert.match(line, / UID EXPUNGE 1$/);
					draftExists = false;
					s.write(`* 1 EXPUNGE\r\n${tag} OK expunged\r\n`);
					return;
				}
				if (draftMode !== "off" && verb === "EXPUNGE") {
					unrelatedDeletedExists = false;
					s.write(`${tag} BAD broad expunge forbidden\r\n`);
					return;
				}
				if (draftMode !== "off" && verb === "UID" && line.includes(" FETCH ")) {
					assert.match(line, / UID FETCH 1 /);
					if (draftExists)
						s.write(
							`* 1 FETCH (UID 1 FLAGS (\\Draft \\Seen) RFC822.SIZE ${raw.length} BODY[]<0> {${raw.length}}\r\n${raw})\r\n`,
						);
					s.write(`${tag} OK fetched\r\n`);
					return;
				}
				if (draftMode !== "off" && ["SELECT", "EXAMINE"].includes(verb)) {
					const read = verb === "EXAMINE" ? "READ-ONLY" : "READ-WRITE";
					s.write(
						`* FLAGS (\\Seen \\Draft \\Deleted)\r\n* ${draftExists ? 2 : 1} EXISTS\r\n* OK [PERMANENTFLAGS (\\Seen \\Draft \\Deleted)] flags\r\n* OK [UIDVALIDITY 42] valid\r\n* OK [UIDNEXT 3] next\r\n${tag} OK [${read}] open\r\n`,
					);
					return;
				}
				if (verb === "UID" && line.includes("BODY.PEEK[HEADER]")) {
					headerCommands.push(line);
					assert.match(line, / UID FETCH 1 .*BODY\.PEEK\[HEADER\]<0\.65537>/);
					const headers = raw.slice(0, raw.indexOf("\r\n\r\n") + 4);
					s.write(
						`* 1 FETCH (UID 1 BODY[HEADER]<0> {${Buffer.byteLength(headers)}}\r\n${headers})\r\n${tag} OK headers\r\n`,
					);
					return;
				}
				if (verb === "RCPT") envelopeRecipients.push(line);
				if (verb === "APPEND") {
					s.write(`${tag} NO fixture does not store Sent copies\r\n`);
					return;
				}
				if (verb === "CAPABILITY")
					s.write(
						`* CAPABILITY IMAP4rev1${draftMode === "off" ? "" : " UIDPLUS"}\r\n`,
					);
				else if (verb === "LIST") {
					if (line.endsWith('""')) s.write('* LIST (\\Noselect) "/" ""\r\n');
					else
						for (const name of [
							"INBOX",
							"Sent",
							"Drafts",
							"Junk",
							"Trash",
							"Shared",
						])
							s.write(
								`* LIST (${name === "Shared" ? "\\Noselect" : ""}) "/" "${name}"\r\n`,
							);
				} else if (verb === "EXAMINE") {
					s.write(
						`* FLAGS (\\Seen)\r\n* ${exists} EXISTS\r\n* OK [UIDVALIDITY ${validity}] valid\r\n* OK [UIDNEXT 2] next\r\n${tag} OK [READ-ONLY] open\r\n`,
					);
					return;
				} else if (verb === "FETCH") {
					if (!partial)
						s.write(
							`* 1 FETCH (UID 1 FLAGS (${seen ? "\\Seen" : ""}) RFC822.SIZE ${raw.length} INTERNALDATE "01-Jan-2025 12:00:00 +0000")\r\n`,
						);
				} else if (
					verb === "UID" &&
					line.includes(" FETCH ") &&
					line.includes("BODY.PEEK[]")
				) {
					downloads++;
					s.write(`* 1 FETCH (UID 1 BODY[]<0> {${raw.length}}\r\n${raw})\r\n`);
				} else if (!["LSUB", "LOGIN", "LOGOUT"].includes(verb)) {
					s.write(`${tag} BAD unexpected\r\n`);
					return;
				}
				s.write(`${tag} OK completed\r\n`);
			});
		}),
	);
	const smtpPort = await listen(
		createServer((s) => {
			s.write("220 localhost ESMTP\r\n");
			function smtp(socket: Socket, secure: boolean) {
				let inData = false;
				lines(socket, (line) => {
					if (inData) {
						if (line === ".") {
							inData = false;
							socket.write("250 accepted\r\n");
						} else submitted += `${line}\r\n`;
						return;
					}
					const verb = line.split(" ")[0];
					commands.push(verb);
					if (verb === "RCPT") envelopeRecipients.push(line);
					if (verb === "EHLO")
						socket.write(
							secure
								? "250-localhost\r\n250 AUTH PLAIN\r\n"
								: "250-localhost\r\n250 STARTTLS\r\n",
						);
					else if (verb === "STARTTLS" && !secure && !refuseTls) {
						socket.removeAllListeners("data");
						socket.write("220 Ready\r\n");
						smtp(
							new TLSSocket(socket, {
								isServer: true,
								secureContext: createSecureContext(tls),
							}),
							true,
						);
					} else if (verb === "AUTH" && secure)
						socket.write("235 authenticated\r\n");
					else if (
						secure &&
						verb === "RCPT" &&
						rejectRecipient &&
						line.includes(rejectRecipient)
					)
						socket.write("550 recipient refused\r\n");
					else if (secure && (verb === "MAIL" || verb === "RCPT"))
						socket.write("250 ok\r\n");
					else if (secure && verb === "DATA") {
						inData = true;
						socket.write("354 send data\r\n");
					} else if (verb === "QUIT") socket.end("221 closing\r\n");
					else socket.write("550 unavailable\r\n");
				});
			}
			smtp(s, false);
		}),
	);
	fixture = { imapPort, smtpPort, ca: tls.cert };
});
after(() => {
	for (const s of sockets) s.destroy();
	for (const server of servers) server.close();
	rmSync(dir, { recursive: true, force: true });
});
test("verified IMAP TLS discovery and SMTP STARTTLS authenticate without sending", async () => {
	const { folders, suggestions } = await verifyMailbox(auth, fixture);
	assert.equal(suggestions.inbox, "INBOX");
	assert.equal(suggestions.sent, "Sent");
	assert.equal(folders.find((f) => f.path === "Shared")?.selectable, false);
	assert.ok(commands.includes("LOGIN") && commands.includes("AUTH"));
	assert.equal(
		commands.some((c) =>
			["MAIL", "RCPT", "DATA", "APPEND", "STORE", "EXPUNGE"].includes(c),
		),
		false,
	);
});
test("rejects untrusted TLS and refused STARTTLS before submitting credentials", async () => {
	commands.length = 0;
	await assert.rejects(
		verifyMailbox(auth, { ...fixture, ca: Buffer.alloc(0) }),
		/Mailbox operation failed/,
	);
	assert.deepEqual(
		commands.filter((command) => command !== "QUIT"),
		[],
	);
	refuseTls = true;
	await assert.rejects(
		verifyMailbox(auth, fixture),
		/Submission verification failed/,
	);
	assert.ok(commands.includes("STARTTLS"));
	assert.ok(!commands.includes("AUTH"));
});

test("read-only TLS import stores text once and atomically reconciles changes", async () => {
	if (!process.env.DATABASE_URL) throw new Error("Isolated database required");
	const url = new URL(process.env.DATABASE_URL);
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID();
	const scope = { organizationId, mailboxId };
	const run = () => syncTestInbox(db, scope, auth, fixture);
	const stored = async () =>
		(
			await pool.query(
				"select subject,body,flags,import_reason from app.mail_messages where mailbox_id=$1",
				[mailboxId],
			)
		).rows;
	try {
		await pool.query(
			"insert into app.organizations(id,name) values($1,'Test import')",
			[organizationId],
		);
		await pool.query(
			"insert into app.mailboxes(id,organization_id,address,display_name) values($1,$2,$3,'Test mailbox')",
			[mailboxId, organizationId, auth.user],
		);
		await assert.rejects(
			syncTestInbox(
				db,
				{ organizationId: randomUUID(), mailboxId },
				auth,
				fixture,
			),
			/Mailbox unavailable/,
		);
		commands.length = 0;
		assert.equal((await run()).inserted, 1);
		assert.equal(downloads, 1);
		assert.ok(commands.includes("EXAMINE"));
		assert.equal(commands.includes("SELECT"), false);
		const first = await stored();
		assert.equal(first[0].import_reason, "initial_history");
		assert.equal(first[0].subject, "Test update");
		assert.match(first[0].body, /fictional message/);
		seen = true;
		assert.equal((await run()).updated, 1);
		assert.deepEqual((await stored())[0].flags, ["\\seen"]);
		assert.equal(downloads, 1);
		partial = true;
		await assert.rejects(run(), /Mailbox operation failed/);
		assert.equal((await stored()).length, 1);
		partial = false;
		validity++;
		const reset = await run();
		assert.deepEqual(reset, {
			revision: 3,
			inserted: 1,
			removed: 1,
			updated: 0,
		});
		assert.equal((await stored())[0].import_reason, "uid_reset");
		assert.equal(downloads, 2);
		await assert.rejects(
			importInbox(db, scope, auth.user, async (previous) => {
				assert.ok(previous);
				await run();
				return {
					inventory: { ...previous, complete: true },
					content: new Map(),
				};
			}),
			/Stale inbox revision/,
		);
		await assert.rejects(
			importInbox(db, scope, auth.user, async (previous) => {
				assert.ok(previous);
				return {
					inventory: { ...previous, uidValidity: 777, complete: true },
					content: new Map(),
				};
			}),
			/Incomplete message batch/,
		);
		assert.equal((await stored()).length, 1);
		exists = 0;
		assert.equal((await run()).removed, 1);
		assert.equal((await stored()).length, 0);
	} finally {
		await pool.query("delete from app.organizations where id=$1", [
			organizationId,
		]);
		await pool.end();
	}
});

test("SMTP submits fixed From and MIME attachment; Sent-copy failure is distinct", async () => {
	refuseTls = false;
	submitted = "";
	const state = await deliverMessage(
		auth,
		"recipient@example.test",
		"Attachment test",
		"Fixture body",
		randomUUID(),
		[
			{
				name: "sample.txt",
				type: "text/plain",
				size: 5,
				data: Buffer.from("hello").toString("base64"),
			},
		],
		fixture,
		{
			inReplyTo: "Case@Example.test",
			references: ["Earlier@Example.test", "Case@Example.test"],
		},
	);
	assert.equal(state, "sent_copy_failed");
	assert.match(submitted, /From: fixture@example.test/);
	assert.match(submitted, /To: recipient@example.test/);
	assert.match(submitted, /filename=sample.txt/);
	assert.match(submitted, /aGVsbG8=/);
	assert.match(submitted, /In-Reply-To: <Case@Example.test>/);
	assert.match(
		submitted.replace(/\r\n[ \t]+/g, " "),
		/References: <Earlier@Example.test> <Case@Example.test>/,
	);
});

test("SMTP envelope includes Bcc once without disclosing it in MIME", async () => {
	refuseTls = false;
	submitted = "";
	envelopeRecipients.length = 0;
	await deliverMessage(
		auth,
		"First@EXAMPLE.test, second@example.test",
		"Private copies",
		"Fixture",
		randomUUID(),
		[],
		fixture,
		null,
		{
			cc: "copy@example.test, second@example.test",
			bcc: "hidden@example.test, copy@example.test",
		},
	);
	assert.deepEqual(envelopeRecipients, [
		"RCPT TO:<First@example.test>",
		"RCPT TO:<second@example.test>",
		"RCPT TO:<copy@example.test>",
		"RCPT TO:<hidden@example.test>",
	]);
	assert.match(submitted, /To: First@example.test, second@example.test/);
	assert.match(submitted, /Cc: copy@example.test/);
	assert.doesNotMatch(submitted, /Bcc:|hidden@example.test/i);
	const before = envelopeRecipients.length;
	await assert.rejects(
		deliverMessage(
			auth,
			"good@example.test\r\nBcc: injected@example.test",
			"No submission",
			"Fixture",
			randomUUID(),
			[],
			fixture,
		),
		/Invalid recipients/,
	);
	assert.equal(envelopeRecipients.length, before);
});

test("mixed SMTP acceptance reports exact partial result without retrying accepted recipients", async () => {
	refuseTls = false;
	submitted = "";
	envelopeRecipients.length = 0;
	rejectRecipient = "rejected@xn--bcher-kva.example";
	try {
		const result = await deliverMessage(
			auth,
			"accepted@example.test",
			"Partial fixture",
			"Synthetic",
			randomUUID(),
			[],
			fixture,
			null,
			{ bcc: "rejected@bücher.example" },
		);
		assert.deepEqual(result, {
			state: "partially_sent",
			accepted: ["accepted@example.test"],
			rejected: [rejectRecipient],
			sentCopySaved: false,
		});
		assert.equal(envelopeRecipients.length, 2);
		assert.doesNotMatch(submitted, /Bcc:|rejected@/i);
	} finally {
		rejectRecipient = "";
	}
});

test("draft retirement emits only exact UID EXPUNGE and stops when UIDPLUS disappears during STORE", async () => {
	try {
		for (const mode of ["normal", "capability_loss"] as const) {
			draftMode = mode;
			draftExists = true;
			unrelatedDeletedExists = true;
			draftCommands.length = 0;
			const copy = {
				path: "Drafts",
				uid: 1,
				uidValidity: 42,
				size: Buffer.byteLength(raw),
				contentHash: createHash("sha256").update(raw).digest("hex"),
			};
			const result = await withMailbox(
				auth,
				(client) =>
					retireDraftCopy(draftRetireClient(client), copy, async () => true),
				fixture,
			);
			assert.equal(result.state, mode === "normal" ? "retired" : "unknown");
			assert.equal(unrelatedDeletedExists, true);
			assert.equal(draftExists, mode !== "normal");
			assert.equal(
				draftCommands.filter((line) => line.startsWith("UID STORE ")).length,
				1,
			);
			assert.deepEqual(
				draftCommands.filter((line) => line.includes("EXPUNGE")),
				mode === "normal" ? ["UID EXPUNGE 1"] : [],
			);
		}
	} finally {
		draftMode = "off";
	}
});

test("pinned IMAP adapter emits bounded read-only HEADER PEEK and decodes its response", async () => {
	const before = headerCommands.length;
	const result = await withMailbox(
		auth,
		async (client) => {
			await client.mailboxOpen("INBOX", { readOnly: true });
			return readThreadHeaders(client, 1);
		},
		fixture,
	);
	assert.equal(headerCommands.length, before + 1);
	assert.equal(result.complete, true);
	assert.equal(result.messageId, "one@example.test");
});
