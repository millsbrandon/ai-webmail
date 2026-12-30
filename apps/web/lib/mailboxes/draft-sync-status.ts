import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	draftMirrorHeads as heads,
	mailboxConnections,
} from "@ai-webmail/db/schema";
import { and, desc, eq, inArray } from "drizzle-orm";
export type DraftSyncStatus = {
	state:
		| "local"
		| "waiting"
		| "syncing"
		| "synced"
		| "cleanup"
		| "review"
		| "capacity"
		| "incomplete_recipients"
		| "unavailable"
		| "paused"
		| "paused_review"
		| "detached"
		| "check_due"
		| "check_unavailable";
	checkedAt?: string;
	blockSend: boolean;
};
// Caller must already hold current compose authorization for this exact scope.
// Return only status, never MIME bytes, provider identifiers or prior recipients.
export async function draftSyncStatus(
	db: WebmailDatabase,
	scope: { organizationId: string; mailboxId: string; draftId: string },
	version: number,
): Promise<DraftSyncStatus> {
	const [head] = await db
		.select({
			version: heads.desiredVersion,
			state: heads.desiredState,
			prepareState: heads.prepareState,
			path: heads.path,
			detachedAt: heads.detachedAt,
			providerConflict: heads.providerConflict,
			providerCheckedAt: heads.providerCheckedAt,
			providerCheckedAttemptId: heads.providerCheckedAttemptId,
			providerCheckedVersion: heads.providerCheckedVersion,
			providerCheckState: heads.providerCheckState,
		})
		.from(heads)
		.where(
			and(
				eq(heads.organizationId, scope.organizationId),
				eq(heads.mailboxId, scope.mailboxId),
				eq(heads.draftId, scope.draftId),
			),
		);
	if (!head) return { state: "local", blockSend: false };
	if (head.detachedAt) return { state: "detached", blockSend: false };
	if (head.providerConflict) return { state: "review", blockSend: true };
	if (head.state === "removed") return { state: "review", blockSend: true };
	const key = and(
		eq(attempts.organizationId, scope.organizationId),
		eq(attempts.mailboxId, scope.mailboxId),
		eq(attempts.draftId, scope.draftId),
	);
	const [active] = await db
		.select({ state: attempts.state, kind: attempts.kind })
		.from(attempts)
		.where(
			and(
				key,
				inArray(attempts.state, [
					"queued",
					"submitting",
					"verification_pending",
					"unknown",
					"conflict",
				]),
			),
		)
		.limit(1);
	const [setting] = await db
		.select({
			enabled: mailboxConnections.draftMirrorEnabled,
			path: mailboxConnections.draftMirrorPath,
		})
		.from(mailboxConnections)
		.where(
			and(
				eq(mailboxConnections.organizationId, scope.organizationId),
				eq(mailboxConnections.mailboxId, scope.mailboxId),
			),
		);
	if (
		process.env.MAIL_DRAFTS_ENABLED !== "true" ||
		!setting?.enabled ||
		setting.path !== head.path
	) {
		const blocked = !!active && active.state !== "queued";
		return { state: blocked ? "paused_review" : "paused", blockSend: blocked };
	}

	if (active) {
		if (active.state === "unknown" || active.state === "conflict")
			return { state: "review", blockSend: true };
		if (active.state !== "queued") return { state: "syncing", blockSend: true };
		return {
			state: active.kind === "retire" ? "cleanup" : "waiting",
			blockSend: false,
		};
	}
	if (head.prepareState) return { state: head.prepareState, blockSend: false };
	const [completed] = await db
		.select({
			version: attempts.version,
			id: attempts.id,
			checkedAt: attempts.updatedAt,
		})
		.from(attempts)
		.where(
			and(key, eq(attempts.kind, "append"), eq(attempts.state, "completed")),
		)
		.orderBy(desc(attempts.version))
		.limit(1);
	if (completed?.version !== version || head.version !== version)
		return { state: "waiting", blockSend: false };
	const observed =
		head.providerCheckedAttemptId === completed.id &&
		head.providerCheckedVersion === version;
	const checkedAt =
		observed && head.providerCheckedAt
			? head.providerCheckedAt
			: completed.checkedAt;
	if (observed && head.providerCheckState === "unavailable")
		return {
			state: "check_unavailable",
			checkedAt: checkedAt.toISOString(),
			blockSend: false,
		};
	return {
		state: Date.now() - checkedAt.getTime() > 120000 ? "check_due" : "synced",
		checkedAt: checkedAt.toISOString(),
		blockSend: false,
	};
}
