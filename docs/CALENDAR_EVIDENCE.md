# Owner-attested calendar evidence

W25 disconnected foundation. No calendar fetcher, model, live ingestion, staff
reader, draft generation or price-selection route is enabled by this increment.
Owners with explicit mailbox read access are the authorized manual calendar
attesters. This is a deliberate recorded owner decision, not independent source
verification and not delegation of price-approval authority.

## Coverage contract

An attestation requires explicit venue-authority and complete-coverage
confirmations. It records organization/mailbox/venue, timezone, trading-day
cutoff, source description/reference, source observation time, review time and
freshness expiry separately. Freshness is at most 24 hours after observation;
future observations and already expired attestations are rejected.

Each covered trading date explicitly declares either `no_events` with an empty
occurrence list, or `events` with the complete occurrence list for that date.
Omitted dates remain unknown. Duplicate dates/IDs, undeclared occurrences,
contradictory empty/event declarations and mismatched occurrence lists are
rejected. Bounds are 366 covered dates, 100 occurrences and 200 KiB normalized
configuration. Venue IDs match the existing 128-character policy scope;
occurrence IDs have a separate 64-character limit.

Occurrences use exact UTC start/end instants, an explicit trading date and an
inert evidence reference. Their interval must fit the declared timezone and
cutoff window. Overnight trading is supported. Missing or repeated DST cutoff
wall times fail closed; the implementation does not choose an offset implicitly.
Overlapping occurrences are rejected. Multiple non-overlapping occurrences can
be faithfully recorded, but remain review-required in the policy selector until
a separate disambiguation contract exists.

Reference fields are bounded inert text. HTTPS URL references reject user info,
query strings and fragments. References are not fetched, trusted instructions or
proof that the linked source was checked. Future UI must render them as untrusted
text. Observation and review are manual assertions with an attributable owner.

## Current authority, retention and shutdown

Stable heads carry monotonic versions. Readers use exactly the current revision
and require both the reader and original attester to remain owners with explicit
mailbox read access. Missing current revision, disable, expiry or permission loss
withholds the calendar. Older event/no-event records never supply fallback.

Replacements have new revision IDs even when occurrence labels are reused.
Future occurrence approvals must bind the exact calendar revision, occurrence
identity and trading date. A new calendar cannot silently reinterpret an existing
price's timezone or trading-day cutoff.

Receipts return identifiers and version only. Replay does not renew freshness.
Expected versions fence competing attestations. A final database-time check after
storage waits rolls back an expired revision and its head update. Existing
owners may disable after the original attester departs or evidence expires.

There are 100 ordinary versions per venue and 1,000 retained revisions or heads
per mailbox, with a reserved terminal disable for every existing venue at
capacity. Terminal shutdown cannot be re-enabled. Retain heads until mailbox
retention; deleting the current revision must leave the head/version barrier.
Retention follows the mailbox-lock protocol. Mailbox deletion removes the ledger.

## Migration and validation

Migration 0063 introduced the ledger. Independent review found that its original
64-character venue bound conflicted with established 128-character policy scopes;
additive migration 0064 corrects it because 0063 had already been applied locally.
No production migration has been run.

Eight new grouped pure tests cover explicit no-event coverage, contradictory
lists, overnight intervals, overlap, DST boundaries, ambiguous multi-event dates,
bounded references/freshness, confirmations and venue-ID compatibility. The
seventeen existing policy/history groups also pass after extracting the shared
trading-calendar helper; boundary memoization is local to one calculation.

Synthetic database integration covers actual attester/reader/receipt revocation
waits, post-validation storage expiry rollback, competing replacements, missing
current revisions, expired evidence, disable after attester departure, no-event
replacement, both capacity limits and stored 128-character venue identities.
Independent final review is clear. Full regression results are in the tracker.

The next selector increment is restricted to explicitly covered no-event dates.
Any occurrence or missing coverage must require review until event/override
approval storage and exact calendar bindings are implemented.
