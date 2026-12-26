import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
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
import { verifyMailbox } from "./transport";

const dir = mkdtempSync(join(tmpdir(), "mail-fixture-"));
const auth = { user: "fixture@example.test", pass: randomUUID() };
const commands: string[] = [];
const servers: Server[] = [];
const sockets = new Set<Socket>();
let fixture: { imapPort: number; smtpPort: number; ca: Buffer };
let refuseTls = false;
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
				if (verb === "CAPABILITY") s.write("* CAPABILITY IMAP4rev1\r\n");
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
				lines(socket, (line) => {
					const verb = line.split(" ")[0];
					commands.push(verb);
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
					else if (verb === "QUIT") socket.end("221 closing\r\n");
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
