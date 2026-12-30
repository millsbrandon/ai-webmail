# W18: bookmarkable inbox navigation

Synthetic fixtures only. `apps/web/e2e/inbox-routes.spec.ts` covers explicit
mailbox/folder/message URLs, reload, search and pagination, Back/Forward,
unauthorized/malformed links, grant revocation, open-editor history protection,
rapid repeated traversal and a browser refusing compensating traversal. The
refusal case closes the editor while recovery is pending, blocks a new exit, then
restores the original entry and verifies normal Back/Forward again.

The 320px screenshots show the open synthetic composer and navigation notice in
both themes. The browser test checks horizontal overflow and axe WCAG A/AA tags.
Existing broad responsive and mail/security suites remain release checks.

URL state contains identifiers and search/filter settings, never draft text,
message bodies or attachments. API authorization and scoped memory caches remain
required. Unavailable explicit mailbox links do not silently select another box.

History protection indexes entries created by this app, preserves Next router
state, and reverses blocked traversal without replacing the destination. It uses
beforeunload for full-document departures. Pre-existing unindexed history entries
are not rewritten or claimed protected; physical-device/browser variations remain
W33 validation. A bounded restoration failure displays a recovery notice while
preserving the editor and prevents new in-app navigation from overwriting the
restoration target. No persistent private-mail cache was introduced.

This increment does not complete W18: stable canonical conversation/alias links,
unified authorized views and conversation-level list/count semantics remain.
