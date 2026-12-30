# Approved external knowledge URL boundary

W25 disconnected transport contract. Approved URL configuration is supplied
by a trusted future mailbox-scoped repository rather than an external caller.
The only permitted fetch is an exact canonical HTTPS URL with a DNS hostname,
default port, no user information, query or fragment and a current explicit
expiry. Alternate encodings, IP literals, local-name suffixes, trailing dots,
backslashes and controls are refused. The current initial format is plain UTF-8
text (up to 16 KiB), an inert pending review result. HTML, PDF and other formats
require a separate reviewed extraction contract. No URL is currently configured
or fetched on the live deployment.

The safety boundary resolves both A and AAAA records once, limits the combined
answer set to 16 and rejects the entire set if either family fails unexpectedly
or any address is not in the conservative public address policy. The policy
rejects every IANA IPv4 special-purpose subnet, multicast and reserved space;
IPv6 requires the global unicast range and excludes its registered special-use
subnets. IPv4-mapped or translated IPv6 and scope identifiers are rejected.
The list uses the reviewed IPv4 registry snapshot updated 8 December 2026 and
IPv6 special-purpose snapshot updated 9 October 2025. It is deliberately stricter
than globally reachable flags for special allocations and needs maintenance if
the registries change.

The Node adapter connects directly to the selected validated IP on port 443,
with the original DNS hostname as the TLS SNI, certificate identity and HTTP
Host. It has a fresh one-use agent, normal certificate verification, no
redirect follow, no cookies, credential headers, proxy inheritance (explicit empty agent proxy configuration), request
body or automatic retries. Both DNS families must be checked; only explicit
no-address results for a family are tolerated. One absolute deadline covers
DNS and streamed HTTP response. Header size, status, content type, charset,
identity encoding, full response and raw byte counts are bounded. Invalid
UTF-8 and unexpected control bytes are rejected. The original raw bytes are
hashed and only valid bounded text is returned for manual review.

Research references (reviewed 30 December 2026):

- [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
  for strict allowlists, both address families and redirect prevention.
- [IANA IPv4 special-purpose registry](https://www.iana.org/assignments/iana-ipv4-special-registry)
  and [IPv6 special-purpose registry](https://www.iana.org/assignments/iana-ipv6-special-registry)
  for versioned address ranges; [IPv6 global unicast assignments](https://www.iana.org/assignments/ipv6-unicast-address-assignments)
  for the global allocation boundary.
- [Node BlockList documentation](https://nodejs.org/api/net.html#class-netblocklist)
  and [Node HTTPS documentation](https://nodejs.org/api/https.html), using
  primitives available on the project's pinned Node 24 runtime (no newer-only APIs).

Synthetic fake-resolver and transport tests verify canonical URLs, special
address policy, mixed-address rejection, exact pin and TLS settings, redirects,
unsupported response type and encoding, over-limit and invalid byte streams,
and cancellation. Before activation the actual adapter requires a synthetic
local TLS wire qualification, scoped approved URL configuration and current
permission/version checks before retention, plus operator egress rules.
Successful fetch does not create a factual approval, authorize retrieval for
drafting, invoke a model or send mail. No real DNS or provider fetch was used
for these tests.

## Synthetic TLS wire qualification

The internal Node adapter creates a fresh, explicit non-proxy agent for every
request. A test-only request factory asserts the production IP, port, hostname,
TLS verification and agent settings before substituting an ephemeral loopback
TLS server and temporary test CA. The actual HTTP/TLS request and response
paths are exercised with the same identity, cancellation and header options.
Temporary certificates and keys are generated in a private temporary directory
and removed after the test; no network credentials are committed.

The wire test verifies original SNI and Host, certificate hostname mismatch
before the HTTP handler, absence of cookie/authorization headers, no inherited
proxy use, duplicate header rejection, redirect refusal without retry,
over-limit response, interrupted response after headers and partial body,
stalled TLS and stalled body, and peer-observed socket closure. A paused raw
test server originally did not consume the TLS bytes/FIN; its fixture now
resumes reading so closure can be observed. The truncated-body fixture flushes
headers before deliberately closing the peer. Public routing and actual DNS
resolution are not tested by this loopback qualification. No external
connections are made.

Next, an independently scoped owner-approved URL head and immutable revisions
will bind each fetch reservation and completion to the exact current approval,
with explicit replacement, expiry and revocation. Pending fetched text must
remain separate from review/adoption in the existing knowledge service.
