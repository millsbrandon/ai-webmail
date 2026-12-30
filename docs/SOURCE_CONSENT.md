# Scoped source consent

W25 disconnected foundation. There is no web route, worker ingestion or live
policy activation in this increment. `changeSourceConsent` and
`loadSourceConsent` are internal domain services using synthetic tests.

## Meaning and boundaries

Owner-only sharing of a selected reply fragment does not authorize derived use.
An original sender must explicitly grant `permitDerivedStructuredPolicy: true`
for separately approved structured facts in the exact decision scope: venue,
audience, subject, unit, currency and minor-unit convention, tax treatment,
minimum quantity and condition kind. Absence denies use. Unknown extra scope
conditions are rejected instead of silently discarded.

Consent binds the exact intent, sender, privacy assessment ID/version and fragment
digest. A new assessment cannot inherit consent, even with identical text.
Consent is not factual authority, interpretation verification, quote sharing to
staff, model-processing permission or permission to send. Specific event/date
conditions still require separate proposal and factual approval checks; an event
consent cannot authorize a default-price fact. An owner cannot grant consent for
another sender. Approval and model-cost gates remain separate.

## Grant, withdrawal and current reading

Grants require current sender read/send/learning/reviewer permissions, recipient
rules, owner-shared potential-policy assessment, exact manually reviewed payload,
prepared submission and complete acknowledgement. The sender-only source reader
verifies the original outbox and attachment fingerprint. An owner reader never
uses that sender-only path. Owner access still needs explicit mailbox read access.

The expiry must fit within all current source, assessment, review, category,
learning-policy and rule limits. A final database-clock check after storage waits
rolls back the head and revision when permission expires during the write.
Concurrent writes serialize at the mailbox and use expected versions. Receipts
return only revision metadata; replay never renews permission or revives a grant.

Withdrawal needs the original sender's retained identity and current mailbox read
access. It remains possible after learning/send permission loss, outbox deletion,
assessment deletion and manual-proof retention. It does not require the source
fragment to remain visible. After read access is lost, access restoration is a
separate owner action; there is no unauthorized withdrawal endpoint.

Owner review loads only the revision named by the current stable head and rechecks
current sharing and source permissions. It returns consent metadata and the
minimum current expiry, never the quote, outbox body or recipient list. Future
approval/selection callers must retain the relevant transaction locks and recheck
all other prerequisites. A stored consent ID is provenance, not a lasting token.

## Retention and bounds

Migration 0061 adds stable `source_consent_heads` and immutable
`source_consent_revisions`. Heads retain sender identity, scope digest and a
monotonic current version independently of source evidence. Source assessment
references intentionally do not cascade-delete consent history. Keep heads until
the mailbox retention boundary; deleting/recreating heads would discard revocation
protection. Mailbox deletion cascades the entire consent history.

Deleting a current revision leaves its head/version in place and fails closed;
it does not reveal an older grant. There are at most 100 ordinary versions per
intent/scope and 1,000 ordinary retained revisions or heads per mailbox. Each
existing scope retains a reserved terminal withdrawal at capacity. Terminal
withdrawal cannot be re-enabled. Defensive capacity fixtures seed ledger rows;
they do not claim every fixture history can be produced through the service.

## Validation

Synthetic integration tests cover explicit default denial, sender identity,
concurrent exact retries, competing updates, audience/venue/price qualifiers,
private output, exact source and acknowledgement, assessment replacement with
identical text, deleted latest revisions, historical receipt replay, source/proof
retention, both capacity limits and terminal withdrawal. Actual PostgreSQL lock
waits exercise sender permission loss before grants/receipts and storage waiting
past expiry, checking both head and revision rollback. Independent final review
found no remaining blocker. Full regression evidence is recorded in the tracker.
