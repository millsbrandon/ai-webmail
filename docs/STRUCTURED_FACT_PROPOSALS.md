# Structured fact proposals (W25, disconnected foundation)

A selected reply fragment is evidence, not an approved policy. This increment
lets a current owner with explicit mailbox read access record a bounded manual
extraction proposal against an exact current shared candidate revision. The
proposal must quote an exact Unicode-codepoint range inside that shared fragment;
its digest and text are derived and verified by the service. The private remainder
of the original reply, recipients and attachments are not exposed.

Every proposal remains `pending_review`. Authority, interpretation and applicability
scope are explicitly unverified, even if the proposer is an owner or chooses
confidence 1. The content schema cannot store an approved state. Mail text claiming
administrator authority or requesting a tool/model action remains inert quoted
text. Source authorship stays unknown; the manual reviewer, accepted-send timestamp,
proposer and proposal time remain separate provenance.

The proposal represents subject, venue, audience, unit, category, exact money,
money ranges, text or unknown value, tax treatment, minimum quantity, conditions,
validity, venue timezone, trading cutoff, attribution, statement kind and extraction
confidence. Money is bounded integer minor units; a range never becomes its lower
endpoint. Three-letter currency syntax is not verification of the venue's actual
currency. Venue/audience identifiers are asserted scope, not approved configuration.

General policies, event exceptions, temporary overrides, quotations, estimates,
one-off offers and uncertain statements remain distinct. A quotation or individual
offer cannot become a default merely by being captured. “Tonight” remains unresolved,
even if a reference timestamp and timezone are supplied; ambiguous/repeated DST and
overnight trading decisions must later use the existing policy/calendar contract.
No event occurrence or reference date is inferred from receipt time. Absolute UTC
intervals are structurally validated, not proof of applicable venue/event policy.
The pure price selector now requires audience in its scope as well as venue,
subject, unit, currency and mailbox; mixed public/staff price sets fail closed.

Immutable proposal revisions use expected-version fences and exact operation
receipts. Receipts expose identifiers only and do not restore content visibility.
Current owner/mailbox access precedes replay. Updating the source candidate requires
an explicit newly quoted proposal revision; changing the intended source intent
of an existing proposal is rejected. Owner reads recheck the exact current candidate,
sharing and quote, and never fall back to stale source content. Withdrawal remains
available after source visibility or learning permission is lost, provided the owner
still has mailbox read access. Ordinary limits of 100 revisions/proposal and 1,000
/mailbox reserve one terminal withdrawal per existing proposal.

Proposal storage and final database-time expiry checks share the candidate's locked
transaction. A storage wait crossing expiry rolls back the proposal completely.
Retention deletes cascade only to revisions derived from the deleted candidate;
removing older evidence preserves a newer valid proposal. Removing current evidence
cannot reveal stale withdrawn content. These records are immutable through services,
not protected against privileged SQL edits.

No automatic extraction, model request, approval, promotion, supersession, policy
adoption or runtime learning is enabled. Future approval must establish decision
authority, verify interpretation/scope/conditions/currency/time, fence the exact
proposal and policy state, preserve history, and recheck source visibility. The
conservative default is continued dependence on revocable sharing; permanent
independent adoption must never happen silently. Tests and review evidence are
recorded in the work tracker.
