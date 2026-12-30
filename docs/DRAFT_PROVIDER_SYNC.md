# Provider Drafts mirroring

W19 manual composer/provider mirroring is complete under the recorded owned-test
scope. PostgreSQL remains the shared draft/version authority. Provider mirroring
is enabled only for the explicitly selected owned test mailbox. The chronological
sections below retain earlier development checkpoints; their then-pending status
is superseded by the final activation and acceptance evidence. Owner workflow,
physical-device and broader release gates remain separate.

## Implemented append-only protocol seam

`apps/worker/src/append-draft.ts` is composed through the gated worker queue.
It accepts a reviewed immutable MIME snapshot and an explicitly selected folder.
It requires UIDPLUS, an exact selectable folder, valid folder epoch/UIDNEXT,
and at most 40 MiB per new or previously tracked copy. Preflight and verification
fetch at most one bounded original and one bounded new message. A tracked
original must retain its exact folder/epoch/UID, size, raw-byte hash, Draft flag,
and lack the Deleted flag. A missing or changed original stops the operation.

The caller must hold the existing mailbox sync lock. Its pre-append callback
must durably record the exact draft revision and preflight identity as submitting,
with current compose rights and mailbox binding rechecked. One APPEND follows.
A valid APPENDUID is checkpointed immediately through a second callback before
reading the new copy. A failed checkpoint or verification returns that exact
identity as verification pending. A lost or invalid APPEND response is unknown.
Neither state permits automatically repeating APPEND or retiring an old copy.

The seam exposes no SMTP, deletion, STORE, COPY or EXPUNGE method. It never
retires old copies. Raw bytes and prior identity are copied before asynchronous
preflight; mutable provider UIDNEXT is captured before APPEND. Confirmed output
means the new exact copy was read back with matching bytes and Draft status at
that instant, not that another mail client cannot change it afterward.

The pinned ImapFlow implementation and its [API reference](https://imapflow.com/docs/api/imapflow-client/#appendpath-content-flags-idate)
were reviewed. APPEND may return UIDPLUS identity or fail without usable mapping.
The library's deletion path can fall back to mailbox-wide EXPUNGE without
UIDPLUS; no such path is exposed by this adapter.

## Integration acceptance checklist (implementation evidence below)

- Durable revision snapshots and operation states must survive send/discard,
  edits during sync, restarts, lost responses, and revoked permissions. Persist
  identity separately from transient draft rows so deletion cannot erase it.
- Select and persist the authorized provider Drafts mapping; do not create a
  folder or assume its name. Debounce/coalesce unsubmitted versions while keeping
  the submitted snapshot immutable. Empty polls must make no AI calls.
- Compose bounded MIME with attachment and To/Cc/Bcc fidelity. Keep Bcc in the
  private provider draft while preserving existing outbound Bcc privacy.
- Reconcile unknown/pending attempts by bounded read-only evidence. Do not turn
  absence from an incomplete scan into permission to append again.
- Retire only exact app-tracked old copies after verified replacement. Require
  supported targeted operations, current rights and original-byte identity;
  never delete untracked drafts or expunge unrelated Deleted mail. Partial
  replacement/cleanup must remain visible and recoverable.
- Surface provider conflicts and manual resolution without overwriting either
  the app draft or an externally edited copy. Sending remains an explicit review
  of the exact current version, with the existing send idempotency intact.
- Add database, protocol, browser/accessibility and independent review evidence,
  then explicitly gated activation and owned-fixture interoperability checks.
  No provider writes are enabled by this preparatory checkpoint.

## Local MIME snapshots

`draft-snapshot.ts` uses Nodemailer's local stream transport with file/URL access
disabled and CRLF line endings. It preserves To/Cc/Bcc, Unicode text, reply
references and binary attachments. Blank-recipient drafts serialize; unfinished
addresses remain valid local drafts with an explicit incomplete-recipients result.
The worker must supply the authorized From and a verified app source ID for a
reply. Wire threading headers are optional when the original lacks Message-ID;
no replacement original ID is invented. Draft/version headers are correlation
hints, not authority to delete or overwrite a provider copy.

The [stream transport documentation](https://nodemailer.com/transports/stream)
and pinned implementation confirm that this transport does not submit SMTP and
retains Bcc in private serialized MIME. The existing outbound-send path retains
its separate tested Bcc handling. Snapshot bytes must be stored once per attempt;
MIME boundaries can differ if rendered again. Local serialization does not enable
provider writes or establish live interoperability.

## Durable ledger foundation

Migrations 0026–0029 add a mirror head and immutable append/retirement attempts.
They remain disconnected from live save/send/discard and provider processing.
The head keeps latest desired version/actor and a monotonic removed state; it has
no foreign key to the deletable draft row. Attempts retain their original actor,
version, MIME bytes, exact target and write-once preflight/acknowledgement evidence.

Creation is scoped to the head's organization, mailbox, draft and exact path.
Append creation requires its present desired version and actor. Retirement
requires an exact copy acknowledged by a completed append. Only queued attempts
without submission evidence can be inserted. One active attempt per draft blocks
new work during uncertainty; accepted append versions and retirement provider
identities are unique. UID/epoch keys are numeric, so JSON numeric formatting
cannot bypass retirement uniqueness. Copy evidence checks reject missing JSON
fields, fractional or out-of-range identities and mismatched byte/hash metadata.

Database guards are not mailbox authorization. Upcoming services must check
current grants, lock draft then head then attempt consistently, and fence each
completion by attempt ID/state. A definitive pre-submit failure can release an
active slot; an ambiguous provider response cannot. Send intent and removal state
must commit together, without making mirror cleanup part of SMTP retries.
Payload retention and cleanup remain explicit unfinished work; do not accumulate
unbounded snapshots or enable this ledger in production before budgets and
recovery controls are implemented.

## Save/send/discard transactions

Existing registered mirror heads now participate in the app draft transaction,
including while provider processing is paused. Lock order is current grants,
draft, mirror head, then attempt. Saving advances the desired version/actor and
cancels only a queued append; submitted bytes/actors and retirement work remain.
Sending waits for submitting, verification-pending, unknown or conflicted mirror
work, then atomically creates the immutable outbox intent and removal tombstone.
Discarding preserves unresolved provider evidence. Both removal paths cancel
only queued appends; previously queued retirement remains available for cleanup.
An exact retry of an already committed discard succeeds through its scoped
removed head. A removed or missing mirrored draft cannot be recreated by a late
save. These hooks do not register new mirrors or start provider processing.

## Worker preparation and lifecycle callbacks

The disconnected worker services now register an authorized, quiet app revision
only in an existing explicitly selected folder. They persist one bounded MIME
snapshot, coalesce through the head, and recheck the original actor's current
compose grant, account address, draft/version and exact attempt before recording
submission. Migration 0030 binds attempts to the account address; legacy unbound
attempts are not automatically assigned an identity. Acknowledgements remain
recordable after revocation or discard because losing evidence of an already
performed write would be unsafe. Recording evidence grants no further write.

Verified append completion queues retirement independently. A continuation selects
one verified unretired copy at a time; it must run after each confirmed retirement
and for removed heads. Thus discard during a replacement drains both the old and
new copy. Queuing is only intent: the future retirement adapter must recheck
current authority and exact provider evidence immediately before mutation.

Preparation limits are three seconds of quiet, 30 seconds between mailbox append
attempts, 120 attempts/hour, 100 MiB resident snapshots/mailbox and 500 MiB globally.
Database locking serializes capacity checks. These limits can temporarily pause
provider mirroring, including after a few large attachment revisions; app draft
storage remains available. Migration 0031 permits only one-way byte reclamation
for unsubmitted failed/cancelled attempts, or completed append copies with an
exact completed retirement. Hashes, sizes, actors and provider receipts remain.
The bounded reclamation service processes at most 100 records aged at least seven
days, never unresolved attempts or still-existing provider copies. The future
worker must schedule it; it is not currently an active retention job. Backup and
broader mailbox retention policy remain separate open work.

Database regressions cover concurrent preparation, denied viewers/account
mismatches, altered attempt identity, preflight mismatch, permission revocation,
late receipts, tombstones, two-copy cleanup after discard during replacement,
reclamation age/safety, and blocked byte restoration. These services remain
unwired: targeted retirement, reconciliation, scheduling, status/recovery UI and
owned-provider qualification are required before enabling provider drafts.

## Exact-copy inspection and retirement protocol

The disconnected retirement seam validates the tracked UID, original folder epoch,
size, raw hash and Draft/not-Deleted flags. Missing exact UIDs are distinguished
from changed epochs, missing folders and transport failures. Inspection opens
read-only. Retirement checkpoints the durable intent and current compose authority
before mutation; a pre-existing absence also checkpoints a no-write outcome so
its queued cleanup can complete. Unknown outcomes are only observed, never deleted
again automatically. Completion atomically schedules the next eligible copy.
Disabled/rebound accounts and revoked actors do not generate repeated cleanup
attempts, while already performed operations can still record completion.

The pinned ImapFlow 2.15.2 `messageDelete` implementation has a broad EXPUNGE
fallback if UIDPLUS disappears during STORE. The app does not call it. Its isolated
`draft-retire-client.ts` bridge uses public single-UID flag addition followed by
an explicit single-UID EXPUNGE command through the pinned internal executor.
There is no broad-command alternative. Capability loss after STORE stops with
uncertainty; it does not clear flags or replay. This internal-API dependency is an
explicit compatibility risk: every library upgrade must pass the TLS transcript
regression and source review. Use a dedicated connection with auto-IDLE disabled.

The local TLS provider fixture verifies exact wire commands, preservation of an
unrelated Deleted copy, and capability withdrawal during STORE producing no
EXPUNGE. Unit tests cover invalid/changed identities, revocation callbacks, lost
responses, read-only recovery and caller mutation. No live provider cleanup has
been enabled or qualified yet. Scheduling, recovery/status UI and owned-fixture
acceptance remain open.

## Bounded attempt processing

`draft-queue.ts` composes the protocol and ledger services through the main loop
only when the global and explicit mailbox settings enable processing. It handles at most one already-registered attempt
under the shared mailbox advisory lock, with a durable 60-second retry/observation
interval before connecting. Empty or not-yet-due queues make no provider calls.
A surviving submitting attempt becomes unknown after restart. APPEND uncertainty
without a mapping never triggers another append or an unbounded candidate scan.
Known append mappings are verified read-only; uncertain retirements complete only
when the exact UID is absent in its original folder epoch. Conflicting evidence
requires manual review. Connection failures before submission leave the queued
attempt eligible after backoff; failures after submission preserve uncertainty.

Current actor/account checks precede opening a connection, and the durable
callbacks recheck queued-write authority. Conditional state updates preserve
concurrent app cancellation. Tests combine a real database and synthetic provider:
concurrent consumers submit once, 120 idle cycles make zero provider connections,
lost append and deletion responses are not replayed, known mappings recover by
observation, restarts preserve uncertainty, and revoked actors cannot submit.
Registration/folder mapping and retention scheduling are implemented below.
Owner recovery is implemented below. Live activation remains unfinished work.

## Composer status

The scoped `draft_sync` operation returns only the saved version and a small
status/send-block flag. It requires current compose access; owner status alone
is insufficient. It does not return draft bodies, attachments, prior recipients
or provider identities. The composer checks status while visible/online, on
focus/reconnect and after saving, with a 15-second interval and bounded abortable
requests. Status refresh never replaces draft content.

The UI distinguishes local-only storage, pending work, verification, confirmed
copy, cleanup and manual review. Sending is disabled during the same unresolved
states enforced by the backend; stale UI is not authorization. A local save
invalidates its earlier confirmation. A different saved version from another
device clears the status, preserves current edits and requires an explicit reload
before sending. Delayed replies for a pre-save version cannot restore an old
confirmation. This status UI does not enable provider processing or implement
owner conflict resolution.

## Explicit owner configuration and scheduling

Migration 0032 adds disabled-by-default per-mailbox settings, an exact selected
folder, durable due time/cursor and visible preparation state. The worker requires
`MAIL_DRAFTS_ENABLED=true` plus the mailbox setting; both gates remain off in
production. An owner with recent authentication and explicit compose access can
select an existing inventoried folder and enable/pause mirroring. INBOX is rejected;
no folder is guessed or created. The shared mailbox lock prevents configuration
changes during processing. Folder changes are blocked while existing heads or
unresolved copies need the old mapping. Pausing preserves saved app drafts.

Each due 60-second preparation pass visits at most ten IDs, advancing past denied
or incomplete drafts so they cannot starve later work. Reclamation is bounded to
100 eligible old snapshots. The queue processes one due attempt under the mailbox
lock and checks enabled state before any provider connection. The composer shows
paused, capacity, incomplete-recipient and unavailable-source states. Paused
unresolved submissions still block sending; pausing never erases uncertainty.

Configuration, scheduling, permission, folder-freeze, paused-worker/no-provider-call
and responsive owner UI regressions pass. Owner screenshots are in
`docs/evidence/W19-draft-status/owner-320-{light,dark}.png`. This is not live-provider
qualification: owned-mailbox interoperability remains required before enabling the global gate;
owner recovery is described below. Schema rollback must retain the ledger
and configuration columns while these web/worker versions run.

## Owner recovery: preserve copies and stop mirroring

For an uncertain or conflicting draft, an owner with recent authentication and
explicit compose access can review both versions and permanently detach that
single app draft. The operation is fenced to the reviewed version, serialized
with provider work and idempotent for the same request/actor/version. It performs
no provider calls and does not send mail. Removed app drafts retain recoverable
head evidence. The scoped owner list shows at most 50 records, unresolved first.

Detachment retains attempts, raw evidence, acknowledgements and unresolved states.
It excludes the head from scheduling, submission, reconciliation and cleanup.
Database guards prohibit new attempts or submission transitions and prevent
rewriting detachment metadata. Late receipts may still be recorded; they never
queue new cleanup. Unresolved or unretired copies remain ineligible for payload
reclamation. This can retain storage indefinitely; capacity limits still apply.

The app draft can be edited and manually sent with normal version, authorization
and send-idempotency checks. Its provider copies remain unchanged, including after
app send/discard. The composer retains this warning. There is no automatic
reattachment, candidate adoption, replay or deletion. A byte-identical scan result
alone does not prove which copy an uncertain APPEND created. Folder remapping
remains conservatively blocked by unresolved old heads, including detached ones.

Migrations 0033–0034 add permanent detachment evidence/guards and an audit action.
Do not roll back to a worker that ignores detachment after using this recovery;
keep compatible web/worker/schema together or disable provider drafts globally.
No live activation or provider-convergence claim follows from this manual escape.


## Owned-provider acceptance checkpoint

The release containing explicit settings and owner detachment is deployed with
provider drafts globally disabled. Isolated DreamHost qualification verified
UIDPLUS, IDLE and the advertised special-use Drafts folder. One synthetic app draft
was mirrored, replaced with a second version, and discarded. Provider MIME matched
the immutable snapshots, distinct To/Cc/Bcc and attachment bytes were preserved,
and cleanup removed only the exact tracked old/current UIDs. No SMTP send occurred.
Temporary access was removed and normal polling resumed. See the tracker for the
initial fixture assertion correction and exact-release evidence.

This establishes one owned-mailbox append/replace/discard path. It does not prove
periodic external-edit detection, broad provider support, send-time interoperability
or physical mail-client behavior. External edits are currently checked before
replacement/retirement; continuous observation of unchanged copies remains open.
Keep the global draft gate off until that acceptance is reviewed.


## Periodic read-only observation

Migration 0035 stores the checked attempt/version, observation timestamp/outcome,
next due time and sticky conflict reason. The gated worker observes at most one
due current-version completed copy per mailbox pass, reserving a 60-second retry
before connecting. Selection excludes detached/removed/conflicting heads and
active attempts. Current account and compose access are required; results are
fenced again under head locking after the network request. A newer save or removal
makes an older observation obsolete. Empty/not-due scans make no connection.

The inspection surface exposes no provider mutation. Exact folder/epoch/UID,
bytes, size and Draft/not-Deleted flags must match. Changed/missing copies or
folder/epoch identity problems become sticky owner-review conflicts. Network
failure remains unavailable, never deletion evidence. Conflicts survive saves and
block app sends, preparation, final append/retirement callbacks and cleanup. Owner
detachment is the explicit recovery; it retains the conflict history and copies.

Composer confirmation states when the copy was checked. After two minutes it is
shown as due for another check, and transport unavailability is explicit. These
are observations at an instant: a send can precede detection of an external edit.
There is no atomic transaction between the app and a separate provider/client.
One-copy-per-pass bounds provider load, so many drafts can take longer to recheck.
Unavailable/overdue checks alone do not prohibit a manually reviewed app send;
a detected conflict does. No automatic provider overwrite or replay follows.

Rollback after a detected conflict must retain compatible send protection as well
as the worker/schema; merely disabling provider processing does not make an old
web server that ignores conflicts safe. Keep the current compatible release while
resolving those heads. Owned-provider external-edit qualification remains separate
from the local observation tests.


## Owned-mailbox activation

PR62's observation release is deployed with 36 migrations. Owned-provider tests
verified external changed-copy preservation, original disappearance detection,
blocked send/no outbox, idempotent owner detachment, and later local edit/discard
without touching the external copy. One synthetic external draft intentionally
remains for inspection. A separate mirrored reply sent through normal service
operation reached the owned Inbox with a byte-exact attachment; its tracked draft
copy was retired afterward.

The feature is now enabled for the explicitly selected owned test mailbox only.
Normal scheduled save and discard processing passed (64,496 ms and 60,786 ms,
respectively). Both are individual observations, not latency guarantees. Temporary
sessions/principals/scripts are removed; private receipts and synthetic mail remain.
Owner settings now support normal folder selection/pause and recovery. W19 still
requires edit leases and conflict comparison; provider activation is not complete
project acceptance. Keep all existing AI/notification gates unchanged.

## Shared editing reservations and comparison

The collaboration increment adds a 90-second editing reservation on the saved app
row. The composer renews while visible and online, and releases when explicitly
closed (best-effort release on unmount; expiry handles crashes or lost cleanup).
Each tab uses an in-memory random token; only its hash and actor are stored.
Acquisition, renewal, save, send and discard recheck mailbox capability and lock
the scoped draft row. Database time is sampled after that lock. An expired or
released generation cannot be reacquired with its old token, so delayed release
or save requests cannot affect a new reservation. Versions remain authoritative. A separate acquisition revision rotates for each
new reservation; acquiring an expired/released row must match the revision observed
in an authorized read. This prevents an old acquisition replay after intervening
reservations even when no content changed.

Existing never-leased rows retain compatibility with older clients until first
acquisition. Once a row participates, tokenless writes are rejected even after
expiry/release; the current composer participates for every new and existing
draft. Unknown send responses still resolve through the existing idempotent
outbox receipt before lease checks. This is an editing reservation, not permission
to send or authority to change provider copies.

When access expires or another saved version appears, the composer retains local
text and attachments. The comparison dialog shows both versions, recipient groups,
subject, message, reply linkage and attachment metadata/content-change indicators.
Choosing the saved version or explicitly replacing it with the local version
requires the compared version still be current and an editing reservation be
available. A third save forces refresh/review; no automatic merge or send occurs.
Private draft content and tokens are not persisted in browser storage. A tab that
crashes immediately after acquisition may block another tab until expiry.

Local release-candidate evidence: 82 unit, 64 integration and 32 browser tests
passed (one opt-in performance skip), lint/types and web/worker builds passed,
and all 38 migrations applied to a fresh database with no schema drift. Source
and four screenshots received independent review. Keep the current compatible
web release when recovering reservations; older code has optimistic version
checks but does not enforce these reservations. Do not drop the additive schema
or restore a pre-release database over newer drafts as a routine rollback.

Input blur uses the same guarded save path as the 750ms debounce. Pointer intent
is captured before blur so focus behavior cannot consume a Send/Close/Discard
click. Tests pause browser timers to prove immediate blur persistence and exercise
a single reviewed send after a null-target blur. Content-changing buttons retain
their normal debounce; no intermediate blur save disables their click.

Reservation queries return only metadata, without transferring attachment JSON
to the web process on each heartbeat. A 1 MiB synthetic attachment fixture keeps
the actual acquire/renew/release result envelopes below 2 KiB. PostgreSQL can still
access/decompress JSON for the format predicate; this is a transfer-size bound,
not a claim of constant database CPU work.

## Collaboration release activation

PR65's release is live with 38 migrations after exact GitHub CI, verified backups
and Linux builds. Owned public HTTPS checks passed competing-editor isolation,
released-generation replay rejection, reviewed version saving and discard. The
synthetic draft used an unfinished address throughout, created no provider attempt
or outbox intent, and was discarded. Temporary sessions and remote script were
removed. W19 manual composer acceptance is complete; owner workflow review,
physical-device qualification and gated AI approval behavior remain separate.
