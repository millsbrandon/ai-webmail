# Manual review and acknowledgement proofs (W25 in progress)

This W25 prerequisite remains disconnected. No existing manual send route,
worker or provider adapter is wired to new proof capture yet. Legacy outbox
records remain proofless; a sent-like status cannot be retrospectively upgraded.

The implementation sequence is three distinct durable records:

1. A new manual-review proof is inserted in the same transaction as the newly
   reviewed intent. It binds actor/session identifiers (never tokens), current
   configured sender and a versioned fingerprint of final recipients, subject,
   body, reply context and attachment-byte identities. `manual_reviewed` describes
   the action; it does not claim the text was authored by a human. The existing
   saved-draft version/lease checks must remain authoritative at integration.
2. A fresh submission attempt binds that review and exact sender/content before
   transport. It must be part of the existing claim transaction, preserve undo,
   schedule/conditional gates and current grants, and never treat replay of an
   attempt record as permission to invoke SMTP again. Structured review identity
   and generated MIME-byte identity are separate facts.
3. An acknowledgement proof comes only from internal adapter evidence for that
   prepared attempt. The reliable hook is immediately after `smtp.sendMail()`
   resolves, before Sent-folder reconciliation. Record the local time that the
   adapter observed the acknowledgement, not a claimed provider delivery time.
   Validate accepted/rejected subsets against the complete requested envelope,
   including duplicates, overlap, omissions and unexpected addresses. Empty
   rejection alone is not proof of full acceptance.

An already-observed acknowledgement may be recorded after the user's permission
is revoked: it documents a past operation, not authority to submit another one.
Session expiry/deletion must not cascade away the review record. Exact retries
preserve original evidence. Partial or ambiguous outcomes cannot become shared
knowledge candidates under the current eligibility contract.

If proof persistence fails after SMTP acknowledgement, preserve the independent
send outcome and mark learning proof unavailable. Never requeue or retry SMTP
because evidence storage failed. Sent-copy failure can coexist with valid
acceptance evidence. New proof helpers must remain unreachable from normal web
and worker paths until their integration is independently reviewed.

Independent design review identified the acknowledgement hook and required
atomic new-intent review capture, immutable submission identity, exact envelope
coverage, original timestamps, late evidence recording and retention without
session-token storage. Planned tests cover changed content/sender, concurrent
review retries, wrong scope/attempt, full/partial acknowledgements, malformed
subsets, acknowledgement followed by Sent failure, proof-persistence failure,
late evidence after revocation and legacy rows remaining proofless. Submission
attempt and acknowledgement capture remain planned; their tests are not claimed
complete.

## Implemented disconnected manual-intent constructor

`createManuallyReviewedIntent` owns the actual outbox insertion and review-proof
insertion in one transaction. It supports immediate manual intents only and is
not called by existing routes/workers. Current send grant and active same-user
session precede receipt replay. The helper copies the reviewed request before
awaiting authorization, derives attachment hashes from validated decoded bytes,
and binds current configured mailbox sender, final recipients/content and reply
headers (including headers whose logical source is unknown). Unknown logical
context still cannot qualify for learning.

Successful INSERT RETURNING, rather than row transaction identifiers or creation
timestamps, establishes that this call created the intent. Existing proofless
rows return conflict, even when inserted after the transaction began and updated
within it. Exact proof retries preserve original evidence and never recreate a
deleted intent. A different payload, sender, actor, session or scope does not
renew a proof. Replay is evidence retrieval, never permission to submit SMTP.

After a successful insertion, database time is checked again against both session
expiry limits. Expiry throws and rolls back the new intent; returning an error
inside the transaction would leave an orphan queued row. The same post-wait time
starts the new intent's undo window and records review time. Concurrent retries
do not refresh either timestamp. The current proof lifetime is 90 days; this is
not a retention/deletion policy or permission to bypass current send checks.

Session tokens and message bodies are not stored in the proof. Session/source
cleanup preserves it; mailbox deletion cascades. User deletion is restricted by
reviewer provenance. Service operations append/replay, but privileged SQL is not
tamper-proof. No source history is upgraded retrospectively.

Synthetic database coverage includes concurrent identical/different intents,
changed bytes/sender/content, reply headers with unknown logical context, old and
submitting rows, the insert/update counterexample, outer rollback, grant removal,
session revocation/deletion, source deletion, expiry during an actual conflicting
insert wait, and post-wait undo timestamps. Independent review identified the
insert-ownership and timing issues; tests reproduce those paths.

Before integration, the trusted caller must retain saved-draft version/lease,
reply-source scope/provenance, scheduling/conditional and CSRF checks. The worker
must retain its existing claim, undo, current grant and ambiguous-send behavior.
This constructor alone does not establish human authorship, SMTP acceptance,
customer delivery, classification, learning permission or policy authority.
