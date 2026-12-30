# W23 conditional manual follow-ups — 30 December 2026

Locally qualified; production evidence is recorded separately after exact-commit
CI. W23 remains in progress for lifecycle views and cancelled-intent redrafting.
This is exact, manually reviewed scheduled text—not AI generation or permission
to send autonomous replies. The optional condition starts unchecked.

The composer captures fresh scoped conversation evidence, shows the chosen
local/GMT/UTC time, and explicitly offers cancellation on observed conversation
changes. Incomplete evidence prevents arming; later incomplete/stale/gate-off
sync holds delivery. New logical messages, source loss and manual corrections
permanently cancel before dispatch, including changes observed before due time.
Flags and surviving exact-copy replacement preserve the condition. Actual
provider arrival after the final poll can race SMTP; exhaustive/instant reply
recognition is not claimed.

Worker proof requires a successful provider and complete grouping cycle that
started after due time, matching folder revisions and credential fingerprint,
and age <=90 seconds. The current account binding and permission are rechecked
under the mailbox lock. Unknown moves hold the mailbox's conditional work,
including absent provider sources retained for recovery. At most 100 armed
conditions and 1,000 logical members per baseline bound metadata work. Held
conditions do not block ordinary sends. SMTP uncertainty never re-arms an intent.

Independent review identified and verified fixes for protected move orphans,
reply-to-new-message conversion leaving stale opt-in, and cancelled rows retaining
waiting explanations. Final source/screenshot review found no remaining blocker.

Unit fixtures cover freshness, due-cycle fencing, terminal state, source copies,
logical/revision changes and malformed/bounded evidence. Database integration
uses actual reconciliation, import, correction, queue and permission services
with a fake provider/transport. It covers reply cancellation before due time,
protected absent moves, grouping failure, gate-off, credential rotation during
poll and by an older web implementation, ordinary-send progress, concurrent
claim, copy replacement, source deletion, disabled users, cap enforcement,
old-worker state isolation, manual correction and idempotent cancellation.

Browser tests use real local HTTP/database operations. They verify missing-proof
refusal, explicit opt-in/refresh, lost submission-response retry, observed reply
cancellation, conversion preserving message/schedule, and lost cancellation-response
retry with corrected terminal wording. Both themes pass axe. Widths 280, 320,
360, 375, 390, 414, 430, 768 and 1440 plus landscape 568x320 / 844x390,
keyboard-height 320x430, simulated side safe areas and 200% root text sizing are
checked without horizontal page overflow. Physical devices and real browser
400% zoom remain separate qualification work.

Migrations 0043/0044 add condition metadata, the waiting state and successful
poll proof fields. Fresh/upgraded isolated databases have all 45 migrations.
On rollback retain migrations and scheduling-aware code; older workers ignore
waiting rows but older web UIs cannot manage them. Do not convert waiting rows
into ordinary queued sends. Preserve cancellation/unknown states and operator
access to queued work. No live provider mutation, SMTP send or AI call was used
for this local qualification.

Final local checks: 113 unit tests and 84 integration tests passed; all 37
browser tests passed with one existing skip. Targeted conversion, uncertain
submission/cancellation retry, credential-rotation and protected-move cases
were also rerun after review fixes. Typecheck, lint, web build and worker build
passed. Fresh migration verification applied all 45 migrations. Exact-commit
CI and production evidence follow separately.
