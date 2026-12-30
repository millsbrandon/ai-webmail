# Conditional policy interpretation contract

W25 disconnected interpretation contract. Its companion
[recorded conditional approval](CONDITIONAL_APPROVAL.md) now stores reviewed
conditions; the subsequent [reviewed selection adapter](REVIEWED_SELECTION.md)
evaluates complete condition histories for disconnected owner inspection. The
legacy default adapter remains restricted to explicit no-event dates without
applicable conditional history. These helpers do not confer source, approval or send permission.

`approvalHistoryDigest` separates delegation scope from exact fact-history scope.
Existing default hashes remain unchanged. Event and override histories include
the complete decision scope, exact trading date and occurrence ID; a null
occurrence is distinct from every named occurrence. Different nights, audiences,
price qualifiers or condition kinds cannot share supersession ancestry.

`conditionalApprovalProposal` accepts exact, scoped monetary proposals only.
An event requires `event_exception`; an override requires `temporary_override`.
Neither can become a default policy. Sender attribution, known tax and quantity,
currency convention, absolute validity and timezone/cutoff remain mandatory.
Unknown, incomplete and extra condition fields are rejected.

`prepareConditionalApproval` requires current explicit calendar coverage. Named
events and overrides need the exact unique occurrence on that trading date.
Null-occurrence overrides need an explicit no-event declaration. Ambiguous
multiple-occurrence dates are rejected. Venue, timezone and cutoff must match.

The existing selector interprets conditional prices over an entire trading day.
Declared validity must therefore cover the full actual trading window; partial
intervals require clarification and are never widened automatically. DST windows
may be 23 or 25 hours. Missing/repeated cutoff wall times fail closed. Ended dates,
stale/future observations and future windows that outlive current calendar
freshness before becoming effective are rejected.

Declared coverage is separate from current eligibility. Approval or other proof
may expire during that window, at which point selection must require review and
must not fall back to an old price. The helper preserves the exact reviewed
validity interval and returns window boundaries for later transactional checks.

Eight grouped tests cover history identity and compatibility, statement kinds,
full-window and partial intervals, exact coverage, null/named overrides, DST,
ended/stale/future/unusable windows and strict condition shapes. The existing
three default-approval groups pass after extracting shared exact-price validation.
Independent review found no remaining blocker in this pure contract.

The recorded approval implementation persists exact condition identity and
calendar-revision bindings, rechecks current proofs and expiry after waits, and
retains revocation/ancestry barriers. Conditional readers
must validate stored condition/digest consistency; default readers must continue
to reject conditional heads. No runtime event fallback is enabled meanwhile.

## Persisted integration sequence

Extend the existing ledger instead of duplicating its authorization rules. Preserve
all default API behavior and historical receipt hashes. Add exact condition
metadata to heads, with the default condition for existing rows, and a nullable
calendar-revision binding to private values. Conditional records require the
binding; defaults retain their existing no-event selection path.

Conditional commands use the exact history digest, while consent and delegation
continue to use the decision scope. Enforce default/conditional distinctions in
shared readers, writes, revocation and receipt handling—not only wrapper names.
No head may supersede a different date, occurrence or price scope.

A conditional approval must verify the current calendar revision and prepared
window together with its source, proposal, consent and authority inside the
mailbox transaction. Its expiry must exceed both the current time and a future
window's start, and fit all current proof limits. Calendar replacement or proof
loss invalidates value eligibility without deleting metadata ancestry or reviving
an older price. Preserve proof-first retained-value reads and permanent revocation
barriers. Add a new migration; do not rewrite the already applied ledger history.

After persisted approval and regression review, extend the selection adapter to
complete conditional histories. Until that point, occurrence dates must keep
returning review. Tests must distinguish ordinary default changes, event-only
exceptions and expressly approved date/occurrence overrides using synthetic
source evidence, never a hardcoded real venue policy.

## Default-boundary prerequisite

Before conditional rows can share the ledger, all default paths must reject
non-default or malformed stored identities. The default service now validates
the original scope shape and matching digest before receipt replay, revocation
or successor creation; its readers use the same gate. Previously the write-side
check occurred only during successor approval, after replay/revocation paths.
Adversarial synthetic integration fixtures alter condition kinds, subject and
extra date/occurrence fields and verify rejection without changing the node,
head version or decisions. Pure default interpretation also rejects hidden
condition qualifiers rather than stripping them. Fixed serialization tests
preserve the existing approve/revoke receipt input format.

The later recorded-approval implementation adds the dedicated condition field
and calendar binding, with equivalent checks in the shared paths. Event-aware owner inspection is now implemented by the reviewed selection
adapter; live drafting and sending remain separately gated.
