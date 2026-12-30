# W18: stable conversation entry

The synthetic real-HTTP browser test `conversation-routes.spec.ts` opens a merged
alias, verifies canonical URL replacement, pages 52 logical messages, recovers
from a stale folder revision, deletes one duplicate folder copy and still opens
the surviving copy through the stable link. Choosing a message opens the existing
reader, reply and attachment controls; the entry itself does not mark messages
read or choose an implicit reply target. Missing, unauthorized and revoked scopes
clear the message list. Backend alias, snapshot and mailbox authorization are
provided by the existing conversation reader service.

Widths 280, 320, 390, 768 and 1440 were checked in both themes with long subjects
and addresses. All entry buttons have at least 44px height; no horizontal page
overflow. 320px screenshots and axe WCAG A/AA checks are included. Display clamps
long subjects and senders for compact scanning; full text remains the accessible
name and title. No live mailbox data, provider writes or sends were used.

The stable URL lists currently available logical messages. It deliberately opens
a chosen provider message in the existing reader instead of treating every copy
as an automatic reply target. Unified cross-mailbox listing/counts and login
return navigation remain separate W18 acceptance work.

Final route acceptance expanded width coverage to 280, 320, 360, 375, 390, 414,
430, 768 and 1440 in both themes. Unified controls additionally passed simulated
landscape/reduced-height, side-inset and 200% text-size checks; see the tracker.
