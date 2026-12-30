# Disconnected learning authorization (W25)

This prerequisite is not called by any route, importer, scheduler or model.
An enabled synthetic configuration is not activation of live learning or AI.
Exact-context classification, full trusted snapshot assembly, candidate capture,
retention and policy promotion remain separate unfinished work.

`changeLearningPolicy` requires current organization-owner authority and an
explicit mailbox read grant. It atomically replaces the entire bounded mailbox
configuration with an immutable revision: enabled state, explicit learner and
reviewer IDs, allow/deny rules, expiry, actor, reason and request identity. Owner
status never implies mail access or learning permission. Learners need current
read grants; reviewers need current send grants. A human review action is not
itself permission to learn from that person's replies.

Rules use the existing contact/domain/all-customer contract, including explicit
subdomain selection, reviewer authority and individual expiry. UUIDs and domain
names are canonicalized; contact local-part case remains significant for allow
rules. Deny matching remains conservative in the pure eligibility evaluator.
A new full revision can deliberately remove a rule; old revisions remain history,
not competing active rules. Concurrent replacements fence on expected version.
An operation receipt binds exact actor/scope/request, requires current owner/read
access before replay and never restores its historical configuration.

Each list has a maximum of 100 entries and configuration JSON is bounded to
48 KiB before insertion (64 KiB database representation guard). Whole-set loading
never truncates away a deny. Configuration/rule expiry must be future at creation;
configuration lifetime is at most 90 days and no rule can outlive it. New policy
creation defaults to absent/disabled. A disabled configuration may explicitly
clear all learners, reviewers and rules.

At most 1,000 ordinary revisions are accepted per mailbox. At capacity, one final
disabled revision is reserved so history limits cannot trap learning on. This
terminal version 1,001 cannot be re-enabled or revised by this service. Existing
receipt retries do not reactivate it. Capacity expansion or history deletion is
not automatic and would need a separate reviewed migration/retention decision.

`loadLearningAuthorization` requires current mailbox access and an explicitly
listed learner. It holds mailbox/grant locks while reading one complete current
revision and current reviewer grants. Missing/disabled/expired/malformed state
fails closed; no historical policy fallback exists. Expired deny rules block the
snapshot instead of being filtered out. Revoked reviewer send access removes
that reviewer from allow authority while retaining all rules, including denies.

The returned `rulesComplete` describes this bounded policy only. It does not
assert complete classification, source, review or acknowledgement evidence.
It is not a durable permission token. Future candidate persistence must call this
loader inside the same transaction and retain locks/version fencing until the
candidate decision commits. Reusing a saved result after revocation is invalid.

The pure learning contract now accepts explicit `manual_reviewed` provenance
alongside known human/AI-assisted origins, but still requires exact review and
full SMTP acknowledgement, current source/category/rule/learning permissions and
privacy checks. `manual_reviewed` describes the observed action and preserves
unknown authorship; it must not be relabelled as `human`. Autonomous output and
unreviewed replies remain excluded. This is candidate eligibility, never factual
authority, automatic promotion or permission to send.

Synthetic tests cover owner without mailbox access, implicit-owner learning
denial, current learner/reviewer revocation, atomic concurrent replacements,
exact/conflicting receipts, historical replay after revocation, stale deny and
policy expiry without fallback, invalid/oversized rule sets, canonical UUIDs,
owner demotion during an actual lock wait, and terminal disable at capacity.
No UI, customer-data access, extraction, model call or live send is introduced.
