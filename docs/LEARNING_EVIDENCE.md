# Disconnected learning evidence contract

Implemented pure W25/K01 prerequisite under D022. No runtime capture, historical
backfill, mail ingestion, model call, source promotion or send is enabled by this
work. The existing outbox records an actor and final content, but lacks a separate
immutable human-review proof and provider-acceptance timestamp. Historical rows
must not be automatically declared eligible merely because they have a user ID
or a sent-like state.

The domain boundary returns evidence-only, candidate-eligible or
excluded with bounded reasons and evidence references. Trusted repository records
must supply category, authority/source rule, review and provider-acceptance
proofs; message text and caller assertions cannot supply those decisions. A pure
function over supplied records is not itself authentication or durable storage.

Learning permission is separate from mailbox reading. Only a current explicit
scoped customer-enquiry source rule can permit candidates. Contact/domain denies
win over allows. Legal, licensing, vendors, billing, employee/business operations,
spam, bounces, mailing lists, sensitive and uncertain categories default to
exclusion. Manual mail remains available independently of this learning decision.

Inbound mail is evidence only, never authoritative policy. Outbound eligibility
requires the exact human-reviewed final version and recorded provider acceptance.
Review binds sender, all recipient groups, subject/body, reply context and attachment
identities. Later edits invalidate it. Missing, revoked or mismatched proof holds
capture. AI-assisted text requires actual human approval; autonomous output,
unsent/rejected drafts, cancelled/queued or ambiguous delivery are ineligible.
Sent-copy failure can coexist with proven SMTP acceptance; acceptance never proves
recipient delivery. Partial acceptance retains exact evidence and requires review
rather than treating the entire requested audience as accepted.

Sensitive or customer-specific material cannot become shared policy merely by
passing this boundary. Candidate eligibility never grants promotion, a model call
or permission to send. Later source/authority revocation must block downstream use.
The evaluator recognizes exact duplicate event IDs and canonical source/revision/
direction identities; conflicting reuse is excluded. Durable capture still needs
transactional unique constraints, immutable event/source identity, conflict review,
retention and access controls. Snapshot evaluation alone cannot prevent races.

Independent design review required explicit trusted provenance, exact payload
review, actual/partial acceptance handling, separate learning permission,
privacy exclusion, durable event identity and bounded outcomes. Tests cover post-review edits, cross-scope/missing proofs, revoked rules, deny/allow
collisions, ambiguous/partial delivery, sent-copy failure, missing historical
proof, duplicate/conflicting events and prompt-injection text that cannot change
the configured decision. Nine grouped scenarios pass; this is not runtime
learning acceptance.

## Snapshot and matching safeguards

Every evaluation requires an explicit trusted completeness assertion. Each input
collection is bounded to 100 records; a short array alone does not prove coverage.
A future repository reader must include every relevant active rule/category and
existing canonical event or fail closed. Current reading and separate learning
grants precede candidate eligibility. Category decisions bind the exact source
context/revision, require one active customer decision and confidence at least
0.95. The outbound reply source must match that classified context. This is a
gate over supplied classification evidence, not a natural-language classifier.

Every recipient needs a current explicit permit for the actual human reviewer.
Deny rules take precedence; malformed targets or stale active rules hold capture
rather than silently disappearing. Domains normalize through the existing address
parser; subdomains match only when configured. Contact allows retain local-part
case; contact denies compare case-insensitively as a conservative exclusion.
Returned rule IDs include only the permits that support the actual reviewer.

The review fingerprint covers exact sender/recipient strings and groups, subject,
body, reply source/headers and ordered attachment name/type/size/SHA-256 identity.
Attachment hashes must be derived from bytes by the server; supplied hash metadata
is not proof of file contents. The acceptance record must match the same source
revision and fingerprint, occur after review and before its expiry, and contain
only distinct requested recipients. Partial or unknown outcomes never create
candidate eligibility. Review may have expired by evaluation time if acceptance
was within its valid interval; current rule/category/grant checks still apply.

Independent implementation review found malformed deny targets could be ignored,
incomplete snapshots were unstated and returned permit provenance was too broad.
All three were corrected and regression-tested, along with canonical-source
deduplication. Final focused review found no remaining blocker.

Trusted snapshot construction, provider/review proof persistence, transactional
rechecks, durable uniqueness, retention and downstream source revocation handling
remain unimplemented. Existing historical outbox records are not upgraded by this
contract. No live mail, worker/API route, model extraction, promotion or send is
connected; manual email continues independently.

Review provenance now has an explicit `manual_reviewed` value for the known
manual-review action without asserting who authored the text. It still requires
all exact payload/review/acceptance, category, privacy and current authorization
checks. Future repository assembly must not map an unknown author to `human`.
See [persisted authorization prerequisites](LEARNING_AUTHORIZATION.md); their
`rulesComplete` flag is not a complete full-evidence snapshot.

Exact context binding now separates `contextDecisionVersion` from
`contextEvidenceDigest`. Source and current category records must agree on both.
Newer legal/revoked decisions and conflicting latest records cannot be hidden by
selecting an older customer version. See [context evidence and decisions](CONTEXT_CATEGORY_DECISIONS.md).
A category completeness assertion alone never establishes the other snapshot
requirements or permission to learn, call a model, or send.

The disconnected reviewed-capture service now assembles these outbound snapshots
under the same transaction that persists an explicit selected-fragment candidate.
See [capture contract](REVIEWED_CANDIDATE_CAPTURE.md). Exact outbound duplicates
check current source/category/grant/rule/review/acceptance eligibility before their
duplicate outcome; a canonical event never grants permission to capture again.
Inbound observations remain evidence-only and unconnected to runtime learning.
