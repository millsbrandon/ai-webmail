# Current reviewed price selection

W25 disconnected owner-only evaluation. No route, draft UI, model, live-mail
processor or sender calls this adapter. A selected result is an inspected snapshot,
not permission to draft/send and not authorization that can be reused until expiry.
Current permissions and proofs must be checked again for each future consumer.

`readApprovalScopeHistory` establishes owner and explicit mailbox-read access,
then loads complete bounded metadata for one exact venue/audience/subject/unit/
currency/minor-unit/tax/quantity scope across default, event and override heads.
It uses two bounded record queries, validates original head identities and every
retained chain/count, and rejects missing ancestors or excessive counts. Nodes
contain conditions and history, never retained prices or source/private evidence.
Unknown input narrowing fields are rejected. Empty scopes are explicitly empty;
incomplete retained heads cannot masquerade as an empty scope.

`selectReviewedPolicy` retains the mailbox and permission locks in one transaction.
It obtains current calendar evidence, plans from metadata, and calls the current
approval reader only for applicable unsuperseded nodes. The reader checks source,
consent, authority, approval and exact calendar revision before fetching a price.
All applicable tiers must be current: an unavailable lower tier is not silently
ignored because a higher override exists. Matching event prices take precedence over defaults for the applicable trading
date;
an expressly reviewed date/occurrence override takes precedence over the event.
Conflicts and missing evidence require human review. Expired/revoked current
replacements never revive old prices.

After all awaited proofs, the adapter reads the database clock again, replans and
revalidates eligibility. A newly applicable node without a loaded current proof
requires review. A proof loaded before a later wait cannot be used after expiry.
Snapshot expiry is bounded by proofs, calendar freshness, declared validity, future
activation and the next trading cutoff. Schedule/timezone/cutoff handling remains
in the tested pure planner, including overnight and DST ambiguity rules.

The legacy `selectNoEventDefaultPolicy` now loads the same complete metadata. It
still produces only default selections on explicit no-event dates, and returns
review if an applicable conditional node exists. Independent review caught that
merely omitting conditional history would silently ignore a null-occurrence
override; approved and revoked null overrides now have regression coverage.

All monetary examples are hypothetical. The fake accepted-reply fixture explicitly
contains the ordinary $15 then unqualified $20 scenario and the separate ordinary
$15/event $20/expressly approved tonight-only $15 scenario. Integration tests prove
these choices through recorded source/consent/approval/calendar services, not by
hardcoding real venue policy. They also cover current-proof loss, missing values
and ancestors, same-content/unknown calendar replacements, exact scope isolation,
legacy null-override refusal and metadata-only reads. SQL logging captures query
text only. A real PostgreSQL wait loads two prices, blocks on the third proof,
crosses an earlier proof's expiry and requires final review. Cutoff activation of
a null override is tested deterministically; it is not claimed as a real DST wait.

No migration is added (local schema 67; production W23/48). The subsequent
[extraction preview](EXTRACTION_PREVIEW.md) provides bounded review-only lexical
hints from explicitly shared eligible synthetic evidence; persisted extraction
attempts and deduplication remain next within W25. Ambiguity remains pending review;
model costs, real-source ingestion, draft UI and live activation remain separately
gated. This checkpoint does not advance the tracker to W26/W27.
