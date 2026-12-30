# Terminal extraction hint review

W25 disconnected review service; no route, worker scheduling, model call or
production activation. `dismissExtractionHint` records one terminal review decision
per retained run/fingerprint. The command requires exact run/operation identifiers,
fingerprint and bounded reason. It requires current organization owner status and
explicit mailbox read access, serialized under the same mailbox lock as capture,
read and whole-run withdrawal.

Dismissal does not require current source eligibility. Expiry or source retention
cannot prevent revocation while the original scoped hint identity remains. The
service loads ordinal/fingerprint metadata only, never source text or hint payload,
and refuses unknown identities or incomplete retained membership. One decision per
original hint limits each run to at most eight decisions. A unique operation receipt
rejects altered retries and cross-run reuse. Exact retry returns metadata after
current access checks, even after whole-run withdrawal or run retention.

The run carries an independent monotonic dismissal count. Reads compare this with
the bounded retained decision set and validate every fingerprint against the exact
current regenerated preview. Deleted, extra or foreign dismissal metadata denies
visibility before retained output fetch. A database-time expiry check follows this
metadata query and precedes private hint loading, including after lock waits.
Canonical integrity still checks the entire retained output before filtering it.
The response returns only nondismissed `hints`, separate `dismissedFingerprints`,
`originalHintCount` and the original `scanComplete`. An empty visible result can
therefore mean all hints were dismissed, rather than that extraction found nothing.

Dismissal suppresses review visibility; it is not payload erasure. The canonical
private payload remains until whole-run withdrawal deletes all hints. Dismissal
receipts and count remain; capture retries neither clear them nor recreate output.
There is no restore endpoint. Whole-run withdrawal prevents new hint dismissals
from recreating content. Mailbox destruction cascades scoped review records;
source/hint deletion does not cascade dismissal receipts. Run deletion is not a
supported retention action: retained heads must remain until mailbox destruction.
If a head is nevertheless lost, receipts remain available for audit recovery and
an orphan-receipt check blocks all captures in that mailbox until head integrity
is restored. Capture cannot assign a fresh run ID to revive dismissed output.
This fail-closed quarantine is not an automatic retention/repair workflow.

Migration 0068 adds the dismissal table and zero-default count, preserving existing
run identity and output digests. It was independently reviewed before local
application. There are 69 local migrations; live remains W23/48. Rollback is to the
prior local checkpoint only with synthetic database restoration: older readers do
not understand dismissal visibility and must not be activated against these review
decisions. No production migration is authorized by this checkpoint.

Next is explicit extraction-to-proposal interpretation. That linkage must store a
permanent origin discriminator on every linked revision independently of the
origin lookup, so deletion cannot downgrade a linked proposal into a manual one.
Origin and first revision must be atomic; later revisions cannot omit/switch it,
manual proposals cannot acquire it, and missing history cannot restart. Current
source/run/dismissal proofs and exact hint quote must precede private proposal
fetches, and downstream approval/selection must inherit invalidation. Those
integrations are not implemented or claimed by this dismissal checkpoint.
