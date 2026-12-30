# Observed context evidence and category decisions (W25)

These disconnected services do not classify an entire conversation, establish
inbound direction, enable AI or call a provider. A customer category is necessary
but insufficient for learning/drafting; privacy, current source rules, grants,
review/acceptance proofs, historical-backfill and cost gates remain separate.

`readContextEvidence` uses an authorized logical message ID and its existing
cached copies. Mailbox/source locks preserve one stable observation. It requires
matching raw-content hash/size, current folder UID namespace, complete cached
body/attachment/header evidence and agreement across every bounded copy. Retained
logical tombstones alone, incomplete or inconsistent copies and unresolved
provider moves fail closed. The move hold is conservatively mailbox-wide for
submitting/unknown/reconcile states; it is not proof that a particular copy moved.

Preflight bounds apply before bodies/attachment representations are materialized:
at most ten copies, 400,000 body bytes and 32 KiB metadata per copy, 36 MiB serialized
attachment representation per copy, and 50 MiB aggregate cached representation.
Actual decoded attachment validation allows at most twenty files/25 MiB and
requires the stored attachment count to match. Logical raw-message size is at most
50 MiB. Oversized content stays available to normal authorized mail workflows but
cannot qualify through this evidence reader.

Evidence format 1 fingerprints the logical raw hash/size and actual reviewable
cached subject, sender, body, headers and attachment byte identities. It excludes
provider location, UID, flags, personal read state, import reason and cached
receipt date. Identical move/copy replacement preserves evidence; parser/cache
changes affecting the reviewable representation invalidate it. No independent
per-cache parser-package provenance is claimed. A format change must receive a
new version. A matching source reimport may restore availability of an unexpired
same-evidence decision, but does not create a learning event or authorize backfill.

`changeContextCategory` requires current owner authority plus explicit mailbox
read access. Review binds expected server-derived evidence digest, expected
category-decision version, one supported category, expiry (at most ninety days),
actor and reason. Concurrent decisions fence on version. Classification is an
explicit owner decision, not a model confidence estimate. No missing/uncertain
record defaults to customer. Legal/vendor/billing/sensitive and other excluded
categories remain excluded by the eligibility contract.

Content evidence and decision version are distinct. A new decision does not
change what was observed; changed evidence cannot reuse a prior decision. Current
access precedes receipt replay. Exact receipts retain history and never restore
an old category. Revocation requires no currently available source, so missing or
inconsistent content cannot prevent an owner from withdrawing a decision.

History normally permits 100 decisions per logical context and 1,000 per mailbox.
At either capacity limit, each existing context may receive one terminal revoked
revision. It cannot be re-enabled through this service. Since ordinary history
can create at most 1,000 contexts, this reserves at most 1,000 extra shutdown rows
without unbounded growth. Exact retries do not consume capacity. Source/session
cleanup preserves decisions; mailbox deletion cascades. Retention decisions and
any capacity expansion remain separate reviewed work.

`loadContextCategory` selects only the latest decision, verifies current exact
source evidence and expiry, and returns `categoryComplete` for that context only.
It never falls back to an older customer decision after legal classification,
revocation, expiry or source change. It is not a complete learning snapshot or
reusable permission token; future persistence must retain transaction locks and
current version/evidence checks until commit.

The pure learning contract now names `contextDecisionVersion` separately from
`contextEvidenceDigest`. Both source and category must match. It checks all
provided records for that scoped context before version selection, rejecting a
newer legal/revoked decision or conflicting latest records that would otherwise
be hidden by an old customer version. Trusted repository assembly must emit only
the current decision and must prove the other independent eligibility inputs.

Synthetic tests cover exact copies and replacement, flags/UID changes, parser/cache
and attachment changes, truncation/incomplete headers, inconsistent copies,
source disappearance/reimport, obsolete UID namespace, move uncertainty, copy/byte
bounds, owner-only decisions, simultaneous/exact/conflicting requests, digest
changes before review commits, expiry without fallback, unavailable-source
revocation, both capacity limits, terminal shutdown and permission revocation
during an actual mailbox lock wait. The initial locking query required an explicit
unqualified table alias for PostgreSQL; that syntax was corrected before passing
the focused test. Independent final review found no remaining blocker.
