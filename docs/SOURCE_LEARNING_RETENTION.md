# Source learning retention

The W25 source-learning block is a terminal eligibility decision for one
organization, mailbox and original reviewed intent. Its explicit command is
`{ intentId, operationId, confirmPermanentBlock: true }`. A current mailbox
reader must be the original sender identified by the manual review proof or,
if the proof has been deleted, consistent retained structured-consent
heads. Conflicting or missing identity evidence denies the request. Owner status
alone cannot act on another sender's behalf. The caller does not need a current
learning grant or unexpired source proof.

The service serializes under the mailbox lock, rechecks the read grant and
stores one permanent scoped block with its operation ID, original sender and
database time. The block survives deletion of the source and consent proof,
and exact retries under current access return the same metadata. Unknown
sources, altered operations and cross-scope operation reuse fail closed.
There is no arbitrary text input, restore operation or expiry deadline.
Supported retention preserves this row until mailbox destruction.

After blocking, both sender and owner shared-fragment reads, privacy assessment
writes and their content-bearing receipt replay, candidate capture and structured
consent grants/reads fail before loading private derived source content. The
terminal block supersedes the source-privacy withdrawal operation; existing
source-consent, proposal, extraction and factual approval withdrawal operations
remain available under their own authorization. Historical metadata-only
receipts cannot make evidence eligible again. Extraction, proposal and current
factual approval reads inherit denial, and affected applicable policy histories
require review rather than fallback to older prices. Observation and manual
send-proof recording remain separate activities.

The response explicitly reports `blocked: true, erased: false`. Payload erasure
is unimplemented. The next retention work inventories all historical derived
source assessments, candidate payloads, extraction hints, linked and manual
proposals, approval values and potentially quoted free-text reasons by exact
scope. It must retain minimal evidence identity, receipt and policy ancestry
while removing selected private payloads. Parent deletion is unsafe where it
cascades through capture receipts and revision history. A bounded transactional
purge must preserve permanent unavailability, verify affected counts and avoid
changing unrelated successor facts. No guessed retention deadlines, automatic
deletion, provider-message changes or backup/export erasure are implied.

Migration 0070 adds a scoped sender block table independently of source/proof
rows. Local schema 71, production W23/48. A prior reader does not enforce the
new barrier, so rollback requires restored isolated synthetic database and
code together. No deployment, model or live/provider action is authorized by
this checkpoint.
