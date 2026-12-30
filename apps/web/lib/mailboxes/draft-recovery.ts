import type { WebmailDatabase } from "@ai-webmail/db/client";
import { drafts, draftMirrorHeads as heads } from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, eq, sql } from "drizzle-orm";
import { SessionManagementError } from "../auth/session-management";

// Only called inside ownerOperation's recent authenticated owner transaction.
// This relinquishes future mirroring, never claims provider convergence or sends.
export async function detachDraftMirror(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	draftId: string,
	version: number,
	requestId: string,
) {
	if (!(await getAccessibleMailbox(db, actor, mailboxId, "compose", true)))
		throw new SessionManagementError(404, "Mailbox unavailable.");
	const lock = await db.execute(
		sql`select pg_try_advisory_xact_lock(hashtextextended(${`mail-poll:${mailboxId}`},0)) as locked`,
	);
	if (!lock.rows[0]?.locked)
		throw new SessionManagementError(
			409,
			"A mailbox operation is running. Try again shortly.",
		);
	const [draft] = await db
		.select({ version: drafts.version })
		.from(drafts)
		.where(
			and(
				eq(drafts.organizationId, actor.organizationId),
				eq(drafts.mailboxId, mailboxId),
				eq(drafts.id, draftId),
			),
		)
		.for("update");
	const key = and(
		eq(heads.organizationId, actor.organizationId),
		eq(heads.mailboxId, mailboxId),
		eq(heads.draftId, draftId),
	);
	const [head] = await db.select().from(heads).where(key).for("update");
	if (!head)
		throw new SessionManagementError(404, "Mirrored draft unavailable.");
	if (head.detachedAt) {
		if (
			head.detachRequestId !== requestId ||
			head.detachVersion !== version ||
			head.detachedBy !== actor.userId
		)
			throw new SessionManagementError(
				409,
				"This draft was already detached. Refresh owner settings.",
			);
		return {
			status: "Provider mirroring stopped. Provider copies remain unchanged.",
			changed: false,
		};
	}
	if ((draft?.version ?? head.desiredVersion) !== version)
		throw new SessionManagementError(
			409,
			"The draft changed. Refresh and review the current version before continuing.",
		);
	await db
		.update(heads)
		.set({
			detachedAt: new Date(),
			detachedBy: actor.userId,
			detachRequestId: requestId,
			detachVersion: version,
		})
		.where(key);
	return {
		status:
			"Provider mirroring stopped. Provider copies remain unchanged. Review the saved app draft before sending.",
		changed: true,
	};
}
