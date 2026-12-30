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

## Durable identity checkpoint (disconnected)

Migration 0038 adds scoped conversations, logical message identities, provider-copy
links and a mailbox reconciliation state. Equal full-MIME hash and byte size share
a logical identity; provider rows, personal read state, labels and message notes
remain separate. Copy links cascade away when provider rows disappear, while
minimal hash/header/membership metadata remains for matching reimports. No bodies
or attachments are duplicated. Mailbox deletion cascades retained metadata.

A worker-only reconciliation service validates a complete set of folder revisions
under the same mailbox row lock used by imports. It creates at most 100 identities
and upgrades at most 100 evidence records per call. PostgreSQL checks aggregate
header JSON bytes before transferring them: active plus retained evidence must fit
8 MiB. This bounds application materialization, not database inspection CPU; each
query has a five-second statement timeout. Row/group limits also apply.

Automatic proposals may merge but never split existing memberships merely because
reference edges disappear. A blocked component protects its existing groups even
when another component reuses those groups. Manual groups are sealed independently
of aliases: a bridge across multiple sealed groups is ambiguous; one unambiguous
sealed target may receive an automatic join. Canonical selection is deterministic,
aliases are flattened, and updates remain within organization/mailbox scope.
Manual correction must atomically increment `conversation_state.revision`; the
provider-input digest alone does not reflect manual membership/sealing changes.

### Activation prerequisites and current recovery policy

This service is not connected to polling or the reader. The current complete
snapshot counts **10,000 lifetime retained identities**, not only active mail.
Reaching that cap leaves reconciliation limited without evicting identity or
boundary evidence. Component-scoped completeness and practical retention/capacity
handling must replace this global limitation before activation.

An incomplete retained identity currently keeps global reconciliation pending even
if its last provider copy disappears. If an exact complete MIME copy is still
available, restoring/importing that copy upgrades the same identity and preserves
its sealed group; a regression verifies this path. This is conditional recovery,
not a guarantee that a deleted copy exists. Otherwise pending status and existing
membership remain intact. No automatic discard, boundary reset or reconstruction
of missing evidence is authorized by reaching a limit.

Independent review found no unsafe merge or cross-mailbox blocker in this
**disconnected** checkpoint, and identified the two activation prerequisites above.
Tests cover copies/reimports, aliases, collisions, sealed bridges, incomplete
metadata, mailbox deletion, revision/scope rejection, resumable batches, concurrent
idempotency and the database-side byte guard. Full conversation reader, explicit
audited split/merge and practical partial-completeness handling remain W16 work.

## Active-inventory closure (supersedes the global lifetime limit)

Migration 0039 indexes positive identifier keys separately from overall header
completeness. MIME parsing retains supported identifiers observed in duplicate or
truncated selected fields without claiming those fields are complete. Existing
retained evidence backfills known own IDs, parents and references; identifiers
already discarded by older code cannot be reconstructed by this migration.

Reconciliation now seeds exact content identities present in the active provider
inventory. It expands all matching positive keys, duplicate owners and **full
existing conversation membership** before planning any merge. Each frontier is
scope-bound and preflighted in PostgreSQL; limits apply cumulatively to the union:
10,000 identities, 8 MiB of active/retained metadata, 200,000 unique keys and 100
expansion rounds. Exhaustion leaves grouping limited without finalizing an
intermediate proposal. These are bounded active-inventory/reachable-history limits,
not a cap on unrelated lifetime history. A regression stores 10,001 unrelated
historical identities without blocking current mail, then confirms that linking
the oversized group makes reconciliation limited and preserves membership.

Inactive unknown identities without usable links and outside active membership
are quarantined from automatic inference, not deleted. Their hash, membership and
sealed policy remain available for exact-copy reimport. Unknown identities with
matching observed keys, or belonging to an active conversation, are included and
keep that reconciliation pending. Reimport triggers closure expansion again.

**Complete means complete over the available active provider inventory and
resolved historical links. It does not mean complete historical correspondence.**
The reader must state this distinction and show pending/limited/ambiguous status;
it may not imply unavailable historical mail was recovered. Old tombstones whose
identifiers were never stored remain quarantined until an exact available copy
supplies evidence. This resolves the unrelated-history activation limitations of
the previous checkpoint; scoped reader presentation and atomic manual-correction
revisions remain required before activation.

Independent review found no blocker in this refinement. Tests cover historical
bridges, incomplete matching owners, inactive members of sealed groups, unknown
reimport and cumulative oversized closure. No polling or reader wiring is added
by this checkpoint.

## Scoped reader checkpoint

The reader now projects logical messages and bounded folder-copy metadata through
an explicitly granted mailbox. It pages 50 messages at a time, returns at most 20
copy locations per message, and loads a body only when expanded. Attachment bytes
are excluded from detail responses and remain behind the existing authorized
per-copy download endpoint. Replies and forwarding require explicitly selecting
the target copy; previewing another message disables selected-message actions and
keeps a notice beside the toolbar. Personal read state remains per provider copy.

The stored grouping records the folder revisions it observed. API readiness becomes
pending when those revisions differ or the grouping check is over three minutes
old. Pagination tokens include grouping and folder revisions; stale subsequent
pages require refresh. Refresh also reloads personal read marks even when the
grouping token has not changed. Permission loss clears the mounted reader.

Worker reconciliation is guarded by `MAIL_CONVERSATIONS_ENABLED=false` by default
and runs only after a completed folder sync. A grouping failure does not mark
provider sync failed; stale readiness is visible. This checkpoint supplies reader
wiring but does not activate production grouping or claim manual corrections are
complete. Revision-fenced, audited split/merge remains the next activation gate.

## Manual correction contract

`manage_conversations` is an explicit mailbox-manager capability. Organization
ownership alone does not grant it. A correction locks the mailbox, rechecks the
grant and fences both grouping and current folder revisions. A split separates
one stable logical identity with all its folder copies and seals both groups.
A merge requires two canonical groups, redirects source aliases, and seals the
chosen destination. Automatic reconciliation cannot silently rejoin two sealed
groups, including after an exact-content reimport. These operations change only
application grouping, never IMAP folders, read flags or sent mail.

Each correction has an immutable operation ID and a bounded audit receipt with
actor, scope, IDs and expected revision; no subject, body or customer text is
stored in that receipt. Exact retries return the recorded result without repeating
membership changes, including after later corrections. A competing correction
must refresh after a revision conflict. Manager controls search only authorized
mailbox subjects for bounded destination choices and explain that retained history
and all folder copies move together. An uncertain request retains its operation
through normal grouping refreshes so it can be retried safely.

An unsubmitted correction selection is tied to the revision the manager reviewed;
any intervening revision requires choosing it again. Pending immutable operations
retain their original payload through refresh and canonical alias changes. Browser
coverage deliberately drops successful mutation responses, refreshes, then retries
both split and merge to verify this recovery path. Mobile controls expose the full
selected destination outside the native select before submission.


## Activation qualification

The reader/correction release is activated for the explicitly authorized owned
test mailbox. Public qualification matched an expected three-message fixture's
logical membership and provider-copy set, resolved canonical/alias IDs, and verified
a non-selected message body and attachment bytes. Conflicting mailbox identifiers
remain explicitly ambiguous with preserved membership. This accepts the bounded
W16 model; it does not establish complete historical recovery, provider-wide load,
physical-device qualification or W18 unified list/count behavior.
