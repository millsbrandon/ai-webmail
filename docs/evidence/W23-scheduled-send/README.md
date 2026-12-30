# W23 reviewed manual scheduling — 30 December 2026

This increment adds explicit manual scheduled sends. Conditional follow-ups,
reply cancellation and Waiting/Needs reply are still W23 work; AI automatic
sending remains disabled. Screenshots and tests contain synthetic mail only.

The composer shows device timezone, resolved local time, numeric GMT offset
and UTC instant before Schedule send. Nonexistent DST times are rejected;
repeated times require an explicit occurrence. Dates must be future and at most
90 days ahead when a new intent is created. Saving a draft saves message content,
not a schedule; scheduling is confirmed only by the explicit send action.
The immutable intent retains reviewed recipients, attachments, body and reply
headers. Exact retries retain the schedule even after its time has passed;
a changed schedule or different draft sender conflicts. Rescheduling requires
cancelling the queued intent and reviewing a new draft/intent.

The worker checks database time against both the schedule and a ten-second
undo interval. The enqueue timestamp is taken after permission/draft lock waits.
Submission starts atomically, records a separate timestamp, and rechecks active
send access and account address. Future rows do not block immediate work.
Cancellation succeeds only while queued; the UI reports a lost race or an
unconfirmed request. SMTP uncertainty is never retried. Legacy submitting rows
without a submission timestamp retain conservative unknown-delivery recovery.

Outgoing uses scoped keyset pagination (50 rows per page) so a scheduled send
remains reachable after newer sends. Cursor scope is validated; page changes
clear old data and display loading/error states.

Validation: focused database/fake-transport tests cover future/undo eligibility,
concurrent claims, immutable retry, old queued versus fresh submission clocks,
legacy/restarted uncertainty, lost grants, disabled users, account rebinding,
exact attachments/recipient groups, draft scheduling and paginated cancellation.
Unit fixtures cover canonical UTC/range validation and DST gaps/repeated times,
including a 30-minute transition. Browser tests use real local HTTP/database
operations, simulate a lost successful submission response, retry once, and
cancel the older scheduled intent after 51 newer rows. Both themes passed axe;
widths 280, 320, 360, 375, 390, 414, 430, 768 and 1440 had no page overflow.
Screenshots show the confirmation and action area at 320px. These are browser
checks, not physical-device or live-provider delivery evidence.

All 108 unit and 83 integration tests passed, along with typecheck, lint and
web/worker builds. The full browser run passed 36 tests with one existing skip;
the final pagination scenario also passed separately.

Independent review found the original 50-row Outgoing limit could hide queued
schedules. Pagination and >50-row database/browser fixtures resolved it; final
source and light/dark screenshot review found no further focused blocker.

## Migration, activation and rollback

Migration 0042 adds nullable scheduled_at and submission_started_at; existing
immediate intents retain their behavior. All 43 migrations were applied to a
fresh isolated database, and the existing test database was upgraded.

**An older worker ignores scheduled_at and must never process scheduled rows.**
Stop the old worker before activating the new web release; migrate and verify
compatible worker/web artifacts before starting them. Keep this migration and
a scheduling-aware worker on rollback. If restoring older code is unavoidable,
keep sending stopped and reconcile/cancel every queued scheduled intent first;
never silently turn those intents into immediate sends or replay submitting /
delivery_unknown rows. Preserve backups and exact release evidence.

No live mailbox mutation, SMTP send, AI call or paid integration was performed
for this increment's local qualification. Production activation evidence must
be recorded separately after exact-commit CI passes.
