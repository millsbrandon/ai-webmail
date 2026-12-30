import type { createDatabase } from "@ai-webmail/db/client";
import { mailboxConnections, mailboxes } from "@ai-webmail/db/schema";
import { and, eq, lte, sql } from "drizzle-orm";
import {
	prepareDraftMirror,
	queueDraftRetirement,
	reclaimDraftSnapshots,
} from "./draft-ledger";
import type { PollAccount } from "./live-poll";

// Local-only, bounded preparation. The durable UUID cursor advances past denied
// or incomplete drafts too, so one unsyncable draft cannot starve later work.
export async function scheduleDraftMirrors(
	database: ReturnType<typeof createDatabase>,
	account: PollAccount,
	now = new Date(),
) {
	const connection = await database.pool.connect();
	let locked = false;
	try {
		locked = (
			await connection.query(
				"select pg_try_advisory_lock(hashtextextended($1,0)) as locked",
				[`mail-poll:${account.mailboxId}`],
			)
		).rows[0].locked;
		if (!locked) return;
		const [mailbox] = await database.db
			.select({ address: mailboxes.address })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, account.organizationId),
					eq(mailboxes.id, account.mailboxId),
					eq(mailboxes.status, "active"),
				),
			);
		if (mailbox?.address !== account.user) return;
		const key = and(
			eq(mailboxConnections.organizationId, account.organizationId),
			eq(mailboxConnections.mailboxId, account.mailboxId),
		);
		const [setting] = await database.db
			.update(mailboxConnections)
			.set({ nextDraftMirrorAt: new Date(now.getTime() + 60000) })
			.where(
				and(
					key,
					eq(mailboxConnections.draftMirrorEnabled, true),
					lte(mailboxConnections.nextDraftMirrorAt, now),
				),
			)
			.returning({
				path: mailboxConnections.draftMirrorPath,
				cursor: mailboxConnections.draftMirrorCursor,
			});
		if (!setting?.path) return;
		await reclaimDraftSnapshots(database.db, account, now);
		const candidates = await database.db.execute(sql`
   SELECT id FROM (
    SELECT id FROM app.drafts d WHERE organization_id=${account.organizationId} AND mailbox_id=${account.mailboxId}
     AND NOT EXISTS (SELECT 1 FROM app.draft_mirror_heads h WHERE h.organization_id=d.organization_id AND h.mailbox_id=d.mailbox_id AND h.draft_id=d.id AND h.detached_at IS NOT NULL)
    UNION
    SELECT draft_id AS id FROM app.draft_mirror_heads h
    WHERE h.organization_id=${account.organizationId} AND h.mailbox_id=${account.mailboxId} AND h.desired_state='removed' AND h.detached_at IS NULL
     AND EXISTS (SELECT 1 FROM app.draft_mirror_attempts a WHERE a.organization_id=h.organization_id AND a.mailbox_id=h.mailbox_id AND a.draft_id=h.draft_id AND a.kind='append' AND a.state='completed'
      AND NOT EXISTS (SELECT 1 FROM app.draft_mirror_attempts r WHERE r.organization_id=a.organization_id AND r.mailbox_id=a.mailbox_id AND r.draft_id=a.draft_id AND r.kind='retire' AND r.state='completed' AND r.target_copy=a.acknowledged))
   ) candidates WHERE (${setting.cursor}::uuid IS NULL OR id>${setting.cursor}::uuid) ORDER BY id LIMIT 10`);
		for (const candidate of candidates.rows) {
			const id = String(candidate.id);
			await prepareDraftMirror(database.db, account, id, setting.path, now);
			await queueDraftRetirement(database.db, account, id);
		}
		await database.db
			.update(mailboxConnections)
			.set({
				draftMirrorCursor:
					candidates.rows.length === 10
						? String(candidates.rows.at(-1)?.id)
						: null,
			})
			.where(key);
	} finally {
		try {
			if (locked)
				await connection.query(
					"select pg_advisory_unlock(hashtextextended($1,0))",
					[`mail-poll:${account.mailboxId}`],
				);
		} finally {
			connection.release(true);
		}
	}
}
