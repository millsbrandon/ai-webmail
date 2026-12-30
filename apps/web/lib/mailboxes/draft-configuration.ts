import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorHeads as heads,
	mailboxConnections,
	mailFolders,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, eq, ne, sql } from "drizzle-orm";
import { SessionManagementError } from "../auth/session-management";

// Called within ownerOperation's recent-session/owner transaction. Configuration
// cannot authorize content access: the owner also needs this mailbox's compose grant.
export async function configureDraftMirror(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	enabled: boolean,
	path: string | null,
) {
	if (!(await getAccessibleMailbox(db, actor, mailboxId, "compose", true)))
		throw new SessionManagementError(404, "Mailbox unavailable.");
	if (enabled && process.env.MAIL_DRAFTS_ENABLED !== "true")
		throw new SessionManagementError(
			409,
			"Provider draft mirroring is not enabled on this server yet.",
		);
	if (
		path !== null &&
		(!path ||
			path.length > 1024 ||
			/[\r\n\0]/.test(path) ||
			path.toUpperCase() === "INBOX")
	)
		throw new SessionManagementError(
			409,
			"Select an existing provider Drafts folder.",
		);
	if (enabled && !path)
		throw new SessionManagementError(
			409,
			"Select a provider Drafts folder before enabling mirroring.",
		);
	const lock = await db.execute(
		sql`select pg_try_advisory_xact_lock(hashtextextended(${`mail-poll:${mailboxId}`},0)) as locked`,
	);
	if (!lock.rows[0]?.locked)
		throw new SessionManagementError(
			409,
			"A mailbox operation is running. Try again shortly.",
		);
	const key = and(
		eq(mailboxConnections.organizationId, actor.organizationId),
		eq(mailboxConnections.mailboxId, mailboxId),
	);
	const [connection] = await db
		.select({ path: mailboxConnections.draftMirrorPath })
		.from(mailboxConnections)
		.where(key)
		.for("update");
	if (!connection)
		throw new SessionManagementError(409, "Save a mailbox connection first.");
	const selected = path ?? connection.path;
	if (selected) {
		const [folder] = await db
			.select({ path: mailFolders.path })
			.from(mailFolders)
			.where(
				and(
					eq(mailFolders.organizationId, actor.organizationId),
					eq(mailFolders.mailboxId, mailboxId),
					eq(mailFolders.path, selected),
				),
			);
		if (!folder && enabled)
			throw new SessionManagementError(
				409,
				"The selected folder is unavailable. Refresh the mailbox before choosing it.",
			);
	}
	if (selected !== connection.path) {
		const [pending] = await db
			.select({ id: heads.draftId })
			.from(heads)
			.where(
				and(
					eq(heads.organizationId, actor.organizationId),
					eq(heads.mailboxId, mailboxId),
					selected ? ne(heads.path, selected) : undefined,
					sql`(${heads.desiredState}='present' OR EXISTS (SELECT 1 FROM app.draft_mirror_attempts a WHERE a.organization_id=${actor.organizationId} AND a.mailbox_id=${mailboxId} AND a.draft_id=${heads.draftId} AND (a.state IN ('queued','submitting','verification_pending','unknown','conflict') OR (a.kind='append' AND a.state='completed' AND NOT EXISTS (SELECT 1 FROM app.draft_mirror_attempts r WHERE r.organization_id=a.organization_id AND r.mailbox_id=a.mailbox_id AND r.draft_id=a.draft_id AND r.kind='retire' AND r.state='completed' AND r.target_copy=a.acknowledged)))))`,
				),
			)
			.limit(1);
		if (pending)
			throw new SessionManagementError(
				409,
				"Finish or discard existing mirrored drafts and resolve their cleanup before changing the folder.",
			);
	}
	await db
		.update(mailboxConnections)
		.set({
			draftMirrorEnabled: enabled,
			draftMirrorPath: selected,
			nextDraftMirrorAt: new Date(),
			draftMirrorCursor: null,
		})
		.where(key);
	return {
		status: enabled
			? "Provider draft mirroring enabled for the selected folder."
			: "Provider draft mirroring paused. Saved app drafts are preserved.",
	};
}
