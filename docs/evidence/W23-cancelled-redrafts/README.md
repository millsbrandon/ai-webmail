# W23 cancelled-send restoration

Cancelled, actor-owned send intents offer **Create new draft** in Outgoing.
Current compose/send grants are required. The original intent remains cancelled;
only a fresh saved draft is created, with exact To/Cc/Bcc, subject, body and
attachment bytes. Schedule, follow-up condition, send identity, approval,
reservation and provider-mirror state are not copied. Sending requires fresh
manual review.

A scoped operation receipt survives discard and submission. Exact retries never
resurrect a terminal draft; concurrent explicit requests reuse the same active
restoration without overwriting edits or reservations. A fresh explicit request
can create another draft after the prior one is discarded/sent. Retries with
altered source/actor/scope fail. Queued/submitting/sent/unknown intents are not
restorable through this action.

New reply intents retain their logical source provenance. Restoration binds only
to a verified current exact-content copy under complete scoped grouping with no
unresolved moves, and matching reply headers. Legacy/missing/ambiguous sources
produce an explicitly unthreaded new-message draft. That disclosure also appears
after a lost response or reopening an existing restoration. No Message-ID-only
source guessing occurs. The action does not fetch provider mail or send SMTP.

Database tests cover concurrent operation IDs, retry identity, exact content,
preserved edits/leases, discard/send terminal behavior, actor/scope/revocation,
logical copy replacement, missing/ambiguous sources and unresolved moves.
The real-HTTP browser fixture covers a committed operation with a lost response,
same-operation retry, unthreaded disclosure, preserved edits and fresh schedule
state. Independent review identified late responses replacing intervening work;
restoration is now aborted/fenced by navigation/composer changes and unmount.
A held-response browser regression opens and types another composer before the
response arrives.

Synthetic screenshots show the restored composer in both themes at 320px.
Both themes pass axe and widths 280/320/360/375/390/414/430/768/1440 without page
side overflow. Landscape, reduced keyboard-height viewport, simulated side safe
areas and 200% root text sizing are covered. These are not physical iOS or actual
400% browser-zoom claims.

Migration 0045 adds the receipt ledger and nullable provenance; fresh and upgraded
isolated databases have 46 migrations. Keep the additive migration on rollback.
Older web code does not expose restoration; old send identities remain cancelled.
Do not delete durable receipts to retry an uncertain request.

Final validation: 113 unit and 86 integration tests passed; typecheck, lint,
web and worker builds passed. The full browser run passed the other 37 scenarios
with one existing opt-in skip; the new race test initially timed out because its
harness looked for Compose inside Outgoing instead of returning to Inbox. The
corrected final scenario passed separately, including delayed response followed
by new typing and pending restoration followed by grant revocation/reload.
No production change was needed for that test-path correction. Independent final
source/screenshot review found no remaining blocker after the disclosure and
navigation fixes. No SMTP/provider/model call was used for these checks.
