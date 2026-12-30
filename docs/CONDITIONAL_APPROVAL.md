# Recorded conditional price approval

W25 disconnected owner review only. This ledger does not enable AI, drafts,
automatic replies or runtime activation. The subsequent
[reviewed selection adapter](REVIEWED_SELECTION.md) evaluates all condition kinds
for owner inspection; the legacy adapter remains default-only.

The existing approval service now shares one implementation for default and
conditional operations. Conditional approval requires the reviewed proposal,
current selected-source consent, explicitly delegated source/decision authority,
and exact current owner-attested calendar revision in the same mailbox
transaction. The owner must confirm interpretation, scope, validity, source
authority and calendar. Owner status alone grants neither mailbox access nor
factual authority. Calendar attestation remains manual, not externally verified.

Heads retain the full condition (kind, trading date, named occurrence or explicit
null). Their history digest includes exact condition identity while source consent
and delegation remain scoped by decision scope. Different dates, occurrences,
condition kinds, audiences or price qualifiers cannot supersede one another.
Default operations reject conditional heads before receipt replay or revocation;
conditional operations reject default heads. Default request serialization stays
unchanged. Conditional receipts carry a separate mode and confirmation marker.

An event requires an event-exception statement; an override requires an explicit
temporary-override statement. Named conditions require the exact unique covered
occurrence. Null overrides require explicit no-event coverage. Timezone and
cutoff must match the proposal, authority and calendar. Declared validity must
cover the full trading window; partial intervals are rejected, never widened.
Future approvals must outlive the window's start. Approval expiry is bounded by
all current source, proposal, consent, authority and calendar proofs. A final
clock check after writes rolls the whole decision back if expiry or the window
end was crossed while waiting.

Readers inspect retained price values only after current proof checks. Replacing
a calendar revision invalidates old approvals even when its contents are identical.
Revocation, deletion or expiry of source/calendar proofs withholds the value;
metadata ancestry remains. Missing history nodes block successor approval.
Permanent node revocation survives deletion of its receipt and remains available
after evidence loss. Existing per-history/per-mailbox capacity limits and reserved
revocation capacity are shared with default approvals. Owner inspection is marked
review-only and nonselectable, including inspection of future dates; it does not
establish runtime eligibility or a reusable authorization token.

Migration 0065 adds default-compatible head conditions and nullable calendar
revision references; conditional values require a reference and conditional
confirmation, defaults require neither. Calendar references are logical bindings,
not cascading foreign keys, so retention cannot silently delete history.
Independent review identified SQL CHECK's nullable-kind loophole after 0065 had
been applied locally. Additive 0066 requires a non-null kind; direct database tests
reject missing/null kinds. Applied migration 0065 was preserved unchanged.

Synthetic integration coverage includes exact/concurrent retries, cross-mode
read/replay/revoke rejection, mismatched and retained-proof loss, separate future
night histories using the same occurrence label, insufficient future expiry,
partial-window rejection, named/null overrides, same-content calendar replacement,
permanent revocation, and actual PostgreSQL storage/permission waits crossing
expiry. SQL-text-only instrumentation verifies unavailable prices are not queried.
Existing pure tests cover overnight/DST windows and ambiguous cutoffs; integration
waits exercise real proof expiry, not a simulated DST transition. Source evidence
comes only from fake accepted-send fixtures; no provider or model calls occur.

The subsequent reviewed selection adapter now evaluates complete condition
histories and rechecks applicability/eligibility after waits, with independent
review and hypothetical ordinary/event/tonight-only override regressions.
No real venue policy or price is established by these fixtures.
