# W18: authorized unified conversation views

`inbox-routes.spec.ts` checks the real HTTP unified view: 53 pending message rows
across two granted mailboxes, pagination/reload, 54 rows across all folders,
search, Back navigation, empty stars, ten width/theme combinations and 320px axe
screenshots. `conversation-routes.spec.ts` checks that 52 logical messages produce
one conversation result, with matching counts changing between Inbox and all
folders. Folder-message views label their counts as messages; conversation views
count grouped matching results, including clearly reported ungrouped messages.

`conversation-list.integration.test.ts` checks cross-organization explicit grants,
owner-without-grant denial, personal unread state, logical-copy deduplication,
search/label/star/assignment filtering, active mailbox/user/org membership and
revocation. Its 10,051-result synthetic fixture verifies disjoint first/second
pages and the last permitted page at offset 10,000. Extra matches remain in the
count; the UI explicitly asks for a narrower search beyond the browse limit.
The observed first-page time was 70 ms on local PostgreSQL. This is one synthetic
sample, not a cold/warm or production benchmark; W34 remains open.

All-folder scope includes all synced folders, including Sent, Drafts and Trash.
Counts and representative rows share the same filtered snapshot. A result's
message/copy count describes matching copies, not all historical messages in its
conversation. Offset pages use successive live snapshots, so concurrent arrivals
can shift page boundaries; refresh/search can reconcile the view. Grouped
membership does not establish complete historical threading. Authorization and
session/grant-scoped memory remain required; no persistent private-mail cache.

Independent source/screenshot review found no blocker. Screenshots and tests use
synthetic data only. No customer mailbox or live sending was used.

Final route acceptance expanded width coverage to 280, 320, 360, 375, 390, 414,
430, 768 and 1440 in both themes. Unified controls additionally passed simulated
landscape/reduced-height, side-inset and 200% text-size checks; see the tracker.
