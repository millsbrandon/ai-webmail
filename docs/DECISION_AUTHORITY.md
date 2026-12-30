# Scoped decision authority (W25, disconnected foundation)

Absent, disabled, expired or terminal delegation grants no price-approval authority.
A current organization owner with explicit mailbox read access can administer an
immutable configuration. Administration is separate from being an approver: the
owner must also appear in the configuration's explicit approver set. Permitted
source reviewers are a separate set and never confer owner access to private mail.

Delegation matches exact organization/mailbox plus venue, audience, subject, unit,
currency, minor-unit convention, tax treatment, minimum quantity and condition
kind (default/event/override). There are no wildcards. Configuration also records
an explicit timezone/cutoff, expiry, actor and reason. These are business delegation
assertions, not independent verification that the source statement is true or that
all venue/event facts are correct.

Currency conventions use the pinned Node/ICU runtime's supported currency list and
default decimal digits. Unknown currencies and mismatched/null conventions fail
closed. The policy selector includes tax, quantity and decimal convention in price
identity and returns them with a selected price; materially different bases cannot
overwrite or silently mix. A future runtime convention change must not reinterpret
an old configuration silently: loading an incompatible configuration fails closed.

Changes require current owner/read access before exact receipt replay. Every scope
has latest-only immutable versions; no fallback follows disable, expiry or a new
configuration. Ordinary limits are 100 revisions/scope and 1,000/mailbox. Each
existing scope reserves one terminal disable at capacity. Disabling needs only the
known scope digest/version and current administrative access, so expired source
permissions or configuration do not trap delegation on. Terminal configurations
cannot be re-enabled. Receipts return identifiers, not fresh approval permission.

Loading rechecks current owner/read, explicit approver membership, the explicit
source reviewer, and that source's current learning/read/reviewer permissions.
It combines delegation, learning-policy and rule expiries. The result is only an
internal current delegation check. Future approval/selection must invoke it inside
the same transaction, retain locks and bind the returned current identities; it is
not a transferable permission token or a complete candidate eligibility snapshot.

Future approval additionally requires exact current candidate/proposal evidence,
recipient-rule authorization, explicit interpretation and applicability review,
verified venue/timezone/cutoff and currency conventions, resolved event/validity
conditions, current source sharing, exact qualifiers and expected fact history.
Source quotations, one-off offers, estimates, ranges, unknowns and unresolved times
remain pending. Different authority configurations cannot silently override a
trusted venue calendar or widen an occurrence into a whole trading date. An
applicable price losing source/authority must require review, not fall through to
a cheaper price. No facts, approvals, promotion, model work, live learning or send
runtime are enabled by this configuration foundation.

Synthetic tests cover owner administration without approval permission, exact scope
variants, source learning/send removal, actual owner/mailbox/source revocation
while requests wait, expired/disabled histories and old receipts, both capacities,
and an actual INSERT wait crossing expiry. The wait fixture uses isolated foreign
key parents and clears PostgreSQL's statistics snapshot before asserting the blocked
statement, so it tests final storage-time expiry rather than only initial expiry.
