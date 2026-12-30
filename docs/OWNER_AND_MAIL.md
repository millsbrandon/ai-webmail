# Owner administration and mail testing

Sign in with your personal application account, then open **Owner settings**
from the inbox (`/settings/owner`). There is no shared owner password. Only an
organization owner can view this panel or change its settings. Sensitive changes
require authentication in the last five minutes; sign out and sign in again if
prompted. Owner recovery continues through the existing personal recovery flow
and documented server-admin process.

Create an invitation for a person's personal email and share the private,
24-hour, single-use link yourself. After acceptance, assign their mailboxes:
viewer reads; responder reads and sends; manager adds mailbox management
capabilities. Changing an assignment takes effect on the backend immediately.
Owner status by itself does not permit reading mail. New mailbox setup explicitly
assigns its owner as manager.

Owners can reset non-owner, single-organization account passwords and revoke
existing sessions. Disable an account to remove login access while retaining
its audit history. Owner and multi-organization accounts require personal
recovery. Account disabling is deliberately distinct from deleting history.

## Connecting mail

This release supports DreamHost hosted mail. Enter the mailbox address and its
provider password under Mailbox connections. IMAP uses imap.dreamhost.com:993
with TLS; SMTP uses smtp.dreamhost.com:587 with required STARTTLS. The provider
password is separate from the application login. It is stored encrypted and
never returned by administration APIs. No MX change is required.

SPF belongs to the domain used in the sender address. For example, a mailbox
`person@example.com` uses the TXT record on `example.com`, even if the web app
runs at `email.example.com`. A record on the app hostname does not authorize
the parent domain. Edit the existing SPF record rather than creating a second
one. Preserve other legitimate senders when combining the DreamHost includes
`include:netblocks.dreamhost.com include:relay.mailchannels.net` into that record.
Verify the published authoritative DNS record before claiming propagation or
successful delivery. See [DreamHost's SPF guidance](https://help.dreamhost.com/hc/en-us/articles/216107737-SPF-overview).

The separately supervised worker checks mailboxes about every 60 seconds,
subject to provider latency and processing time. Refresh the sync report to see
last attempt, last success, duration and connection errors. The inbox refreshes
its cached list every 15 seconds. The Folder menu lists selectable provider folders, including Sent, Drafts,
Spam, Trash and custom folders. Import is bounded to 100 listed folders and
10,000 metadata rows per folder, with bodies filled newest-first within each
folder in shared batches of up to 100 messages/100 MiB per mailbox cycle. Inbox
is processed first. Large initial inbox histories can delay other folder bodies. Pending bodies show a waiting notice; oversized
messages above 50 MiB show a provider-webmail notice without blocking other
mail. The inventory cap and malformed or incomplete provider responses preserve
the previous cache and show a sync failure. Provider moves, deletions and folder removals are reflected on subsequent syncs.
A failed folder retains its prior cache; successfully polled folders can advance.
Folder cache removal happens only after a complete successful inventory cycle.
Personal read marks remain local and separate from provider flags. Synced stars
and explicit folder moves are available under their server gates; uncertain moves
require recovery review rather than blind repetition. See [move recovery](MOVE_RECOVERY.md).
Use only the isolated owned test mailbox for release qualification.

## Saved drafts

Compose saves shared drafts in AI Webmail after a short typing pause, including
attachments. **Close composer** saves before returning to the inbox. **Saved
drafts** reopens them on another signed-in device with compose permission.
Conflicting edits are rejected; local text stays visible until you explicitly
reload the saved version. Offline errors retain the open editor. Unsaved edits
cannot survive closing the browser while offline; keep it open and retry saving.
Confirmed access revocation clears the private view.

**Discard draft** removes the saved copy after confirmation. Sending atomically
queues the saved version and removes it from the draft list; retries use the
same send ID. PostgreSQL is the shared draft authority. Owner-configured provider Drafts
mirroring is qualified and enabled for the owned test mailbox. It mirrors only
tracked app drafts and detects changed or missing provider copies; unresolved
conflicts require explicit owner recovery. An editing reservation and version
comparison protect shared changes. See [provider draft behavior](DRAFT_PROVIDER_SYNC.md).

## Sending and attachments

Compose with the selected mailbox as From. Add up to 20 files totaling 25 MiB;
the provider's own encoded-message limit also applies. Sending creates a durable
request; repeated submission of the same request cannot enqueue another copy.
Open Outgoing to cancel before submission and track status. Immediate sends have
a ten-second undo window. Explicit scheduled sends are bounded to 90 days and
show timezone/UTC before confirmation. Scheduled replies can optionally require
unchanged conversation evidence; incomplete or stale proof holds dispatch.
Cancelled intents can be restored as fresh drafts for another manual review.
See [follow-up safety](FOLLOWUP_SAFETY_DESIGN.md).
SMTP acceptance does not prove delivery to the recipient. `sent_copy_failed`
means submission succeeded but the Sent copy could not be confirmed.
`delivery_unknown` requires checking the provider before sending another copy;
the worker never automatically retries it. A crash during submission becomes
unknown instead of being resubmitted.

Attachments are downloaded with authorization checks and forced download
headers. No antivirus verdict is implied. HTML is not rendered in the reader.
Operational reports expose counts and sync timing, not cross-mailbox contents.

## Staff work views

Use **Needs reply** and **Waiting** from the mailbox navigation or Work view
filter. Expand **Staff work state** in a conversation to mark its currently
stored messages. New arrivals stay unset. Mixed states survive conversation
split/merge until staff resolve them. Waiting also shows your own armed follow-ups;
**Clear/Done** changes manual state without cancelling a scheduled send.

For the remaining hands-on acceptance, see the [owner review checklist](OWNER_REVIEW.md).

## Operator deployment

Set `MAIL_CREDENTIAL_KEY` to 32 random bytes encoded as 64 hexadecimal characters
in a root-readable environment file shared by the web and worker services. Never
commit this key. Back it up separately with controlled access. Set
`MAIL_CONNECTIONS_ENABLED=true` and `MAIL_SEND_ENABLED=true` only on the worker.
Apply migrations before starting the new release, then build and smoke-test the
worker artifact as well as the web app. The web process needs only loopback
network access; the worker needs outbound DNS, IMAP TLS and SMTP STARTTLS.
Set the proxy body limit to 36 MiB or higher for encoded attachment uploads.
Keep PostgreSQL and the web process off public listeners.

AI, WhatsApp, broad analytics, multi-folder parity and the remaining acceptance
gates in the work tracker are not represented as complete by this release.
