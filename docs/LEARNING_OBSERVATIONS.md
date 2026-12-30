# Disconnected evidence-only observation ledger

W25 adds durable private metadata observations without connecting runtime mail
capture or learning. No worker, API, model, source promotion or send invokes this
service. Every stored observation is constrained to `evidence_only` in PostgreSQL.
It cannot become a candidate merely by changing an outcome field.

## Source and authority boundaries

The service reads existing scoped database rows; callers provide only operation
ID, source type and source ID. It rechecks an active explicit mailbox read grant
after taking the mailbox lock, before exact receipt replay or new observation.
Outbox snapshots additionally require the original sender's ownership. Owner
status alone does not grant access, and one shared mailbox reader cannot observe
another user's private Outgoing records.

`observed_message` does not mean inbound or authoritative: folder and From fields
cannot establish direction or who actually wrote a statement. It records an
imported raw MIME content identity and selected cache metadata. Pending content
without a valid stored raw hash is not observable through this seam yet.
`outbox_snapshot` records the existing state and delivery-result counts, but the
current outbox lacks independent human-review proof, immutable sender identity
and provider-acceptance timestamp. Those values remain false/null explicitly,
even for sent-like states with accepted recipients. Observation time is not send
or acceptance time. This ledger does not satisfy the separate eligibility contract.

## Snapshot identity and atomicity

Digest format version 1 identifies source type, exact source ID and the retained
snapshot fields. Message projection includes provider path/epoch/UID, raw MIME
hash, size, flags, import reason, received time, truncation and attachment count.
It does not claim to hash every derived cached body/header representation; the
raw MIME hash is its content identity. Outbox projection includes actor, exact
recipient groups, subject/body, attachment representations, reply provenance,
state/delivery result, schedule/condition and known timestamps.

Hashing uses PostgreSQL's standard SHA-256 function over an explicitly ordered
JSON array, with session timezone fixed to UTC. No attachment bytes leave the
database and no attachment is decoded or duplicated into this ledger. Private
subject/body/address fields contribute to the outbox digest but are not retained
again as metadata. Digests and metadata remain private; this is not public or
cryptographic authentication evidence.

The canonical uniqueness key is organization/mailbox/source type/source ID/
digest version/snapshot digest. Concurrent identical captures share one event.
An immutable operation receipt binds each caller, scope and source to that event.
Two authorized people may observe the same message: the first event keeps its
original observer, while each receipt records its own requester. A replay after
source change returns the original observation; a new operation observes the new
snapshot. Changed operation identity/payload conflicts. Event and receipt insert
atomically; conflicts cannot leave an orphan event.

Recorded observation and receipt times use `clock_timestamp()` at insertion,
not transaction-start `now()`. A lock wait therefore cannot give a newly read
source transition an earlier observation timestamp. Exact replay keeps its
original timestamp; it does not assert the source is still present.

## Bounds and retention

The service caps each mailbox at 10,000 retained receipts, which also bounds
service-created observations. Exact receipt replay remains available at capacity;
new operations stop without deleting history. Message limits are 50 MiB raw size,
1,000 attachment count, 16 KiB flags and 32 KiB variable identity metadata.
Outbox preflight caps body at 400,000 UTF-8 bytes, attachments at 20, serialized
attachment JSON at 36 MiB and other variable JSON metadata at 256 KiB. These are
stored-row checks, not a guarantee against arbitrary privileged database corruption.
Source locks keep preflight and hashing consistent.

Provider cache/source deletion leaves the observation and receipt intact; new
observations of a missing source fail. Retained evidence never recreates source
rows or grants current provider authority. Mailbox/organization deletion cascades
this ledger. Runtime retention/export/deletion rules and an authorized history UI
remain unfinished. Records are append-only through this service, not protected
against privileged SQL updates/deletes.

## Qualification

Synthetic PostgreSQL integration covers concurrent/exact requests, two observers
and separate receipt attribution, changed request scope/source/actor, flags and
outbox lifecycle/body changes, missing source versus old replay, private outbox
denial, session timezone equivalence, payload bounds, retained capacity and grant
revocation during an actual mailbox-lock wait. A separate held-lock transition
verifies insertion timestamps follow the newly observed state.

Independent review found transaction-start observation timestamps could predate
the observed state. Service inserts and migration defaults were corrected and
regression-tested; metadata bounds were extended before final review. Final
focused review found no remaining blocker. Migrations 0050/0051 bring the local
fresh/upgraded database to 52; production remains the W23 release at 48. Full
regression/build evidence is recorded in the work tracker before publication.

This is a durable evidence-only prerequisite. Trusted eligibility snapshots,
human-review/provider-acceptance proof capture, live ingestion, structured fact
promotion, historical backfill and learning remain unimplemented or disabled.
