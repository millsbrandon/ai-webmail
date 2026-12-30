# Retained deterministic extraction records

W25 disconnected synchronous capture of review evidence. This adds durable
identity/result retention to the bounded lexical preview; it is not a queue,
model job, automatic learner, factual approval, draft or send integration.

Capture requires an exact current owner-shared candidate revision and preview
digest. Within the mailbox transaction, the service rechecks current owner/read
access and source proofs, regenerates the bounded preview, then stores one run
per organization/mailbox/intent/candidate revision/algorithm. Concurrent calls
and retries after a committed but lost response return the same run. There is
no caller-chosen capture operation key: the exact semantic identity is the key.
Timing fields are excluded from identity and output digests.

Retained metadata binds candidate version, assessment/event, fragment digest,
algorithm, preview/output digests, original creator/time/expiry, hint count and
scan completeness. Up to eight private rows hold exact ordinal/fingerprint/hint
payloads. Reads require the current exact source binding and both original and
current proof expiry **before fetching retained hints**, then verify complete
canonical output and recheck expiry after waits. Missing, extra or altered rows
fail closed; capture retry never repairs deleted output or extends original expiry.
Empty scans retain a zero-hint run, avoiding duplicate capture records.

Retained run identities are bounded to 100 per intent and 1,000 per mailbox, including
retained/withdrawn identities. Capture capacity never deletes history. Withdrawal
remains available at capacity and after source loss/expiry to a current owner with
explicit mailbox read access. It atomically deletes private hints and records a
terminal operation/hash/actor/reason/time on the retained run. Exact retries return
metadata only; altered requests or cross-run operation reuse fail. The terminal
identity prevents recapture of that same candidate-and-algorithm run. Withdrawal
does not withdraw source sharing, approve/revoke policy facts, or impose a blanket
ban on explicit future algorithm-version captures.

Source references are logical rather than cascading foreign keys, so source
retention cannot erase the terminal barrier. Mailbox destruction still cascades
run/hint records. Unsupported older algorithms cannot be read using new rules or
silently repaired; a new algorithm requires its own explicit current preview and
capture under the same authorization and capacity limits. No historical backfill
or retention policy is activated here.

Durable capture deduplication does not eliminate every lexical scan. Current reads
and retries intentionally regenerate the tiny preview to validate exact bindings;
there are no model/provider calls. `scanComplete` still means only a nontruncated
lexical scan, never complete facts. All retained hints remain review-only,
zero-confidence and nonpromotable without separate explicit interpretation and
source/authority/approval workflows.

Migration 0067 adds scoped run/hint tables and was reviewed before local application.
Fresh local migration validation covers all 68 migrations; production remains
W23/48. Synthetic tests cover concurrent captures, response-loss retry, corrupted/
missing/extra output, source replacement/withdrawal, zero-hint runs, unsupported
algorithms, capacity withdrawal, operation conflicts and concurrent terminal
barriers. Real PostgreSQL waits verify whole-capture rollback when proof expiry
crosses insertion, and no retained-hint query when original expiry crosses a source
permission wait despite current source proofs remaining valid.

Terminal per-hint [dismissal review](EXTRACTION_DISMISSAL.md) now suppresses visible
hints while preserving canonical integrity and an independent deletion barrier.
Next: explicit proposal linkage with immutable provenance and current-proof checks. Scheduling, automatic
promotion, live source ingestion, models/budgets and draft UI remain separate work.
