import { createHash } from "node:crypto";
import { BlockList, isIP } from "node:net";

export const maxKnowledgeUrlBytes = 16384;
const maxUrlLength = 2048;
export type ResolvedAddress = { address: string; family: 4 | 6 };
export type PinnedKnowledgeRequest = ResolvedAddress & {
	hostname: string;
	path: string;
};
export type KnowledgeUrlResponse = {
	status: number;
	headers: Record<string, string | string[] | undefined>;
	body: AsyncIterable<Uint8Array>;
	close: () => void;
};
export type KnowledgeUrlTransport = {
	resolve: (
		hostname: string,
		signal: AbortSignal,
	) => Promise<ResolvedAddress[]>;
	request: (
		request: PinnedKnowledgeRequest,
		signal: AbortSignal,
	) => Promise<KnowledgeUrlResponse>;
};

/** Exact canonical URL for a trusted source configuration. No alternate parser spellings. */
export function canonicalKnowledgeUrl(input: unknown) {
	if (
		typeof input !== "string" ||
		input.length > maxUrlLength ||
		!/^[\x21-\x7e]+$/.test(input) ||
		input.includes("\\") ||
		/%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(input)
	)
		return null;
	try {
		const url = new URL(input);
		const hostname = url.hostname;
		if (
			url.href !== input ||
			url.protocol !== "https:" ||
			url.port ||
			url.username ||
			url.password ||
			url.search ||
			url.hash ||
			input.includes("?") ||
			input.includes("#") ||
			isIP(hostname.replace(/^\[|\]$/g, "")) ||
			hostname.length > 253 ||
			hostname.endsWith(".") ||
			!hostname.includes(".") ||
			!hostname
				.split(".")
				.every((label) =>
					/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
				) ||
			/\.(?:localhost|local|internal|test|invalid|example|onion|home|lan|arpa)$/.test(
				hostname,
			)
		)
			return null;
		return { url: url.href, hostname, path: url.pathname };
	} catch {
		return null;
	}
}
// Conservative deny: all IANA special-purpose IPv4 allocations, multicast and reserved.
const v4 = new BlockList();
for (const [network, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.31.196.0", 24],
	["192.52.193.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["192.175.48.0", 24],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 4],
	["240.0.0.0", 4],
] as const)
	v4.addSubnet(network, prefix, "ipv4");
const v6Global = new BlockList();
v6Global.addSubnet("2000::", 3, "ipv6");
const v6Special = new BlockList();
for (const [network, prefix] of [
	["2001::", 23],
	["2001:db8::", 32],
	["2002::", 16],
	["2620:4f:8000::", 48],
	["3fff::", 20],
] as const)
	v6Special.addSubnet(network, prefix, "ipv6");
export function publicKnowledgeAddress(
	value: unknown,
): value is ResolvedAddress {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const v = value as Record<string, unknown>;
	if (
		typeof v.address !== "string" ||
		v.address.includes("%") ||
		(v.family !== 4 && v.family !== 6) ||
		isIP(v.address) !== v.family
	)
		return false;
	return v.family === 4
		? !v4.check(v.address, "ipv4")
		: v6Global.check(v.address, "ipv6") && !v6Special.check(v.address, "ipv6");
}
function waitFor<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise((resolve, reject) => {
		const abort = () => reject(new Error("knowledge URL deadline"));
		if (signal.aborted) {
			abort();
			promise.catch(() => {});
			return;
		}
		signal.addEventListener("abort", abort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", abort);
				resolve(value);
			},
			(error) => {
				signal.removeEventListener("abort", abort);
				reject(error);
			},
		);
	});
}
function expiry(value: unknown) {
	if (
		typeof value !== "string" ||
		!Number.isFinite(Date.parse(value)) ||
		new Date(value).toISOString() !== value
	)
		return null;
	return Date.parse(value);
}
/** Transport-only boundary. Approved URL is supplied by trusted configuration, not by an external caller. */
export async function fetchApprovedPlainText(
	approved: { url: string; expiresAt: string },
	requestedUrl: unknown,
	transport: KnowledgeUrlTransport,
	timeoutMs = 8000,
) {
	const url = canonicalKnowledgeUrl(approved.url),
		end = expiry(approved.expiresAt);
	if (
		!url ||
		requestedUrl !== url.url ||
		end === null ||
		end <= Date.now() ||
		!Number.isSafeInteger(timeoutMs) ||
		timeoutMs < 1 ||
		timeoutMs > 8000
	)
		return { status: "not_approved" as const };
	const deadline = Math.min(Date.now() + timeoutMs, end);
	const controller = new AbortController();
	const timer = setTimeout(
		() => controller.abort(),
		Math.max(0, deadline - Date.now()),
	);
	let response: KnowledgeUrlResponse | undefined;
	try {
		const addresses = await waitFor(
			transport.resolve(url.hostname, controller.signal),
			controller.signal,
		);
		if (
			!Array.isArray(addresses) ||
			addresses.length < 1 ||
			addresses.length > 16 ||
			!addresses.every(publicKnowledgeAddress)
		)
			return { status: "address_rejected" as const };
		if (Date.now() >= deadline) return { status: "unavailable" as const };
		const target = {
			address: addresses[0].address,
			family: addresses[0].family,
			hostname: url.hostname,
			path: url.path,
		};
		response = await waitFor<KnowledgeUrlResponse>(
			transport.request(target, controller.signal).then((result) => {
				if (controller.signal.aborted) {
					result.close();
					throw new Error("knowledge URL deadline");
				}
				return result;
			}),
			controller.signal,
		);
		if (response.status !== 200)
			return { status: "response_rejected" as const };
		const type = response.headers["content-type"],
			encoding = response.headers["content-encoding"],
			length = response.headers["content-length"];
		if (
			typeof type !== "string" ||
			!/^text\/plain(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(type) ||
			(encoding !== undefined &&
				(typeof encoding !== "string" ||
					encoding.toLowerCase() !== "identity")) ||
			response.headers["content-range"] !== undefined ||
			(length !== undefined &&
				(typeof length !== "string" ||
					!/^\d{1,8}$/.test(length) ||
					Number(length) > maxKnowledgeUrlBytes))
		)
			return { status: "response_rejected" as const };
		let received = 0;
		const chunks: Buffer[] = [];
		const iterator = response.body[Symbol.asyncIterator]();
		while (true) {
			if (Date.now() >= deadline) return { status: "unavailable" as const };
			const chunk = await waitFor(iterator.next(), controller.signal);
			if (chunk.done) break;
			if (
				!(chunk.value instanceof Uint8Array) ||
				chunk.value.byteLength === 0 ||
				received + chunk.value.byteLength > maxKnowledgeUrlBytes
			)
				return { status: "response_rejected" as const };
			received += chunk.value.byteLength;
			chunks.push(Buffer.from(chunk.value));
		}
		if (length !== undefined && received !== Number(length))
			return { status: "response_rejected" as const };
		const bytes = Buffer.concat(chunks);
		let body: string;
		try {
			body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
				bytes,
			);
		} catch {
			return { status: "response_rejected" as const };
		}
		if (
			!body.trim() ||
			Array.from(body).some(
				(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
			)
		)
			return { status: "response_rejected" as const };
		if (controller.signal.aborted || Date.now() >= deadline)
			return { status: "unavailable" as const };
		return {
			status: "pending_review" as const,
			url: url.url,
			body,
			bodyDigest: createHash("sha256").update(bytes).digest("hex"),
			byteCount: received,
			fetchedAt: new Date(),
			approvedFact: false as const,
		};
	} catch {
		return { status: "unavailable" as const };
	} finally {
		clearTimeout(timer);
		controller.abort();
		response?.close();
	}
}
