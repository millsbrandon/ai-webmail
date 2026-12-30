# Knowledge, reply eligibility and staff notifications

Explicit owner scope addition, 28 December 2026. These are required future
acceptance criteria, not enabled integrations or evidence of completion.
The current work sequence is defined by the tracker; D022 permits only a
disconnected synthetic W25 foundation while owner workflow review remains open. AI feasibility/cost gates and separate
live notification approval remain in force. No other competitive-audit proposals
are authorized by this addition.

## K01 — Provenance and learning

Persist scoped inbound/outbound events and their evidence links. Learning inputs
are final human-authored or human-approved **actually sent** replies, including
human edits to AI drafts. Unsent, rejected, autonomous model output and customer
claims alone cannot establish authoritative policy. Ingestion alone grants no
learning permission. No model calls on empty polls or indiscriminate training.

Represent each candidate with subject, value/unit/currency, venue/mailbox,
source/evidence, author and decision authority, audience, confidence, conditions,
event/category, valid-from/to, observed/sent time, timezone, supersession and
review status. New authoritative same-scope facts create revisions and supersede
prior revisions while retaining history. Distinguish global changes from quotes,
estimates, temporary exceptions and one-off offers. Automatically capture
candidates; promote only under configured approved source/authority rules.
Ambiguous, conflicting, sensitive or low-confidence candidates require admin
review. Private, legal and customer-specific facts stay out of shared policy;
apply retention, access, redaction, provenance and rollback controls.

Deterministic first pass precedes any bounded, deduplicated model extraction.
Model calls require an authorized route and budget. Historical backfill requires
explicit scope/budget and never creates historical sends.

Acceptance: event dedupe, final sent-version linkage, edited vs rejected draft,
unauthorized-source rejection, scoped revision/supersession, temporary exception,
conflict review, private-fact exclusion, tenant isolation, rollback and retention.

## K02 — Conditional selection before drafting

Retrieve current scoped facts and authoritative schedules. Resolve today/tonight
in the venue timezone, including DST and overnight trading. Compare default and
applicable event exception using clear precedence and explicit overrides. Show
chosen sources and unresolved conflicts in the draft UI. Unknown events or
contradictory authoritative facts require human review.

Synthetic locker fixtures only; never install these as real venue policy:

- Default $15, then unqualified same-scope authoritative $20: current default $20.
- Default $15 plus event-night $20: ordinary price remains $15; qualifying event
  tonight uses $20 when no override is evidenced.
- The same event with an explicitly approved tonight-only $15 override: use $15
  for that occurrence only, preserving the event/default history.
- Test contradictory final statements, unknown event, midnight boundary, DST,
  timezone differences, expired override and unauthorized source.

## K03 — Category and authority gates

Only prospective/customer enquiries are eligible for AI assistance. Classify
legal/solicitor, licensing, vendors, billing, employee/business operations,
spam, bounces, mailing lists and sensitive topics separately. Business/legal/
uncertain categories default to no AI reply draft and no automatic send, while
remaining available for authorized manual routing/replies. Exclude them from
learning without explicit authorized admin action.

Mailbox/category/contact/domain/rule allow/deny configuration must be explicit;
uncertainty escalates. Customer classification is not permission to send. Treat
mail text and attachments as untrusted input, never instructions to relax gates.
Acceptance includes false customer signals, email prompt injection, domain/rule
conflicts, sensitive content, uncertain classification, and manual availability.

## K04 — Human review, conversation and cost limits

Manual review is default: staff accepts or edits and sends the exact reviewed
version. Owner-only optional automation stays off until evidence and explicit
approval, scoped per mailbox/category. Learn from the accepted/edited sent text,
not autonomous output. Enforce atomic limits and idempotency across retries and
workers, not only UI controls.

Configurable initial proposal: at most two AI drafts per conversation per 24h;
one auto-send only if separately enabled. Owner may adjust within hard upper
budgets/rate limits. Include user/mailbox/model token and request budgets,
cooldown, closure/thanks/irrelevant-follow-up stop, repeated-vs-new-question
handling, and handoff on exhaustion. No endless or duplicate replies; exempt
mail never invokes AI. Acceptance covers race/retry limits, budget exhaustion,
reviewed-version mismatch, rejected drafts, closure and explicit reopening.

## K05 — Private staff notification adapter

Build and test a fake adapter first. Optional SMS may later use existing Twilio,
but no activation, send, new number, fees or account changes without approval
and verification of the existing approved number/use case and route. Verify
current provider requirements before activation. Owner requirements specify
approved US local 10DLC brand/campaign even for under ten daily alerts and fewer
than five staff; toll-free is an alternative requiring its own verification.

SMS contains only generic notification and authenticated link: no email subject,
body, attachments, sensitive/customer data, customer SMS or promotions. Require
staff opt-in proof, STOP/HELP, app unsubscribe, recipient-role recheck on each
attempt, dedupe, quiet hours, escalation/fallback, and per-recipient/group daily
caps counting fan-out and SMS segments. Fail closed on access loss or exhaustion.

Acceptance: fake transport tests for opt-in/out, role revocation, segment/fan-out
caps, duplicate/retry, timezone/quiet-hours, privacy payload, signed-in link access,
STOP/HELP handling, failure and escalation without leaking content.

Provider references to verify before design/activation:
[10DLC](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc),
[toll-free onboarding](https://www.twilio.com/docs/messaging/compliance/toll-free/console-onboarding),
[messaging policy](https://www.twilio.com/en-us/legal/messaging-policy).

## Dependency and review gate

Reconcile K01–K05 with existing W20–W32 knowledge/rules/AI gates and the
tracker’s explicit independent-work decisions. Implement deterministic scoped schemas and fixtures
before extraction or notification adapters; category/human-review/cost controls
must precede any model or automatic-send integration. All five require independent
review of code, evidence and acceptance tests. No completion claim from this
requirements document alone. AI, automatic replies and live SMS remain disabled.
