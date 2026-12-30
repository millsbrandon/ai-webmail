# W23 conditional follow-up safety

Conditional follow-up implementation is locally qualified and awaiting exact-commit
CI/release qualification. Manual scheduling is deployed separately. This work
does not enable AI replies or notifications.

The explicit action will be “cancel if the conversation changes”, attached to
an exact reviewed scheduled reply. New customer or staff messages both cancel
conservatively. The app can act only on changes observed before submission:
mail may arrive after the final provider poll but before SMTP. Do not claim an
atomic guarantee across IMAP and SMTP.

At enqueue, lock the mailbox, recheck send grants and validate the expected
current view revision. Persist canonical conversation identity/revision,
logical source identity and complete bounded logical membership. The view
revision is only an enqueue fence: it includes unrelated mailbox changes and
must not become the dispatch cancellation predicate. A source is present if
at least one current exact provider copy survives. Flags, provider moves and
copy replacement alone do not invalidate unchanged logical membership.

A new logical message, source disappearance or manual split/merge permanently
cancels an armed intent. Revision history prevents later reversal from silently
re-arming it. Reconciliation must record cancellation when observed, including
before the scheduled time; checking only at dispatch could miss an intervening
change. At most 100 conditions may be armed per mailbox, with at most 1,000 retained
logical members in each baseline. Reconciliation loads metadata only.

Incomplete, ambiguous, limited or failed synchronization holds conditional
work. Provider last-success alone is insufficient: grouping failures are caught
separately by the worker. Dispatch requires explicit evidence of a successful
provider-and-grouping cycle that started after the schedule became due, current
matching folder revisions, complete grouping and bounded freshness. Gate-off
or missing evidence cannot authorize sending. Ordinary scheduled/manual sends
must not be starved by held conditional rows.

Use the established mailbox lock before touching condition/outbox rows, shared
with import/reconciliation/manual corrections. Check source, baseline, grants,
account and queued state under that fence, then atomically mark submitting.
Do not introduce outbox-to-mailbox lock inversion. Cancellation and dispatch
must compete through a single guarded transition; terminal cancelled,
submitting and unknown-delivery intents never become queued again.

The pure policy, durable `waiting` state, successful-cycle markers,
reconciliation/correction hooks, API and explicit composer control are now
implemented and covered by synthetic unit, database and browser tests. `waiting`
is distinct from ordinary `queued`, so older workers cannot dispatch conditional
intents. Evidence must be no more than 90 seconds old and tied to the current
stored encrypted-credential fingerprint. Rotation and poll attempts invalidate
proof; an in-flight obsolete credential cannot publish usable success evidence.
Gate-off and unresolved provider moves hold all conditional work in the mailbox:
a protected row retained during an uncertain move is not proof of presence.

The opt-in is off by default and available only on scheduled reply drafts.
Converting to a new message clears it. Exact retries preserve the original
schedule and condition revision. Explicit cancellation is idempotent and clears
waiting explanations. Resubmission always requires a new reviewed intent.
Waiting/Needs reply lifecycle views and cancelled-intent redraft UX remain W23
work; this checkpoint does not claim those flows complete.

Lifecycle views must describe facts. Waiting can mean an explicitly armed
follow-up; a cancelled or uncertain one needs review. “Needs reply” requires
an explicit user-set state or an equally clear operational definition, rather
than assuming a new message is a customer request. Do not automatically revive
closed conversations or equate classification with permission to send.

Independent design review identified the global-revision cancellation hazard,
logical-versus-provider source distinction, caught grouping failures, lock-order
risk, permanent cancellation requirement and unavoidable provider race. Tests
must cover all of these, including corrections that are later reversed,
restarts, grant revocation, source-copy replacement, stale/failed polls and
concurrent cancellation/submission. New replies lacking reliable threading
must be treated conservatively; no claim of exhaustive reply recognition.
