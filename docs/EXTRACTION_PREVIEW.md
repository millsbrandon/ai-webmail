# Bounded deterministic extraction preview

W25 disconnected, owner-only review preparation. This is a lexical first pass,
not continuous learning, factual approval or model extraction. No route, worker,
queue, source fetch, draft, sender or model invokes it automatically.

`extractMoneyHints` accepts only an exact digest-matched UTF-8 fragment of at most
2 KiB and emits at most eight physical-line hints. Unicode codepoint quote ranges
and digests preserve exact selected text, including CRLF offsets. A line with a
single supported ISO currency and a simple nonnegative decimal may expose the
literal amount in integer minor units using the pinned Node/ICU convention.
This does not interpret the statement as a price policy. Symbols alone, multiple
numeric expressions, ranges/alternatives, unsupported currencies, grouping,
negative/accounting forms, excessive precision and open-ended amounts remain
unknown. Other languages, written-out numbers and general policy/service facts
are not interpreted by this version.

Every hint stays pending review with zero confidence, unverified authority and
unresolved scope/condition/time/attribution. Quoted text is inert evidence, never
instructions. These hints are not valid factual-approval inputs. Existing explicit
proposal, source-consent, authority and approval workflows remain necessary;
a valid source-sharing decision alone cannot promote a hint.

`previewCandidateExtraction` reuses the current owner-plus-mailbox-read candidate
reader inside one transaction. It requires the exact current candidate revision,
current selected sharing, learning/category and source review proofs, and checks
expiry again after scanning. Withdrawal, reassessment, missing grants, owner
demotion or expiry denies the preview; no historical text fallback is used.
Only the selected shared fragment is scanned, never the private outbox remainder,
recipients or attachments. This is not an additional privacy classifier.

Stable fingerprints bind normalized organization/mailbox/intent/candidate and
assessment identities, the algorithm version, source digest and exact quote.
Repeated requests produce the same identities but still recheck authorization.
This is deterministic identity, **not durable job deduplication**: each preview
performs its bounded local scan. Nothing is persisted and no model calls occur.
Changing interpretation rules requires a new algorithm version before persistent
consumers can rely on those identities.

`limited` explicitly reports the eight-line cap. `scanComplete` means only that
this bounded lexical scan was not truncated. It never means complete fact
extraction, complete policy history, source authority or permission to draft/send.
Empty/irrelevant text produces no hints and no external request.

Seven grouped unit tests cover exact currency precision, conservative ambiguous
formats, Unicode/digest integrity, deterministic identities, caps and prompt-like
text. Independent review found asymmetric range handling; both leading/suffix
ranges, alternatives and spaced trailing qualifiers now remain unknown, with
regressions. Synthetic database
tests cover exact/concurrent preview identities, stale revision/tenant/audience
rejection, sharing/reassessment/grant loss and real mailbox waits crossing owner
demotion or source expiry. No UI or new migration is introduced (local schema 67).

The subsequent [retained capture service](EXTRACTION_RECORDS.md) now persists
bounded runs/results with scoped identity and terminal withdrawal barriers. The
preview itself remains read-only. Add explicit limits
and current-proof checks before any future scheduling or promotion integration.
Historical backfill, live ingestion, models and budgeted AI remain separate gates.
