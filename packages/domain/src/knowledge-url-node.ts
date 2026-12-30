import { Resolver } from "node:dns/promises";
import type { ClientRequest, IncomingMessage } from "node:http";
import { Agent, type RequestOptions, request } from "node:https";
import { checkServerIdentity } from "node:tls";
import type {
	KnowledgeUrlTransport,
	PinnedKnowledgeRequest,
	ResolvedAddress,
} from "./knowledge-url-boundary";
import {
	canonicalKnowledgeUrl,
	publicKnowledgeAddress,
} from "./knowledge-url-boundary";

/** Direct IP connection, original host identity for HTTP and TLS. No lookup or proxy fallback. */
export function pinnedKnowledgeOptions(target: PinnedKnowledgeRequest) {
	const canonical = canonicalKnowledgeUrl(
		`https://${target.hostname}${target.path}`,
	);
	if (
		!canonical ||
		canonical.path !== target.path ||
		canonical.hostname !== target.hostname ||
		!publicKnowledgeAddress(target)
	)
		throw new Error("invalid pinned knowledge request");
	return {
		hostname: target.address,
		family: target.family,
		port: 443,
		path: target.path,
		method: "GET",
		servername: target.hostname,
		rejectUnauthorized: true,
		checkServerIdentity: (
			_: string,
			cert: Parameters<typeof checkServerIdentity>[1],
		) => checkServerIdentity(target.hostname, cert),
		maxHeaderSize: 16384,
		headers: {
			Host: target.hostname,
			Accept: "text/plain",
			"Accept-Encoding": "identity",
			Connection: "close",
		},
	} as const;
}
async function resolve(
	hostname: string,
	signal: AbortSignal,
): Promise<ResolvedAddress[]> {
	const resolver = new Resolver();
	const cancel = () => resolver.cancel();
	if (signal.aborted) throw new Error("cancelled");
	signal.addEventListener("abort", cancel, { once: true });
	try {
		const [a, aaaa] = await Promise.allSettled([
			resolver.resolve4(hostname),
			resolver.resolve6(hostname),
		]);
		const results: ResolvedAddress[] = [];
		for (const [family, result] of [
			[4, a],
			[6, aaaa],
		] as const) {
			if (result.status === "rejected") {
				if (result.reason?.code !== "ENODATA")
					throw new Error("unchecked address family");
			} else
				for (const address of result.value) results.push({ address, family });
		}
		return results;
	} finally {
		signal.removeEventListener("abort", cancel);
	}
}
type RequestFactory = (
	options: RequestOptions,
	onResponse: (response: IncomingMessage) => void,
) => ClientRequest;
/** Internal factory: production uses Node's direct request; synthetic tests inject a loopback wire connector. */
export function createNodeKnowledgeUrlTransport(
	requestFactory: RequestFactory = request,
): KnowledgeUrlTransport {
	return {
		resolve,
		request: async (target, signal) => {
			const options = pinnedKnowledgeOptions(target);
			const agent = new Agent({
				keepAlive: false,
				maxCachedSessions: 0,
				maxSockets: 1,
				proxyEnv: {},
			});
			return new Promise((resolve, reject) => {
				const req = requestFactory({ ...options, agent, signal }, (res) => {
					res.on("error", () => {});
					const headers = Object.fromEntries(
						Object.entries(res.headersDistinct).map(([k, v]) => [
							k,
							v?.length === 1 ? v[0] : v,
						]),
					);
					resolve({
						status: res.statusCode ?? 0,
						headers: headers,
						body: res,
						close: () => {
							res.destroy();
							req.destroy();
							agent.destroy();
						},
					});
				});
				req.once("error", (error) => {
					agent.destroy();
					reject(error);
				});
				req.end();
			});
		},
	};
}
export const nodeKnowledgeUrlTransport = createNodeKnowledgeUrlTransport();
