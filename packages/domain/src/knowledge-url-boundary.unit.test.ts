import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
	canonicalKnowledgeUrl,
	fetchApprovedPlainText,
	type KnowledgeUrlResponse,
	type KnowledgeUrlTransport,
	maxKnowledgeUrlBytes,
	publicKnowledgeAddress,
	type ResolvedAddress,
} from "./knowledge-url-boundary";
import { pinnedKnowledgeOptions } from "./knowledge-url-node";

const url = "https://faq.example.com/venue.txt";
const approved = () => ({
	url,
	expiresAt: new Date(Date.now() + 60000).toISOString(),
});
const public4: ResolvedAddress = { address: "8.8.8.8", family: 4 };
const public6: ResolvedAddress = { address: "2606:4700::1111", family: 6 };

test("only exact canonical HTTPS DNS source URLs are accepted", () => {
	assert.deepEqual(canonicalKnowledgeUrl(url), {
		url,
		hostname: "faq.example.com",
		path: "/venue.txt",
	});
	for (const v of [
		"http://faq.example.com/venue.txt",
		"https://faq.example.com:443/venue.txt",
		"https://faq.example.com:8443/venue.txt",
		"https://FAQ.example.com/venue.txt",
		"https://faq.example.com./venue.txt",
		"https://faq.example.com",
		"https://faq.example.com/../venue.txt",
		"https://faq.example.com/%00",
		"https://faq.example.com/%0a",
		"https://faq.example.com/venue.txt?",
		"https://faq.example.com/venue.txt#",
		"https://user:password@faq.example.com/venue.txt",
		"https://faq.example.com\\@evil.test/",
		"https://127.0.0.1/",
		"https://2130706433/",
		"https://0x7f000001/",
		"https://[::1]/",
		"https://foo.local/",
		"https://foo.internal/",
		"https://localhost/",
		"https://foo.onion/",
		"https://foo.example/",
		"https://a..example.com/",
		"https://faq.example.com/\n",
		`https://faq.example.com/${"a".repeat(2048)}`,
		null,
	]) {
		assert.equal(canonicalKnowledgeUrl(v), null, String(v));
	}
});
test("conservative IPv4 and IPv6 public policy rejects special, mapped, translated and mixed families", () => {
	assert(publicKnowledgeAddress(public4));
	assert(publicKnowledgeAddress(public6));
	for (const address of [
		"0.0.0.0",
		"10.1.1.1",
		"100.64.0.1",
		"127.0.0.2",
		"169.254.169.254",
		"172.31.255.255",
		"192.0.0.9",
		"192.0.2.10",
		"192.31.196.1",
		"192.52.193.1",
		"192.88.99.2",
		"192.168.1.1",
		"192.175.48.1",
		"198.18.1.1",
		"198.51.100.1",
		"203.0.113.1",
		"224.0.0.1",
		"240.0.0.1",
		"255.255.255.255",
		"127.1",
		"8.8.8.8%eth0",
	])
		assert(!publicKnowledgeAddress({ address, family: 4 }), address);
	for (const address of [
		"::",
		"::1",
		"::ffff:8.8.8.8",
		"64:ff9b::0808:0808",
		"64:ff9b:1::1",
		"100::1",
		"2001::1",
		"2001:db8::1",
		"2002:0808:0808::1",
		"2620:4f:8000::1",
		"3fff::1",
		"5f00::1",
		"fc00::1",
		"fe80::1",
		"ff00::1",
		"2606:4700::1111%eth0",
	])
		assert(!publicKnowledgeAddress({ address, family: 6 }), address);
	assert(!publicKnowledgeAddress({ address: "8.8.8.8", family: 6 }));
	assert(!publicKnowledgeAddress({ address: "2606:4700::1111", family: 4 }));
});
function fake(
	options: {
		addresses?: ResolvedAddress[];
		headers?: KnowledgeUrlResponse["headers"];
		status?: number;
		chunks?: Uint8Array[];
		resolveNever?: boolean;
		bodyNever?: boolean;
	} = {},
) {
	const calls: {
		resolve: string[];
		requests: unknown[];
		closed: number;
		signal?: AbortSignal;
	} = { resolve: [], requests: [], closed: 0 };
	const transport: KnowledgeUrlTransport = {
		resolve: async (host, signal) => {
			calls.resolve.push(host);
			calls.signal = signal;
			if (options.resolveNever) return new Promise(() => {});
			return options.addresses ?? [public4, public6];
		},
		request: async (target, signal) => {
			calls.requests.push(target);
			calls.signal = signal;
			return {
				status: options.status ?? 200,
				headers: options.headers ?? {
					"content-type": "text/plain; charset=UTF-8",
				},
				body: {
					async *[Symbol.asyncIterator]() {
						if (options.bodyNever) await new Promise(() => {});
						for (const chunk of options.chunks ?? [
							Buffer.from("Synthetic FAQ"),
						])
							yield chunk;
					},
				},
				close: () => {
					calls.closed++;
				},
			};
		},
	};
	return { transport, calls };
}
test("approved URL fetch requests only one validated address and retains exact bounded text for review", async () => {
	const { transport, calls } = fake();
	const result = await fetchApprovedPlainText(approved(), url, transport);
	assert(result.status === "pending_review");
	assert.equal(result.body, "Synthetic FAQ");
	assert.equal(
		result.bodyDigest,
		createHash("sha256").update("Synthetic FAQ").digest("hex"),
	);
	assert.equal(result.approvedFact, false);
	assert.deepEqual(calls.resolve, ["faq.example.com"]);
	assert.deepEqual(calls.requests, [
		{ ...public4, hostname: "faq.example.com", path: "/venue.txt" },
	]);
	assert.equal(calls.closed, 1);
	const opts = pinnedKnowledgeOptions({
		...public4,
		hostname: "faq.example.com",
		path: "/venue.txt",
	});
	assert.equal(opts.hostname, "8.8.8.8");
	assert.equal(opts.servername, "faq.example.com");
	assert.equal(opts.headers.Host, "faq.example.com");
	assert.equal(opts.rejectUnauthorized, true);
	assert.equal(opts.method, "GET");
	assert.deepEqual(Object.keys(opts.headers).sort(), [
		"Accept",
		"Accept-Encoding",
		"Connection",
		"Host",
	]);
	assert.throws(() =>
		pinnedKnowledgeOptions({
			address: "127.0.0.1",
			family: 4,
			hostname: "faq.example.com",
			path: "/venue.txt",
		}),
	);
});
test("unapproved URL, expired approval, bad or mixed answer prevents network request", async () => {
	for (const target of [
		"https://faq.example.com/other.txt",
		"https://other.example.com/venue.txt",
		null,
	]) {
		const { transport, calls } = fake();
		assert.equal(
			(await fetchApprovedPlainText(approved(), target, transport)).status,
			"not_approved",
		);
		assert.equal(calls.resolve.length, 0);
	}
	const expired = fake();
	assert.equal(
		(
			await fetchApprovedPlainText(
				{ url, expiresAt: new Date(Date.now() - 1).toISOString() },
				url,
				expired.transport,
			)
		).status,
		"not_approved",
	);
	for (const addresses of [
		[],
		[public4, { address: "127.0.0.1", family: 4 } as const],
		[public4, { address: "::1", family: 6 } as const],
		Array.from({ length: 17 }, () => public4),
	]) {
		const { transport, calls } = fake({ addresses });
		assert.equal(
			(await fetchApprovedPlainText(approved(), url, transport)).status,
			"address_rejected",
		);
		assert.equal(calls.requests.length, 0);
	}
});
test("redirects, unsafe MIME, duplicate headers, encodings, malformed text and stream bounds are rejected", async () => {
	const cases: Parameters<typeof fake>[0][] = [
		{ status: 302 },
		{ status: 206 },
		{ status: 401 },
		{ headers: { "content-type": "text/html" } },
		{ headers: { "content-type": ["text/plain", "text/html"] } },
		{ headers: { "content-type": "text/plain; charset=latin1" } },
		{ headers: { "content-type": "text/plain", "content-encoding": "gzip" } },
		{
			headers: { "content-type": "text/plain", "content-range": "bytes 0-1/2" },
		},
		{
			headers: {
				"content-type": "text/plain",
				"content-length": String(maxKnowledgeUrlBytes + 1),
			},
		},
		{ headers: { "content-type": "text/plain", "content-length": "100" } },
		{ chunks: [Buffer.from([0xff])] },
		{ chunks: [Buffer.from("a\0b")] },
		{ chunks: [Buffer.alloc(maxKnowledgeUrlBytes, 97), Buffer.from("b")] },
	];
	for (const c of cases) {
		const { transport, calls } = fake(c);
		assert.equal(
			(await fetchApprovedPlainText(approved(), url, transport)).status,
			"response_rejected",
			JSON.stringify(c?.headers),
		);
		assert.equal(calls.requests.length, 1);
		assert.equal(calls.closed, 1);
	}
	const max = fake({
		chunks: [Buffer.alloc(maxKnowledgeUrlBytes, 97)],
		headers: {
			"content-type": "text/plain",
			"content-length": String(maxKnowledgeUrlBytes),
		},
	});
	const result = await fetchApprovedPlainText(approved(), url, max.transport);
	assert(result.status === "pending_review");
	assert.equal(result.byteCount, maxKnowledgeUrlBytes);
});
test("absolute deadline aborts slow DNS or body and closes response", async () => {
	for (const options of [{ resolveNever: true }, { bodyNever: true }]) {
		const { transport, calls } = fake(options);
		assert.equal(
			(await fetchApprovedPlainText(approved(), url, transport, 20)).status,
			"unavailable",
		);
		assert(calls.signal?.aborted);
		assert.equal(calls.closed, options.bodyNever ? 1 : 0);
	}
});

test("late transport response after timeout is closed, never delivered", async () => {
	let closed = 0;
	const transport: KnowledgeUrlTransport = {
		resolve: async () => [public4],
		request: async () => {
			await new Promise((r) => setTimeout(r, 50));
			return {
				status: 200,
				headers: { "content-type": "text/plain" },
				body: {
					async *[Symbol.asyncIterator]() {
						yield Buffer.from("Late");
					},
				},
				close: () => {
					closed++;
				},
			};
		},
	};
	assert.equal(
		(await fetchApprovedPlainText(approved(), url, transport, 10)).status,
		"unavailable",
	);
	await new Promise((r) => setTimeout(r, 70));
	assert.equal(closed, 1);
});
