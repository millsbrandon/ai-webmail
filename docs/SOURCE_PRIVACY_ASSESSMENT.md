# Source privacy assessment and selected sharing (W25, disconnected foundation)

This disconnected prerequisite records an explicit assessment by the original
sender. SMTP acceptance, manual review and customer classification do not prove
that a whole reply is suitable for shared knowledge. These helpers must not give
an owner access to another sender's private outbox.

A positive assessment must require current mailbox read access, an explicit
learning grant and current source-reviewer rules. It must bind the available
exact final payload, manual-review proof, prepared attempt and full acceptance,
plus current policy and category decision/evidence identities. Missing source
content cannot be reconstructed from retained proofs. Unknown authorship remains
unknown; `manual_reviewed` records the observed action only.

The sender selects an exact Unicode-codepoint range from the final body and
confirms the selected text's digest. The service derives the full-body and
fragment digests, validates indices/encoding and limits the fragment to 8 KiB.
Mixed private/policy replies therefore need not authorize sharing of the full
message. An assessment is an authorized privacy judgement, not a guarantee that
no personal information appears in the text or that the proposed fact is true.

`shareWithOwners` is a separate explicit consent, false by default. Positive
assessment alone must neither expose text to owners nor permit promotion. An
owner reader may return only the latest explicitly shared fragment and bounded
provenance after current owner/read, expiry, withdrawal and current binding
checks. It must never return full outbox content, recipient/Bcc lists or private
attachments. Historical receipts cannot restore access. Source availability and
exact payload remain prerequisites for new positive assessments and future
candidate eligibility, not a license to reconstruct deleted content.

Withdrawal remains available to the original sender with current mailbox read
access after learning permission, send capability or source content disappears.
Capacity must reserve a terminal withdrawal, and the latest revision controls
sharing and downstream eligibility. Future candidate storage/promotion must
recheck that current assessment under the same mailbox transaction boundary;
stale saved eligibility cannot authorize capture or promotion. Already viewed or
exported text cannot be recalled.

No runtime capture, model call, automatic extraction, candidate promotion or
live feature activation is authorized by this increment. Independent review found no remaining blocker after bounded-source, capacity and
actual lock-wait tests. Exact validation/publication results are recorded in the
work tracker. Runtime integration and candidate persistence remain unfinished.

Ordinary history is bounded at 100 assessments per intent and 1,000 per mailbox.
At either limit, each existing intent retains one terminal withdrawal; it cannot
be reactivated. Exact retries return the original receipt without changing the
latest assessment. A receipt is not proof of current sharing or eligibility.
Records are immutable through these services, not tamper-proof against privileged
SQL. New assessments use current database time after proof/context work. Source
text, metadata and base64 JSON are bounded in PostgreSQL under a share lock before
transfer; final fingerprints include actual attachment bytes.

Synthetic coverage includes emoji/codepoint boundaries, invalid Unicode, exact
fragment digests, default-private consent, full acknowledgement requirements,
policy/category replacements, expiry, changed and oversized source, cross-sender
and owner-without-grant access, actual owner-role/mailbox-grant removal during a
lock wait, replay after withdrawal, deleted source and expired policy, and both
capacity boundaries. No SMTP connection or model request is made by these tests.
