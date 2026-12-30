import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request, createServer as tlsServer } from "node:https";
import { type AddressInfo, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TLSSocket } from "node:tls";
import {
	fetchApprovedPlainText,
	maxKnowledgeUrlBytes,
} from "./knowledge-url-boundary";
import { createNodeKnowledgeUrlTransport } from "./knowledge-url-node";

const targetHost = "faq.example.com";
const targetIp = "8.8.8.8"; // Metadata only: the test connector always substitutes loopback.
function listen(server: ReturnType<typeof createServer>) {
	return new Promise<number>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () =>
			resolve((server.address() as AddressInfo).port),
		);
	});
}
async function close(
	server: ReturnType<typeof createServer>,
	sockets: Set<Socket>,
) {
	for (const socket of sockets) socket.destroy();
	await new Promise<void>((resolve) => server.close(() => resolve()));
}
function track(server: ReturnType<typeof createServer>) {
	const sockets = new Set<Socket>();
	server.on("connection", (socket) => {
		sockets.add(socket);
		socket.once("close", () => sockets.delete(socket));
	});
	return sockets;
}
async function awaitClosed(sockets: Set<Socket>) {
	const until = Date.now() + 1500;
	while (sockets.size && Date.now() < until)
		await new Promise((r) => setTimeout(r, 10));
	assert.equal(sockets.size, 0, "all local test sockets closed");
}
test("pinned HTTPS adapter preserves TLS and HTTP identity, rejects unsafe wire responses and closes sockets", async () => {
	const dir = await mkdtemp(join(tmpdir(), "webmail-url-wire-"));
	const keyPath = join(dir, "local.key"),
		certPath = join(dir, "local.crt"),
		config = join(dir, "local.cnf");
	let server: ReturnType<typeof tlsServer> | undefined,
		stalled: ReturnType<typeof createServer> | undefined;
	const envKeys = [
		"HTTPS_PROXY",
		"HTTP_PROXY",
		"ALL_PROXY",
		"NO_PROXY",
		"NODE_USE_ENV_PROXY",
	] as const;
	const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
	let sockets = new Set<Socket>(),
		rawSockets = new Set<Socket>();
	try {
		await writeFile(
			config,
			"[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=faq.example.com\n[ext]\nsubjectAltName=DNS:faq.example.com\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,digitalSignature,keyEncipherment,keyCertSign\nextendedKeyUsage=serverAuth\n",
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
				config,
				"-keyout",
				keyPath,
				"-out",
				certPath,
			],
			{ stdio: "ignore" },
		);
		const key = await readFile(keyPath),
			cert = await readFile(certPath);
		const seen: {
			host: string | undefined;
			sni: string | false;
			authorization: string | undefined;
			cookie: string | undefined;
			path: string | undefined;
		}[] = [];
		server = tlsServer({ key, cert }, (req, res) => {
			seen.push({
				host: req.headers.host,
				sni: (req.socket as TLSSocket).servername ?? false,
				authorization: req.headers.authorization,
				cookie: req.headers.cookie,
				path: req.url,
			});
			if (req.url === "/redirect") {
				res.writeHead(302, { Location: "https://other.example.com/" });
				res.end();
				return;
			}
			if (req.url === "/duplicate") {
				res.setHeader("Content-Type", ["text/plain", "text/html"]);
				res.end("Synthetic");
				return;
			}
			if (req.url === "/large") {
				res.writeHead(200, { "Content-Type": "text/plain" });
				res.end(Buffer.alloc(maxKnowledgeUrlBytes + 1, 97));
				return;
			}
			if (req.url === "/truncated") {
				res.writeHead(200, {
					"Content-Type": "text/plain",
					"Content-Length": "100",
				});
				res.flushHeaders();
				res.write("short", () => {
					setTimeout(() => res.socket?.destroy(), 10);
				});
				return;
			}
			if (req.url === "/stall") {
				res.writeHead(200, { "Content-Type": "text/plain" });
				res.write("Partial fixture");
				return;
			}
			res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
			res.end("Synthetic wire FAQ");
		});
		sockets = track(server);
		const port = await listen(server);
		stalled = createServer((socket) => {
			socket.resume();
		});
		rawSockets = track(stalled);
		const stallPort = await listen(stalled);
		// A dead local proxy endpoint must never be used by the one-use direct agent.
		for (const key of ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"] as const)
			process.env[key] = "http://127.0.0.1:1";
		process.env.NO_PROXY = "";
		process.env.NODE_USE_ENV_PROXY = "1";
		let attempts = 0;
		const run = (
			path: string,
			hostname = targetHost,
			timeout = 1000,
			wirePort = port,
		) => {
			const url = `https://${hostname}${path}`;
			const transport = createNodeKnowledgeUrlTransport((options, callback) => {
				attempts++;
				assert.equal(options.hostname, targetIp);
				assert.equal(options.servername, hostname);
				assert.equal(options.port, 443);
				assert.equal(options.rejectUnauthorized, true);
				assert(options.agent && typeof options.agent === "object");
				assert.deepEqual(
					(options.agent as { options?: { proxyEnv?: unknown } }).options
						?.proxyEnv,
					{},
				);
				// Test connector only: replace the validated network destination with the
				// ephemeral local TLS server. All HTTP/TLS/deadline options stay identical.
				return request(
					{
						...options,
						hostname: "127.0.0.1",
						family: 4,
						port: wirePort,
						ca: cert,
					},
					callback,
				);
			});
			return fetchApprovedPlainText(
				{ url, expiresAt: new Date(Date.now() + 60000).toISOString() },
				url,
				{
					...transport,
					resolve: async () => [{ address: targetIp, family: 4 }],
				},
				timeout,
			);
		};
		const good = await run("/ok");
		assert(good.status === "pending_review");
		assert.equal(good.body, "Synthetic wire FAQ");
		assert.deepEqual(seen[0], {
			host: targetHost,
			sni: targetHost,
			authorization: undefined,
			cookie: undefined,
			path: "/ok",
		});
		await awaitClosed(sockets);
		const mismatch = await run("/ok", "other.example.com");
		assert.equal(mismatch.status, "unavailable");
		assert.equal(
			seen.length,
			1,
			"certificate mismatch did not reach the HTTP handler",
		);
		await awaitClosed(sockets);
		for (const path of ["/redirect", "/duplicate", "/large"]) {
			const prior = attempts;
			assert.equal((await run(path)).status, "response_rejected", path);
			assert.equal(attempts, prior + 1, "never retries or follows redirect");
			await awaitClosed(sockets);
		}
		assert.equal((await run("/truncated")).status, "unavailable");
		await awaitClosed(sockets);
		assert.equal((await run("/stall", targetHost, 100)).status, "unavailable");
		await awaitClosed(sockets);
		assert.equal(
			(await run("/ok", targetHost, 100, stallPort)).status,
			"unavailable",
		);
		await awaitClosed(rawSockets);
	} finally {
		for (const key of envKeys) {
			if (saved[key] === undefined) delete process.env[key];
			else process.env[key] = saved[key];
		}
		if (server) await close(server, sockets);
		if (stalled) await close(stalled, rawSockets);
		await rm(dir, { recursive: true, force: true });
	}
});
