# Disconnected manual knowledge foundation

W25 is in progress under tracker decision D022. This increment is a domain
service and database contract exercised with synthetic fixtures. It has no web
route, user interface, worker registration, mail ingestion, URL fetcher, model
adapter or automatic send path. It does not activate knowledge on the live app.

## Authority and lifecycle

An active organization owner must also have explicit mailbox read access to
create, revise, approve or revoke a source. Owner status alone grants no content
access. Every mutation obtains the mailbox lock and rechecks account, membership
and owner authority before receipt replay or state change. Normal authorized
readers can retrieve approved text; this does not grant write or send authority.

Sources are mailbox-scoped FAQ or template records. A candidate contains plain
text title/body, a manually supplied evidence description, author, UTC validity
interval and creation time. This description is not independently verified
external evidence. Creating/revising never publishes text. Explicit approval
selects one revision and records approver, decision time, reason and expiry,
limited to 90 days from the database clock. A newer candidate leaves the prior
approved revision selected until another explicit approval. Approving a prior
revision is an attributable rollback decision, not a rewrite of history.

Only the current selected revision is retrieved while its source is active,
its approval is fresh and its validity interval includes the database time.
Expired or future current selections do not fall back to historical facts.
Revocation is terminal for that source. An exact retry returns its original
receipt without reactivating it; current access is checked first. Revisions and
operation history remain across normal changes/revocation. Deleting a mailbox
or source cascades this foundation's records; retention/export/deletion policy
is unfinished and must be resolved before live ingestion.

A scoped foreign key prevents selecting a revision from another source/mailbox.
Expected versions serialize concurrent decisions. Operation IDs bind canonical
request hash, actor and scope; changed payloads conflict. Receipts preserve
approval expiry as well as revision, reason and resulting version. These are
application-managed records, not a tamper-proof audit archive against privileged
SQL access. No network or model service is invoked.

## Bounds and retrieval

Limits count retained history: 1,000 sources/mailbox and 1,000 revisions/source.
Capacity rejects the whole change without silently deleting history. Title is
400 UTF-8 bytes, body 16 KiB and evidence/reason 1,000 bytes each. The initial
search accepts at most 200 UTF-8 bytes/12 distinct whitespace-separated terms.
Each term must occur literally in title/body, case-insensitively; SQL wildcard
characters are ordinary text. Empty search lists current approved sources.

Results are ordered by stable source ID, limited to ten with a `limited` flag
when more match. There is no relevance score or automatic precedence between
separate sources. Consumers must not treat truncated results or multiple
conflicting sources as an authoritative answer. Rich content, semantic matching,
structured facts/event conditions and review UI are separate increments.

## Validation and migration

Tests cover unpublished candidates, same-source revision replacement, explicit
rollback, expiry/future validity without fallback, revocation/retry, cross-scope
and owner-without-grant denial, wrong-source database FK rejection, concurrency,
receipt expiry, literal search and truncation, capacity/atomicity and permission
loss while a mutation waits for the mailbox lock. The latter waits for an actual
PostgreSQL lock before removing owner role or mailbox membership. The synthetic
suite intercepts fetch and records zero network calls.

Migrations 0048/0049 are a single disconnected foundation release. Do not deploy
0048 alone and populate approvals before 0049: the latter adds approval evidence
and its paired constraints without a historical backfill. Fresh and upgraded
isolated databases have all 50 migrations. An earlier web/worker ignores these
new tables; retain the additive schema on rollback. Production remains the
qualified W23 release with 48 migrations until a separately recorded deployment.

Independent final source review found no remaining blocker after the scoped FK,
expiry-history and permission-race improvements. Full regression/build results
are recorded in the tracker at the published checkpoint. No new UI/screenshot
claim applies to this domain-only increment.

## Remaining W25 and K01–K04 work

This foundation alone is not continuous learning. Subsequent disconnected W25
checkpoints now provide persisted evidence observations, exact human-review and
accepted-send provenance, scoped learning/category decisions, selected-source
sharing/consent, candidate capture, typed proposals, explicit decision authority,
calendar attestations and recorded default/conditional approvals. The
[reviewed selection adapter](REVIEWED_SELECTION.md) evaluates complete current
histories with venue-time conditions and post-wait proof checks. These modules
are tested with synthetic evidence and are not connected to live ingestion,
mail sending, models or a review UI.

The subsequent [bounded extraction preview](EXTRACTION_PREVIEW.md) supplies
review-only lexical money hints with stable scoped identities. It does not
persist jobs/results or automatically promote facts. The subsequent
[retained capture service](EXTRACTION_RECORDS.md) adds synchronous durable
run/result deduplication and withdrawal barriers; it is not a model queue.

The [dismissal review](EXTRACTION_DISMISSAL.md) and
[explicit extraction origins](EXTRACTION_ORIGINS.md) now preserve terminal
review decisions, bind human interpretations to exact retained hints, and
propagate revoked evidence into current approval/selection eligibility.

The [terminal source retention barrier](SOURCE_LEARNING_RETENTION.md) now blocks
source eligibility, and its bounded attributable-payload erasure preserves
source and policy ancestry. Remaining W25/K01 work includes configured promotion
workflow integration beyond recorded factual approvals and operational retention.
Sender-scoped [historical backfill](HISTORICAL_BACKFILL.md) provides a bounded
current preview and explicit single-source capture without historical sends. Real URL ingestion requires approved sources and SSRF/
freshness controls. K03/K04 budget/conversation/category integration and W27
source/draft UI remain later gated work. Actual owner review, G5 exit, AI
feasibility and notification activation remain open. The tracker retains W25 as
the sole active task; no completed-scope claim follows from these foundations.
