# Folder-move operation and recovery

Folder moves use explicit mailbox `delete` permission. Owner role alone never
allows reading or moving mail. `MAIL_MOVES_ENABLED=true` must be configured on
both web and worker only after activation qualification. New queueing is off by
default. Turning it off pauses provider processing; queued cancellation remains
available. Keep the compatible sync worker running so unresolved cached copies
and their metadata remain protected.

## Normal operation

Open a message, choose **Move / status**, select another provider folder, and
choose **Move message**. This affects every client sharing that provider mailbox.
Labels, personal read markers and internal history follow the retained app UUID.
A queued request can be cancelled by its initiating actor with current permission.
Once submission begins, cancellation is unavailable. Reconnect and use **Retry
move confirmation** after a lost response; it confirms the same immutable request.

The adapter requires native MOVE and UIDPLUS and refuses the library's fallback
COPY/STORE/EXPUNGE path. It snapshots source identity/content and the destination
UIDVALIDITY/UIDNEXT before submission. An ambiguous result becomes `unknown` and
is never automatically submitted again. A confirmed mapping becomes `reconcile`
before local changes; local failure retains that mapping and original history.

## Owner recovery

An owner with explicit mailbox delete permission can open **Review move recovery**
on an uncertain or locally unreconciled move. These actions only inspect provider
data and reconcile local state; they do not issue MOVE, COPY, STORE or EXPUNGE.

- **Verify original remains** checks exact source UID/UIDVALIDITY and bytes, then
  checks the bounded destination range created after preflight. It clears the
  unresolved intent only when the original is verified and no matching new copy
  is observed. A matching destination copy or changing identity remains blocked.
  This is a point-in-time observation, not a guarantee against later external
  client actions. No new move is automatically queued.
- **Verify selected copy** requires an explicitly selected synced destination
  copy with matching raw-message hash, original destination UIDVALIDITY and UID
  at/after the preflight UIDNEXT. The worker rechecks exact bytes and source
  absence. This is owner-selected, byte-verified evidence, not recovered UIDPLUS
  proof; duplicate identical messages can exist. Choose deliberately. A source
  still present or an unverified copy leaves the intent unresolved.
- Owner role, active account, explicit mailbox grant and configured account
  binding are checked before inspection and again before recording resolution.
  Revoked access cannot finalize a recovery. Requests are idempotent, serialized
  per mailbox, one pending per move and capped at 20 per mailbox per hour.

Inspection is limited to 50 MiB per original message, 100 MiB of requested raw
bytes, ten raw fetches, 100 destination candidates and a 1,000-UID new-message
window. Incomplete evidence, changed UIDVALIDITY, changed inventory, network
failure or exceeded limits remains blocked. Older intents lacking a snapshot
cannot be inferred from subjects, timestamps or Message-ID alone.

## Local identity conflicts

A confirmed mapping preserves the original app UUID. An exact mapped destination
cache duplicate is consolidated only when its bytes match and it has no separate
read marks, labels, notes, assignment, reply drafts, label receipts or move
history. Row locks serialize concurrent metadata writers; a committed marker or
note prevents consolidation. Never clear metadata merely to force recovery.

When both local copies have independent history, leave the intent unresolved,
retain both copies and review the identities/history with the owner. A reviewed
metadata-combination migration is required for this exceptional case; the app
does not silently choose between assignments or discard either history. Missing
provider folders/UID resets likewise retain evidence for operator review. Do not
repeat an uncertain move or permanently delete provider copies as a workaround.

## Activation and rollback

Before activation, require exact-commit CI, independent review, fresh migrations,
a current database backup, and owned-mailbox-only provider qualification. Confirm
public authentication and normal sync/sending/attachment paths remain healthy.
No customer mailbox is authorized by this test rollout.

Retain migrations 0020 onward and a compatible worker while unresolved intents
exist. Rolling back to a worker predating source-copy preservation can prune the
retained history. Disable new queueing first, inspect pending/submitting/recovery
states, and choose a compatible release; never drop intent/mapping tables to
clear the queue. Recovery checking may safely restart because it is read-only;
submitting MOVE never does.

Protocol basis: [RFC 6851 section 3.3](https://www.rfc-editor.org/rfc/rfc6851.html#section-3.3)
allows partial failure with copies left in both folders. [ImapFlow mailbox
management](https://imapflow.com/docs/guides/mailbox-management/) documents the
fallback this implementation refuses. Pinned library source was reviewed for
fetch error propagation and exact UID handling; tests use synthetic adapters.
