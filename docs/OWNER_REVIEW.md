# W24 owner review of the shared inbox

This checklist records actual use by the owner; automated tests and permission
to deploy do not substitute for that result. Use the existing personal owner
account and the isolated owned test mailbox. Do not put passwords, invitation
links, private screenshots or message content in GitHub.

## Available evidence

- Owned-recipient SMTP delivery, fixed mailbox From, Sent reconciliation,
  duplicate-request prevention and byte-exact attachment downloads are recorded
  in the work tracker, including the recipient release and mirrored-send checks.
- Database and browser tests cover multiple users/mailboxes, denied direct API
  access, shared editing, permission revocation and scope isolation. Those are
  synthetic identities, not proof of two independently configured live accounts.
- One active owner has a manager grant on the configured owned test mailbox,
  verified through a metadata-only server query. A second configured provider
  mailbox is not available. No user or role was changed for this inspection.
- Scheduling, conditional holds/cancellation, cancelled-send restoration and
  manual work states have dedicated W23 evidence. Positive conditional dispatch
  uses fake transport; a provider arrival after the final poll can race SMTP.

## Review on the public app

1. Sign in with the existing personal account. Open **Owner settings** from the
   inbox. Confirm the test mailbox and its explicit manager grant. There is no
   separate shared owner password. Sensitive changes may require a fresh login.
2. Open the test inbox, search for an existing harmless verification message,
   open its conversation, use Back, and confirm the filter/view is retained.
   Check both themes and your usual phone orientation. Report any cut-off control
   or unexpected horizontal scrolling without including private mail content.
3. Compose a harmless draft addressed only to the owned test mailbox. Attach a
   small text file, close and reopen the saved draft, and confirm the selected
   mailbox remains From. A second tab should show editing contention rather
   than silently overwriting the first tab's changes.
4. If performing a new delivery review, manually send that exact reviewed draft
   once. Observe Outgoing and the received/Sent copies; compare the downloaded
   attachment to the original. SMTP accepted alone is not delivery confirmation.
   Otherwise inspect the existing recorded verification messages. Record which
   path was actually used; never infer a fresh delivery test from old evidence.
5. On a harmless test conversation, add an internal note and confirm it is absent
   from the reply seed. Mark Needs reply, then Waiting, then Clear/Done. Verify
   the matching views; clearing work state must not cancel a send.
6. Review owner controls for invitations, grants, password resets, disabling
   accounts, connection settings and operational reports. Do not reset or disable
   a real account merely to check the UI. Existing synthetic tests exercise those
   mutations and denied-access behavior.

Record pass/fail per step, device/browser, date and the action that failed.
A result of “not tested” remains open; it is not a failure or acceptance.

## Remaining two-mailbox scenario

The agreed example requires one teammate restricted to mailbox A and another
allowed A+B, with each mailbox's fixed From identity. Current synthetic tests
cover the authorization matrix. Live qualification needs a second explicitly
approved isolated mailbox and designated test identities; customer mail is not
an acceptable substitute. Provide mailbox configuration securely through Owner
settings, never in an issue or chat password. A new paid mailbox/account is not
authorized by this checklist.

Until the owner review and required live identity scenario are recorded, W24 and
the full G5 exit remain open. Independent synthetic development may proceed only
under an explicit tracker decision preserving these gates. AI/model billing,
WhatsApp and live SMS remain disabled/unapproved.
