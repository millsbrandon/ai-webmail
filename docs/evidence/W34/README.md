# Warm navigation and freshness evidence

Synthetic data only. Local production build, Chromium 153.0.8010.12,
Node 24.24.0 on macOS arm64. Five samples per profile; these are lab timings,
not field Core Web Vitals, physical-device measurements or server capacity claims.
Raw samples: [local-performance.json](local-performance.json).

| Profile | Inbox cold median / max | Reader cold median / max | Reader warm median / max |
| --- | --- | --- | --- |
| Local unthrottled | 57 / 150 ms | 48 / 114 ms | 36 / 39 ms |
| 4× CPU, 150ms latency, 1.6Mbps down | 1,986 / 1,990 ms | 228 / 247 ms | 38 / 54 ms |

The measured page/resource sequence transfers approximately 159 kB, with 15–16
completed resource requests. The warm reader paints component-owned cached data
while its authorized request revalidates; it does not omit the authorization
check or persist mail to browser storage. Resource samples include script, CSS
and API timings and encoded/transfer sizes, without URLs or message identifiers.
Foreground database-change-to-reader update measured 27 ms locally. This does
not measure the upstream provider delay.

Five independent authenticated viewers completed 100 list/detail requests while
ten synthetic inventory reconciliations ran: 100 succeeded, median 7 ms, p95
12 ms, max 26 ms; total test segment 1,108 ms. This is a six-message mailbox and
fake provider inventory, not a large-mailbox, remote-IMAP or send-load test.

## Functional and privacy checks

`mail-freshness.spec.ts` exercises warm display before a held response, aborted
late response isolation, external body/flag/count updates, offline retention and
reconnect revalidation, delayed mark racing newer content, missing-message
eviction, same-mailbox session replacement and different viewer-only mailbox
replacement, and revocation clearing private content. Existing HTTP tests retain
cross-user/tenant/object denial coverage. No localStorage/sessionStorage mail.

A separate read-only reviewer found and drove fixes for normal deletion being
mistaken for global access loss, a delayed mark restoring stale content, cached
CSRF surviving session changes, and new-session grants being compared with the
old session's grants. Focused review found no remaining blockers in those fixes.
The reviewer did not execute tests.

## Reproduction and limits

With the isolated test database and Playwright dependencies configured:

```sh
npm run build
WEBMAIL_PERFORMANCE=1 npm run test:e2e -- mail-performance.spec.ts
```

The performance harness binds only localhost, creates a temporary self-signed
TLS certificate, and removes it on shutdown. Certificate trust bypass is confined
to that test browser; production Origin/CSRF checks remain enabled. The first
HTTP-only measurement attempt was correctly rejected by the production HTTPS
origin requirement; the harness was corrected rather than weakening the app.
The initial load fixture lacked its complete-inventory marker and was rejected;
the fixture was fixed before the reported successful run.

Client reconciliation runs every 15 seconds while visible and on focus,
visibility return, reconnect and pageshow. Catalog/session validation precedes
child refreshes. The worker retains its bounded polling fallback (nominal
60-second account scheduling plus work duration); no provider IDLE capability is
assumed. End-to-end freshness therefore also depends on provider latency, retries
and bounded historical backlog. Personal read overrides retain their existing
semantics; this change does not add provider flag mutation or threads/replies.

Remaining: real-device/browser zoom coverage, larger mailbox/resource limits,
remote provider freshness under load, full restore acceptance and remaining
product workflows. W34 and the project are not declared fully complete.
