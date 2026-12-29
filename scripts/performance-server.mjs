// Local-only TLS wrapper for measuring the production build without relaxing
// production Origin/CSRF requirements. Certificate and key are ephemeral.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const directory = mkdtempSync(join(tmpdir(), "webmail-performance-"));
const key = join(directory, "localhost.key");
const cert = join(directory, "localhost.crt");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", key, "-out", cert], { stdio: "ignore" });
const root = fileURLToPath(new URL("..", import.meta.url));
const child = spawn(process.execPath, ["scripts/next.mjs", "start", "apps/web", "--hostname", "127.0.0.1", "--port", "3100"], { cwd: root, env: { ...process.env, APP_ORIGIN: "https://localhost:3443" }, stdio: "inherit" });
const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
	const upstream = request({ hostname: "127.0.0.1", port: 3100, path: req.url, method: req.method, headers: req.headers }, (response) => {
		res.writeHead(response.statusCode ?? 502, response.headers);
		response.pipe(res);
	});
	upstream.on("error", () => { res.writeHead(503); res.end(); });
	req.pipe(upstream);
});
server.listen(3443, "localhost");
let stopping = false;
function stop() {
	if (stopping) return;
	stopping = true;
	child.kill("SIGTERM");
	server.close();
	rmSync(directory, { recursive: true, force: true });
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
child.on("exit", () => { stop(); process.exitCode = 0; });
