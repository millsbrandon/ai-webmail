# Reviewed reply candidate capture (W25, disconnected foundation)

This disconnected service assembles current evidence and consumes it in the same
mailbox transaction. It does not publish an eligibility snapshot for later use.
Only the original sender with current mailbox read and explicit learning/reviewer
rules can capture a selected fragment from an available, exact final reviewed and
fully acknowledged reply. Owner status does not bypass sender-private outbox
access. There is no automatic extraction, model call, runtime hook or promotion.

Canonical accepted-send evidence is keyed by organization/mailbox/intent and
immutable payload revision 1, with review, attempt and observed acceptance time.
The event links an evidence-only observation; that observation is not upgraded
into an independent proof of sender, authorship or acceptance. Manual review is
an observed action, not a claim that the entire text was human-authored.

A stable event can have explicitly captured candidate revisions. Each revision
binds its exact current privacy assessment, fragment bytes/digest/codepoint range
and actor. A new assessment requires explicit capture with the current candidate
version; it never silently resets a reviewer decision. Same-assessment recapture
under another operation is rejected. Exact operation retries return only the
original revision identifier, not text or current eligibility. All new revisions
remain `pending_review`; factual approval is not implemented by this service.

Owner reads require current owner/mailbox access and the latest candidate's exact
current explicitly shared assessment. A→B assessment replacement hides candidate
A immediately; capturing B uses the same canonical event with a new revision.
Withdrawal, expiry, permission loss and policy/category/evidence changes prevent
old text from reappearing. A sender-private assessment can be captured privately
but is never exposed in the owner queue. Source loss prevents new capture; it
does not reconstruct private mail from retained proofs. An already authorized
fragment can remain readable until its current sharing bindings expire or are
withdrawn; previously viewed/exported text cannot be recalled.

Stored source is bounded and locked before transfer. Actual attachment hashes,
complete recipient acceptance, current policy/rules and exact context evidence
are verified; only the selected fragment and bounded provenance are persisted.
All current rule/category/review/privacy expiry times are checked using database
time after storage waits. Partial storage is rolled back on conflict or expiry.
Duplicate pure evaluation now checks current eligibility before returning its
non-capture duplicate result, so past event existence is not fresh permission.

History is bounded at 100 candidate revisions per event and 1,000 per mailbox.
Capacity never prevents privacy withdrawal. Privacy and evidence retention deletes
cascade to derived candidates/receipts; source-outbox deletion alone does not
remove their explicit evidence history. These are service-level immutable records,
not protection against privileged database edits.

Current tests and independent review are recorded in the work tracker. This is a
foundation for later structured candidate extraction, authority review, history
and promotion/rollback. Those features and live learning remain unfinished.

Independent review found no remaining blocker after capture-specific grant and
withdrawal lock waits, final-expiry rollback, both defensive history limits and
retention tests were added. Seeded capacity fixtures deliberately bypass the
privacy service's own equivalent history limits to test capture's independent
defense; they do not imply those states can be produced by its public contract.
Both per-event and mailbox-cap rejection leave all four capture/evidence tables
unchanged. Source-only deletion retains evidence; explicit assessment/evidence
retention deletion removes its derived records. Full evidence follows in the tracker.
