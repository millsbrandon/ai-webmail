# Disconnected conditional policy selection

This pure W25/K02 component evaluates synthetic structured facts and a supplied
schedule. It is not connected to stored FAQ text, real mail, ingestion, a model,
a draft UI or sending. It accepts trusted complete repository records; it is
not a runtime authorization boundary or proof that a source is authoritative.
Future callers must obtain current grants and approved source/authority records
independently of customer text. Do not feed it a truncated retrieval result and
claim `historyComplete` or `eligibilityComplete`.

## Selection contract

The requested organization, mailbox, venue, audience, subject, unit, currency,
minor-unit convention, tax treatment and minimum quantity must match all history
nodes. Values are nonnegative safe integers in the selected currency's minor
units; no floating-point comparison or implicit currency/unit conversion occurs.

Inputs separate immutable `PolicyHistoryNode` metadata from `PolicyEligibility`.
Historical nodes contain only scoped identity, declaration time, declared validity,
condition and supersession. They cannot contain amounts, quotes or source/private
provenance. Currently eligible entries hold the price and current source/evidence/
approval/authority proof; an unavailable entry contains only its node ID and a
bounded reason. Current proof must match the historical declaration time and
have confidence at least 0.95, an authorized authority and unexpired `eligibleUntil`.
That lifetime must be the minimum current approval/authority/source-consent expiry,
not the immutable policy `validUntil`.

`planPolicyHistory` identifies applicable nodes using metadata only. Repository
callers can then avoid loading irrelevant or withheld historical prices. A plan is
not permission or a reusable eligibility snapshot. The caller must retain one
consistent database snapshot and relevant locks through planning, current eligibility
loading and final selection. `selectPolicy` recomputes applicability and checks all
applicable unsuperseded nodes; it never trusts a supplied prior plan.

Both completeness assertions are required for final selection. `eligibilityComplete`
permits omitted irrelevant ancestors/future/past-exception values; a missing
applicable entry always requires review. The repository must preserve full bounded
ancestry even when a historical source or authority is no longer accessible.

Resolve explicit revision chains within the same condition before comparing
conditions. Missing predecessors, cycles, branches, backwards effective dates
and cross-condition supersession require review. A future successor does not
replace the current fact early. An effective replacement prevents resurrection
of its predecessor even after the replacement expires or is revoked.

Applicable priority is explicit occurrence/date override, then matching event,
then default. Contradictory current facts within any applicable tier require
review. Corroborating equal values preserve all selected source/evidence IDs.
A current applicable fact with expired approval or revoked status requires review,
not fallback to a lower price. Reaching an exception's explicit validity end is
different: that exception ceases to apply and the still-current event/default
can be selected. No historical superseded fact is restored by this fallback.

An override binds the approved trading date and occurrence ID, or an explicit
null occurrence for an ordinary date. It never reinterprets the word “tonight”
on subsequent requests. The synthetic cases assert default 15 → global revision
20; ordinary default 15 plus an event-only 20; and that event with an explicitly
approved occurrence-only override of 15. None is installed as venue policy.

## Time and schedule bounds

The venue timezone and wall-clock trading cutoff define the trading date.
Before the cutoff belongs to the previous venue calendar date; the exact cutoff
starts the new date. Calendar arithmetic is independent of the host timezone and
elapsed 24-hour assumptions. Missing or repeated cutoff wall times during DST
require review rather than choosing an occurrence silently. Supported input
instants/calendar dates are 1900 through 2199; outside that range requires review.

An authoritative complete schedule must cover the selected trading date and be
observed no later than the query instant with unexpired freshness. Event records
carry venue/date, exact start/end and evidence. An occurrence must fit inside its
configured trading-date boundaries. More than one occurrence on that date requires
review, even if the times do not overlap; event disambiguation is not implemented.

**Event prices apply to the whole trading date**, not only the event's start/end
interval. This deliberately models an enquiry about that night's event. An
instant-only price, recurring event-category rule, partial-day override or
alternative interpretation of today/tonight requires a separate explicit policy
contract. The caller must supply the authoritative venue configuration; this
component does not discover it from email text.

Limits: 1,000 history nodes, 1,000 eligibility entries, 100 authorities, 100
occurrences and 366 schedule dates.
Incomplete inputs, unknown occurrences, malformed records and capacity exhaustion
return a structured review reason. A selected result returns exact value/unit/
currency, tax, quantity, decimal convention, trading date, occurrence, chosen
fact/source/evidence/approval IDs,
schedule evidence, occurrence evidence and the priority reason. No prose answer
or permission to send is generated.

## Evidence and remaining work

Seven grouped unit scenarios cover the three price examples, ordinary/event
nights, explicit override, global expiry versus exception end, stale/revoked
approval, conflicts, complete-input guards, scope/authority/private exclusion,
missing/cyclic/branched history, capacity, literal exact units/currency, midnight,
cutoff inclusivity, spring/fall DST, overnight dates, timezone differences, extreme
years, future approvals/successors and input-order-independent provenance.

Independent review identified stale approval falling through to a cheaper price
and calendar extremes throwing. Both were fixed and regression-tested; final
focused review found no remaining blocker. This is partial K02 implementation.
K01 runtime event capture, authoritative fact promotion/review/persistence, schedule
integration, retention, category/budget gates and source-visible draft UI remain
unfinished. Production remains the qualified manual-mail W23 release.

The current split contract has seventeen grouped policy/history tests, including
all prior date/price scenarios plus withheld predecessor values, future/effective
successors, multi-hop ancestry, unavailable applicable exceptions, declared-end
fallback, irrelevant past events, direct cycles/cross-condition history, missing
eligibility, metadata-only planning and non-disclosing diagnostics. Unknown fields
in history/unavailable records are rejected instead of silently carrying private
content. Independent final review found no remaining blocker.

This remains disconnected: no persisted approval or live selection loader exists.
Owner-only source sharing does not authorize derived staff-facing policy use; a
separate scoped, revocable sender consent is required before that integration.
