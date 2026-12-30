# Checked default selection on no-event dates

W25 disconnected, owner-only domain adapter. No route, staff reader, model,
draft generator or sending path calls it. Positive results are limited to
explicitly covered no-event dates. Any occurrence remains review-required until
conditional approval storage and calendar bindings are implemented.

## Transaction and access

`selectNoEventDefaultPolicy` requires the complete default decision scope and
current owner status plus explicit mailbox read access. One outer transaction
retains the mailbox, user, membership and source/proof locks acquired by nested
domain readers. There is no persistent private-mail cache or transferable
permission token.

The adapter loads complete immutable fact ancestry without prices, reads the
current owner-attested calendar, and plans applicable nodes. Coverage must
explicitly say `no_events` for the current trading date and agree with occurrence
evidence. Missing dates, any occurrence, unsupported scope, incomplete history,
stale calendar and timezone/cutoff disagreement cannot yield a price.

Only applicable nodes are considered for current eligibility. Their original
approver authority, proposal, candidate, source consent, revocation and expiry
bindings are checked. The approval reader now locks and fetches proof metadata
without retained amount/confidence columns, checks all current permissions, then
reads the retained price. Unavailable or withdrawn historical amounts need not
be loaded. Current authorized proposal text remains subject to its existing
owner-only fragment-sharing rules.

## Time and result semantics

After all awaited proof checks, the adapter obtains database time again and
repeats applicability and explicit no-event coverage checks. A newly effective
successor that was not loaded requires review; its predecessor is not returned.
Expired proof/calendar and a transition into an event or unknown date similarly
prevent selection.

A selected result identifies its fact/source/evidence/approval IDs, calendar
revision, manual-attestation status and checked time. Its temporal expiry is the
minimum of current proof expiry, calendar freshness, declared validity, future
fact activation and the next trading cutoff. This is a checked snapshot, **not
permission to reuse the price until expiry**: revocation can invalidate it
immediately. Future consumers must recheck authorization, source bindings and
applicability before using the value.

Review/error responses contain no retained price. The adapter never treats an
unavailable applicable successor as permission to fall back to an older value.
Default prices cannot be chosen on an event date by claiming that unsupported
event storage is complete.

## Evidence

Synthetic integration covers missing/no-event/event coverage, unknown dates,
calendar replacement, timezone mismatch, attester permission loss, source
withdrawal and superseded values removed from storage. A Drizzle query logger
records SQL text only and confirms that withdrawn/expired retained prices are
not fetched and a normal selection reads only the applicable retained price.
No private query parameters are recorded.

Actual PostgreSQL source-permission waits cross proof expiry, calendar expiry
and future-successor activation. They require review without a returned price;
a subsequent request can select the newly effective authorized successor.
Snapshot expiry is also bounded by that future activation.

Deterministic before/after trading-cutoff fixtures exercise the same gate used
before and after waits, with the next date containing an event or lacking
coverage. These are simulated time-boundary fixtures, not a claim of a real
wall-clock cutoff integration run. Real database-wait tests cover the separate
expiry/activation cases. Independent final review is clear.

No schema change is included. Event and tonight-only override approvals remain
unfinished and must retain separate delegation and exact condition-history
identities before broader selection is enabled.
