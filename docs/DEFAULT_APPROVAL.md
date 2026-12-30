# Explicit default-policy approval

W25 disconnected implementation. This is recorded human approval of a narrow
class of proposed facts, not runtime policy selection or permission to draft or
send. There is no route, worker, model call or staff-facing fact reader.

## Admission

The original sender's scoped consent and the owner's explicit scoped decision
authority remain separate prerequisites. Approval requires the exact current
proposal revision, candidate, source assessment, consent revision and authority
revision. The owner must also have explicit mailbox read access. Four explicit
confirmations cover interpretation, scope, validity and source authority.

Only `general_policy`, sender-attributed, default-condition, exact monetary price
proposals with confidence at least 0.95 are accepted. Currency and its minor-unit
convention, unit, tax treatment and minimum quantity must be known. Unknowns,
ranges, quotations, estimates, one-off offers, event prices, temporary overrides
and unresolved dates are rejected. Confidence is an asserted review input, not a
claim of automatic correctness or evidence of human authorship.

Validity uses explicit UTC instants. Timezone and trading-day cutoff must match
the exact current delegation and are retained with the approval. Consent and
source permissions cannot be widened by approval. The approved lifetime fits
within current proposal, consent, authority and declared-validity limits and
must extend beyond the effective start. The database clock is checked after
storage waits; expiry rolls back the complete write.

## History, revocation and retention

Migration 0062 separates four concerns:

- Stable heads retain the complete scope, operation version, declared-node count
  and latest declaration ID.
- Nodes retain immutable identity, declaration time, validity and supersession.
  Their sole mutable field is a permanent revocation tombstone.
- Private value records retain amounts and exact proposal/consent/authority
  bindings separately from metadata history.
- Append-only decisions record approval/revocation receipts. There is at most
  one approval and one revocation per fact.

A new declaration supersedes only the same complete scope. Effective dates cannot
move backward. Future-effective successors preserve independently authorized
predecessor review until applicability changes; actual selection remains in the
separate pure selector and future calendar-backed adapter. Revocation may target
any retained node, including a predecessor still effective before a future
successor. Revocation cannot be undone; renewed approval is a new declaration.

Current owner/read access permits revocation after source or delegation loss.
Each scope permits at most 100 approved nodes, and a mailbox at most 1,000 nodes
or heads. These approval caps do not consume the one reserved revocation for
each retained node. Defensive capacity fixtures seed history directly.

Retain heads and node metadata/tombstones until mailbox deletion. Partial value
or receipt cleanup must not remove revocation barriers. A missing node or broken
ancestry makes history incomplete and blocks new approval; a missing value or
approval record prevents value inspection. Deleting a revocation record does
not clear the node's permanent tombstone. Mailbox deletion removes the whole
ledger. Retention must follow the same mailbox-lock protocol as domain services;
arbitrary out-of-band database edits are not a supported recovery path.

## Readers and future integration

`readDefaultApprovalHistory` is owner/read scoped and loads metadata only. It
never reads retained private prices. Complete history requires the retained node
count and every predecessor to agree with the stable head.

`readDefaultApproval` permits owner inspection only after current exact proposal,
source consent and original approver authority checks. Replacement or loss of
any binding withholds the old value. Output explicitly says `reviewOnly: true`
and `selectable: false`; it is not a current price recommendation. Superseded
historical review access is separate from applicability. Revoked or expired
records do not return a value. Historical receipt replay returns identifiers and
version only, even after later changes; it never renews eligibility.

Authoritative calendar configuration, explicit event/no-event date coverage and
the transactional selection adapter remain unfinished. Missing calendar evidence
must never be interpreted as “no event.” Future selection must load complete
metadata, plan applicability, load only eligible values and recheck all proofs
within one consistent transaction. No runtime default-price fallback is enabled.

## Evidence

Pure tests cover exact price qualifiers, rejection of unresolved/non-general
interpretations and required confirmations. Synthetic accepted-send integration
covers exact and competing requests, changed proposal/consent/authority/source,
owner revocation during actual mailbox waits, storage expiry rollback, future
successors, backward dates, predecessor revocation, metadata-only receipts,
missing latest/intermediate nodes, missing values/decisions, both capacity limits
and revocation after source-permission loss. Independent final review is clear;
full regression and migration evidence is recorded in the work tracker.
