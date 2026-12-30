# Explicit historical learning backfill

W25 disconnected sender-scoped historical review. A caller supplies a UTC
acceptance window of at most 31 days, nullable `afterIntentId` cursor and a
page limit of one through five. The end is exclusive and must be at or before
the database clock. Only the requesting sender's own retained manual-review
proofs with an accepted-labelled submission acknowledgment are enumerated,
under current mailbox send access and the mailbox lock. Legacy sent items,
missing/unknown acknowledgments and partial/rejected acknowledgments are
outside the page. The accepted label alone is not evidence of current
eligibility.

The service rechecks current sender-approved owner-sharing, exact selected
fragment, customer classification, learning policy, sender/recipient evidence
and accepted reply proof using the existing source reader. The page is
intentionally narrower than the original manual candidate-capture service:
private potential-policy assessments without owner sharing are unavailable.
Entries report the intent and recorded acceptance time with one of:

- `blocked`: a permanent source-learning block exists.
- `current_evidence_unavailable`: a current source proof is missing, withdrawn,
  expired or fails its exact binding.
- `already_captured`: current assessment and canonical event/candidate match.
- `candidate_history_review`: a prior event/candidate binding is inconsistent,
  has changed, or retained extraction/proposal/approval ancestry indicates
  missing history. No new capture is offered.
- `ready_for_explicit_capture`: current shared proof with no retained
  event/candidate history identified. Includes exact assessment and expected
  initial revision zero.

All returned entries are metadata. The reader may internally validate the
requesting sender's bounded original source, but never returns recipients,
payloads, quotes, fragments or other senders' records. The database clock
downgrades previously evaluated entries whose proofs expired while a later
entry waited. Cursor order is UUID keyset order, not acceptance-time order.
The page is a current bounded observation, not a frozen multi-page snapshot;
newly appearing records behind a cursor require a new scan. `complete:false`
is unconditional, and missing legacy provenance cannot be reconstructed.

## Explicit single-entry capture

`captureHistoricalBackfillEntry` requires the same explicit current page window,
intent, assessment, operation ID and `confirmCapture:true`. It re-runs the
preview within the capture transaction and accepts only a ready initial
candidate. An already-captured entry can acknowledge only an exact existing
capture receipt for the same actor, mailbox, canonical capture request and
current candidate. A different operation cannot recapture it.

The window/cursor is a current scope check, not persisted permission or part
of the existing canonical capture operation identity. An exact retry can
return unavailable if the source no longer appears on that page or current
evidence changes. The existing capture service independently rechecks all
proofs, preserves canonical event deduplication and records the original
human-approved accepted-send provenance. A final database-clock check occurs
after capture writes; expiry rolls the transaction back. No automatic
extraction, promotion, customer send, provider request, model call, scheduler
or background historical job is created. A ready result does not authorize
fact adoption or policy selection.

Synthetic tests exercise exact current source, cross-sender/mailbox isolation,
keyset traversal, private, missing, partial and legacy evidence, blocked,
withdrawn or expired sources, current history loss, a real later-source read wait crossing
earlier expiry, grant removal during mailbox lock wait, stale execution refusal,
concurrent exact retries and rejected competing operation. A test-only delay
at the wrapper's final clock verifies rollback after the capture's nested
writes. No schema change. Local schema 72/live W23/48.

Broader historical recovery remains an explicit feature boundary: there is no
claim that unsupported legacy records or lost provenance can become current
authorized facts. Future model-assisted backfill requires separate authorized
model capacity and budget; this route makes zero calls.
