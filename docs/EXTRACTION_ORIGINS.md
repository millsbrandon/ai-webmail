# Reviewed extraction-to-proposal provenance

W25 adds explicit human interpretation of retained deterministic extraction hints.
The existing proposal command accepts an optional `extraction` object with
`runId`, `hintFingerprint` and `confirmInterpretation: true`. The command
requires current owner status and explicit mailbox read access. The current
candidate revision, extraction run, undismissed hint and exact quote range,
digest and text must all match. The human supplies the interpretation, including
amount, scope and qualifiers. The result remains a pending proposal subject to
separate source consent, authority and factual approval.

Manual commands preserve their existing serialization and receipt identity when
the extraction object is absent. Linked revisions require the same origin every
time. Existing manual proposals cannot acquire extraction provenance, and several
proposals may interpret the same line. Withdrawal remains source-independent
with current owner/read access and intact proposal history.

Migration 0069 adds an independent retained origin and paired run/fingerprint
markers on every linked proposal revision. The origin records original review
identity and the latest revision ID, version and disposition. The immutable
source binding and transactional latest head prevent lost origin records from
downgrading a linked revision to manual, lost history from restarting at version
zero, or deletion of the latest pending/withdrawn revision from exposing an
older proposal. The origin persists after source-related proposal retention.
New retained origins are bounded to 1,000 per mailbox; existing revision caps
remain. Mailbox destruction cascades origins. Retention of these provenance
records is mandatory for the supported workflow.

The reader selects revision metadata before verifying retained origin, current
extraction visibility and current candidate proof. It retrieves the stored private
proposal only when these checks succeed. The result's expiry is the earlier of
candidate and run expiry, and final clock checks follow private reads or writes
including the head update. Dismissal or run withdrawal invalidates every linked
proposal and the approvals that depend on it; the policy selector requests human
review if an applicable proof becomes unavailable. Historical receipts return
only operation metadata.

Synthetic fixtures exercise parser compatibility, quote binding, explicit
confirmation, manual/linked isolation, multiple proposals per hint, source and
history loss, terminal dismissal and withdrawal, and current approval/selection
invalidation. The integration fixtures separate their synthetic scenarios by
cleaning up test-owned rows after terminal withdrawal checks; this is test
teardown, never an application retention path.

Local schema 70. Production remains at the previously qualified W23 checkpoint.
This work has no route, automatic promotion, scheduling, provider or model
activation. Rollback requires synthetic database restoration to the prior
checkpoint because older readers lack the provenance checks. Next steps remain
retention/backfill contracts, broader approved source ingestion, promotion
review integration and later gated draft/model workflows.
