# Isolated database recovery drill

Evidence date: 29 December 2026 UTC. Application checkpoint: `badd9d9`.
This verifies point-in-time logical database recovery and selected application
paths. It is not bare-host reconstruction, an encrypted backup schedule, or a
claim that the complete operational release gate has passed.

## Method

1. Read the deployed PostgreSQL 16 database through one repeatable-read snapshot.
   Export that snapshot to `pg_dump` and calculate each application table's row
   count and content digest within the same transaction. Use UTC timestamp
   rendering and C collation for deterministic row ordering across hosts.
2. Transfer the private dump and integrity manifest to the existing trusted Mac.
   Keep files in an ignored, owner-only directory; never commit or print records,
   credentials, account identifiers, session material, or attachments.
3. Create a newly named PostgreSQL 18 database. Refuse an existing target rather
   than overwriting it. Restore the logical SQL with ownership and ACL omitted;
   reapply the deployed runtime table privileges to the isolated target and
   restrict database/schema access. Existing local PostgreSQL roles/runtime were
   reused, so role installation and full machine reconstruction were not tested.
4. Compare all application-table counts and canonical digests. Inspect restored
   validated constraints and index validity. These checks establish matching data
   and valid restored objects, not comprehensive source/target schema equality.
5. Use the runtime role to exercise authorized and denied reads, create/revoke a
   temporary session, save/reopen/discard a synthetic draft with an attachment,
   and attempt audit mutations inside transactions that are always rolled back.
   These are isolated synthetic mutations; the production export was read-only.
6. Retrieve the separately held mailbox encryption key from the Mac Keychain
   into process memory and decrypt restored credentials without printing or
   persisting their plaintext. Do not connect IMAP/SMTP or start a worker.
7. Verify that the restored outbox count and digest are unchanged. Disable new
   connections to the isolated recovery databases when the drill is finished.
   Keep production and the existing synthetic test database unchanged.

## Observed results

| Check | Result |
| --- | --- |
| Application tables | All 20 row counts and canonical content digests match |
| Restored constraints/indexes | 199 constraints marked validated; zero invalid indexes |
| Runtime permissions | Deployed table privileges reapplied in isolated database |
| Mailbox access | Authorized catalog/detail succeeds; unassigned actor denied |
| Sessions | Temporary session accepted, then rejected after revocation |
| Drafts and attachments | Synthetic save/reopen returns identical content and attachment bytes; discard succeeds |
| Audit protection | UPDATE, DELETE and TRUNCATE attempts each rejected with insufficient privilege |
| Outbox | Row count and canonical digest unchanged |
| Separate secret recovery | Keychain-held key decrypts restored encrypted mailbox credentials |
| Isolation | No worker connected during operator-run drill; both scratch databases reject new connections afterward |

The first comparison used host-default timezone/collation and produced mismatched
serialized digests. A fresh consistent export and restore using UTC/C canonical
comparison matched all 20 tables. The correction changes comparison ordering and
timestamp rendering, not mail content.

Independent read-only review inspected the procedure scripts and sanitized result
files, without reading the dump, source records, credentials or private manifests.
It accepted the narrow drill evidence and corrected claims about read-only work,
role reuse, schema equality and operational completeness. Follow-up checks then
explicitly tested all three audit mutation classes and full outbox integrity.

## Recovery safeguards and remaining operations

A restored outbox may contain already delivered, pending or ambiguous intents.
Keep all sending disabled until an operator reconciles provider Sent evidence
and delivery states. Never blindly replay restored send intents or overwrite a
newer live database. Restore credentials separately and revalidate runtime role
permissions before enabling the application. Preserve audit records and session
revocation; consider invalidating restored sessions during an actual incident.

Still required: scheduled encrypted backups, rotation and off-host copy monitoring,
verified secret-recovery procedures without the existing local runtime, and a
measured full-service recovery exercise. The design targets RPO ≤24 hours and
RTO ≤4 hours remain targets, not established guarantees. Existing private rollback
archives and this manual off-server copy do not constitute that scheduled system.
No obsolete FreeScout data or packages were removed by this drill.
