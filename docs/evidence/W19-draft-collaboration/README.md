# Shared draft comparison evidence

Synthetic fixtures only. `apps/web/e2e/draft-collaboration.spec.ts` creates isolated
users/mailboxes and removes them after testing; no provider or SMTP runs.

- `comparison-320-light.png`, `comparison-320-dark.png`: modal heading, local
  version, recipient groups and changed long message text at 320×820.
- `decisions-320-light.png`, `decisions-320-dark.png`: scrolled decision controls
  at 320×430, with the replacement action keyboard focused. The test scrolls the
  saved-version heading into view, tabs between decisions and checks viewport
  reachability. Both modal states pass axe.

Widths 280, 320, 360, 375, 390, 414, 430, 768, 1024 and 1440 reflow in both themes.
The test preserves typed edits after a delayed initial read and failed save,
rejects a competing tab, recovers after expiry, rejects replacing an unseen newer
revision, and saves the exact local text/attachments only after explicit review.
Native dialog scrolling exposes longer content; no horizontal page scroll is
required. Physical keyboard/safe-area/device acceptance remains under W33.
