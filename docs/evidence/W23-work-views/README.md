# W23 manual work views

Needs reply and Waiting are URL-backed conversation views across authorized
mailboxes, with the existing folder/search/assignment/label filters and matching
counts. Needs reply means staff explicitly marked stored messages as requiring a
response. Waiting distinguishes manual waiting from the current user's armed
conditional follow-ups. Other users' private send intents are excluded. Mixed
merged work states remain visible and can appear in both views.

Conversation entry exposes a collapsed Staff work state control, counts, recorded
staff/time and explicit Needs reply, Waiting and Clear/Done actions. A change
applies to all bounded, currently stored logical members of the selected
canonical conversation. New arrivals remain unset. Clear changes manual state
only; it never cancels or completes a send. No classification or automatic reply
is inferred. Groups without locally available copies are omitted from active
lists, while exact reimport retains their manual history.

Work state is administrative, not proof of provider presence. Ambiguous/pending
sync is disclosed but does not block an explicit action on the exact stored
membership. A mailbox lock, current assign capability, expected membership/work
version hash, current local copy and 1,000-member bound fence every write. Partial
or truncated membership fails atomically. Split groups inherit member state;
merges preserve conflicts until a user explicitly resolves the combined scope.

Immutable receipts match original actor/scope/request before resolving later
aliases. They retain resolved canonical identity and bounded affected-member
snapshots (prior state/version, including unset, and resulting version), without
message content. Replays after split/merge do not apply a second change. Current
permission checks still precede receipt lookup. This is recorded history; a
separate searchable history UI is not claimed.

The UI retains uncertain requests across transient parent refresh errors and
canonical changes, including the original requested conversation ID. Existing
navigation protection keeps that request available until confirmation. A forced
full reload can still discard in-memory UI state; the server receipt and applied
work state remain. Background membership/version changes require an explicit
scope refresh before applying an unsubmitted selection. Pending exact retries
never silently switch to a new revision.

Database evidence covers concurrent changes, unchanged receipt replay after
split/merge, mixed-state counts, scope/revocation, actor-private follow-up counts,
clear with an armed follow-up, copy replacement/removal/reimport, new unset
members, pending/ambiguous manual changes, immutable member history and bounded
failure. The existing 10,051-result list scenario passed with a local first-page
sample around 129 ms; this is not a production or retained-history load claim.

The real-HTTP browser fixture covers a lost response and exact retry, blocked
navigation, failed parent refresh, canonical merge during uncertainty, new-member
scope reconfirmation, concurrent-change rejection, saved filter URLs, revoked
access and separate armed/manual reasons. Both themes pass axe and no page-side
overflow at 280/320/360/375/390/414/430/768/1440, landscape, reduced keyboard-height,
simulated safe areas and 200% root text sizing. Screenshots include the upper
panel and lower selector/Apply controls. Physical devices and actual 400% browser
zoom remain separate gates.

Migrations 0046/0047 are one release increment: work rows, operation receipts and
member evidence. Fresh/upgraded isolated databases have all 48 migrations. Do not
deploy the intermediate 0046 code/schema alone. Rollback keeps these additive
records; earlier web releases do not expose work controls and send behavior is
unchanged. No SMTP/provider/model/notification call was used in local validation.

Final local validation: all 114 unit, 87 integration and 39 browser scenarios
passed, with one existing opt-in browser skip. Typecheck, lint and both builds
passed; fresh and upgraded isolated databases have all 48 migrations. Final
independent source/UI/screenshot review found no remaining blocker after the
pending-operation and reviewed-scope fixes. Exact CI and public qualification
remain separate release evidence.

## Public release qualification

PR87 `987ed41004c958f5b8f2e8c1cf2490b523465d2a` passed exact push CI
52736932636 and was deployed after archive verification, backups and Linux builds.
All 48 migrations applied; public/loopback health and both services passed.
An authenticated owned-test HTTPS mark/retry/list/clear check affected one
previously untouched logical member. One receipt was retained; send states and
armed count were unchanged. No SMTP or provider writes occurred. The temporary
session was revoked, script removed and worker resumed. W23 is complete under
its recorded manual scope; W24 owner and broader release gates remain open.
