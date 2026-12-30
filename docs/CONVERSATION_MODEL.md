# Conversation model — W16 implementation contract

The explicit-reference planner is an isolated first increment. It is not wired
to imports, inbox counts, routes or production. Related-message links remain the
current UI; W16 stays in progress.

`planConversations` requires one complete mailbox metadata inventory and its
revision. It returns deterministic message-row components, preserving separate
provider copies. Wire identifiers retain case. A shared missing ancestor can
connect replies before the ancestor arrives. Re-running with later history
produces a new proposal. Subject similarity never provides an edge.

Repeated Message-IDs are equivalent only with equal full-original-MIME SHA-256
and byte length. Otherwise that ID supplies no edges, including for replies.
Other independently unambiguous references remain usable. Hash provenance must
be verified by the loader; selected-header or decoded-body hashes do not qualify.

Incomplete inventories or header evidence return no membership proposals.
Bounds are 10,000 messages, 10,000 separation constraints, 50 references per
message, 200,000 identifier occurrences and 8 MiB of UTF-8 identifiers. These
are limits on a complete input, not permission to silently truncate it. Legacy
or envelope-only headers cannot claim completeness. Self-reference and directed
reference cycles block their whole connected component; iterative traversal
avoids stack exhaustion. No content, attachments or provider operations are read
by the planner.

Manual separations are enduring message-pair constraints, not transient canonical
conversation IDs. A proposed bridge across a separation blocks the entire
component. **Blocked means retain existing memberships**, not assign singletons.
An explicit authorized manual merge may later remove a constraint with audit
history; automatic inference may not remove it.

## Required persistence work before wiring

- Preserve explicit wire In-Reply-To independently from References, with evidence
  source, invalidity and truncation status. Backfill may not replace full MIME
  references with an envelope's partial parent field.
- Substantiate complete inventories across folders and bounded history. An import
  page or exhausted search budget is not proof that a conflicting identifier is
  absent. Incomplete input must leave existing membership unchanged.
- Revalidate the snapshot revision transactionally against both import and manual
  grouping mutations. Mailbox locks alone do not fence arbitrary web mutations.
- Choose stable scoped canonical IDs and acyclic aliases. Apply plans together,
  preventing canonical reuse in another component from merging through retained
  blocked memberships. Test an existing conversation spanning multiple proposed
  components, splits, aliases and concurrent import/manual changes.
- Preserve per-message folders, recipients, personal read marks, assignments,
  notes and attachment authorization. Owner role alone never grants content.
- Add audited split/merge, bookmark resolution, count/cache invalidation and full
  reader presentation with authorization rechecks. Do not claim thread semantics
  for list counts until aggregation and revalidation are implemented and tested.

Independent source review found no blocker in the disconnected planner, and
identified the persistence constraints above. Synthetic tests cover out-of-order
history, absent-parent siblings, copies/collisions, case, cycles, separators,
scope, incomplete evidence and aggregate limits. This is not full conversation
acceptance or a production deployment.

## Header evidence increment

New MIME imports now store optional `replyHeaders.threadEvidence`, derived from
PostalMime's unfolded but unprocessed top-level header list, retaining duplicate
field evidence. It separately records wire Message-ID, In-Reply-To and References,
with `source: mime`, `complete`, `invalid` and `truncated`. A missing evidence
object on old/envelope-only rows means unknown, never complete. Unsupported forms
(comments, quoted IDs and domain literals) conservatively remain incomplete;
the supported identifier grammar is ASCII dot-atom on each side of one `@`.
No normalization merges case or repairs malformed identifiers.

Limits are 10,000 top-level fields, 64 KiB of selected identifier header values,
one Message-ID, one direct parent and 50 reference tokens. Duplicate selected
fields are invalid even if their values match. Actual absent fields are distinct
from present-empty or unparseable fields. Existing manual reply metadata remains
unchanged. This adds JSON metadata only; there is no DDL migration.

Legacy address backfill still reads envelopes under its existing shared budget,
but preserves any prior full References and thread evidence. It never claims
that an envelope proves full header completeness. Historical full-header backfill,
transactional grouping and UI integration remain subsequent W16 work.

## Historical header recovery

For already stored messages with a full-content hash but no thread evidence, the
worker now fetches the top-level HEADER section by exact UID under a read-only
folder. The pinned adapter's real local TLS protocol test verifies
`BODY.PEEK[HEADER]<0.65537>`: no message body or attachment fetch, no Seen write.
64 KiB is the accepted header limit; one extra sentinel byte detects exhaustion.
The reader validates returned UID, buffer and length, and requires a complete
header terminator before parsing. Folder epoch and import revision checks remain
in the existing read/import transaction path.

At most 20 header reads share a mailbox poll budget across folders, alongside the
existing 100 metadata-update cap. Recorded incomplete evidence prevents endless
re-fetches for oversized/unsupported headers. Existing manual reply metadata and
full reference chains are preserved. New full-MIME imports already carry evidence
and need no extra request. Pending bodies use the existing download path.

Transport/identity/bound violations throw and abort the folder read for retry;
this increment does not isolate persistent backfill transport failures from
ordinary synchronization. Qualification must track this limitation. No inference
runs or memberships change merely because header recovery completed.
