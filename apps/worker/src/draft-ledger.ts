import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	type DraftProviderCopy,
	type DraftProviderPreflight,
	drafts,
	draftMirrorHeads as heads,
	mailboxes,
	mailFolders,
	mailMessages,
} from "@ai-webmail/db/schema";
import { validMailDraft } from "@ai-webmail/domain/mail-draft";
import { outgoingReply } from "@ai-webmail/domain/mail-reply";
import { getAccessibleMailbox } from "@ai-webmail/domain/mailbox-access";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { draftSnapshot } from "./draft-snapshot";

type Account = { organizationId: string; mailboxId: string; user: string };
type Attempt = typeof attempts.$inferSelect;
const active = [
	"queued",
	"submitting",
	"verification_pending",
	"unknown",
	"conflict",
] as const;
const scope = (account: Account) =>
	and(
		eq(attempts.organizationId, account.organizationId),
		eq(attempts.mailboxId, account.mailboxId),
	);
const headKey = (account: Account, id: string) =>
	and(
		eq(heads.organizationId, account.organizationId),
		eq(heads.mailboxId, account.mailboxId),
		eq(heads.draftId, id),
	);
const draftKey = (account: Account, id: string) =>
	and(
		eq(drafts.organizationId, account.organizationId),
		eq(drafts.mailboxId, account.mailboxId),
		eq(drafts.id, id),
	);
const sameCopy = (a: DraftProviderCopy, b: DraftProviderCopy) =>
	a.path === b.path &&
	a.uid === b.uid &&
	a.uidValidity === b.uidValidity &&
	a.size === b.size &&
	a.contentHash === b.contentHash;
export const draftMirrorLimits = {
	mailboxBytes: 100 * 1024 * 1024,
	totalBytes: 500 * 1024 * 1024,
	appendsPerHour: 120,
	minimumIntervalMs: 30000,
	quietMs: 3000,
};

// Internal worker API, not an HTTP operation. Path must come from the approved
// Drafts mapping/provider special-use discovery. All work here is local; no IMAP.
export async function prepareDraftMirror(
	db: WebmailDatabase,
	account: Account,
	draftId: string,
	path: string,
	now = new Date(),
): Promise<
	| { state: "ready" | "existing" | "current"; id: string }
	| { state: "unavailable" | "waiting" | "incomplete_recipients" | "capacity" }
> {
	if (
		!path ||
		path.length > 1024 ||
		/[\r\n\0]/.test(path) ||
		path.toUpperCase() === "INBOX"
	)
		return { state: "unavailable" };
	const [editor] = await db
		.select({ userId: drafts.editorId })
		.from(drafts)
		.where(draftKey(account, draftId));
	if (!editor) return { state: "unavailable" };
	return db.transaction(async (tx) => {
		const actor = {
			organizationId: account.organizationId,
			userId: editor.userId,
		};
		const box = await getAccessibleMailbox(
			tx,
			actor,
			account.mailboxId,
			"compose",
			true,
		);
		if (!box || box.address !== account.user) return { state: "unavailable" };
		const [draft] = await tx
			.select()
			.from(drafts)
			.where(draftKey(account, draftId))
			.for("update");
		if (
			!draft ||
			draft.editorId !== actor.userId ||
			!validMailDraft(draft.content)
		)
			return { state: "unavailable" };
		if (draft.updatedAt.getTime() > now.getTime() - draftMirrorLimits.quietMs)
			return { state: "waiting" };
		const [folder] = await tx
			.select({ path: mailFolders.path })
			.from(mailFolders)
			.where(
				and(
					eq(mailFolders.organizationId, account.organizationId),
					eq(mailFolders.mailboxId, account.mailboxId),
					eq(mailFolders.path, path),
				),
			);
		if (!folder) return { state: "unavailable" };
		await tx
			.insert(heads)
			.values({
				organizationId: account.organizationId,
				mailboxId: account.mailboxId,
				draftId,
				path,
				desiredVersion: draft.version,
				desiredActorId: actor.userId,
				updatedAt: now,
			})
			.onConflictDoNothing();
		const [head] = await tx
			.select()
			.from(heads)
			.where(headKey(account, draftId))
			.for("update");
		if (
			!head ||
			head.detachedAt !== null ||
			head.providerConflict !== null ||
			head.path !== path ||
			head.desiredState !== "present" ||
			head.desiredVersion > draft.version ||
			(head.desiredVersion === draft.version &&
				head.desiredActorId !== actor.userId)
		)
			return { state: "unavailable" };
		if (head.desiredVersion < draft.version)
			await tx
				.update(heads)
				.set({
					desiredVersion: draft.version,
					desiredActorId: actor.userId,
					updatedAt: now,
				})
				.where(headKey(account, draftId));
		async function paused(
			state: "capacity" | "incomplete_recipients" | "unavailable",
		) {
			await tx
				.update(heads)
				.set({ prepareState: state, updatedAt: now })
				.where(headKey(account, draftId));
			return { state };
		}

		const [pending] = await tx
			.select({ id: attempts.id })
			.from(attempts)
			.where(
				and(
					scope(account),
					eq(attempts.draftId, draftId),
					inArray(attempts.state, [...active]),
				),
			)
			.for("update");
		if (pending) return { state: "existing", id: pending.id };
		const [current] = await tx
			.select({ id: attempts.id })
			.from(attempts)
			.where(
				and(
					scope(account),
					eq(attempts.draftId, draftId),
					eq(attempts.kind, "append"),
					eq(attempts.version, draft.version),
					eq(attempts.state, "completed"),
				),
			);
		if (current) return { state: "current", id: current.id };
		// Serialize budget checks across mailboxes without holding a provider socket.
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtextextended('draft-mirror-budget',0))`,
		);
		const [budget] = await tx
			.select({
				total: sql<number>`coalesce(sum(octet_length(${attempts.raw})),0)::bigint`,
				mailbox: sql<number>`coalesce(sum(octet_length(${attempts.raw})) filter (where ${attempts.organizationId}=${account.organizationId} and ${attempts.mailboxId}=${account.mailboxId}),0)::bigint`,
			})
			.from(attempts);
		const [recent] = await tx
			.select({
				count: sql<number>`count(*)::integer`,
				latest: sql<Date | null>`max(${attempts.createdAt})`,
			})
			.from(attempts)
			.where(
				and(
					scope(account),
					eq(attempts.kind, "append"),
					gte(attempts.createdAt, new Date(now.getTime() - 3600000)),
				),
			);
		if (recent.count >= draftMirrorLimits.appendsPerHour)
			return paused("capacity");
		if (
			recent.latest &&
			new Date(recent.latest).getTime() >
				now.getTime() - draftMirrorLimits.minimumIntervalMs
		)
			return { state: "waiting" };
		let replyHeaders = null;
		if (draft.content.replyToMessageId) {
			const [source] = await tx
				.select({ headers: mailMessages.replyHeaders })
				.from(mailMessages)
				.where(
					and(
						eq(mailMessages.organizationId, account.organizationId),
						eq(mailMessages.mailboxId, account.mailboxId),
						eq(mailMessages.id, draft.content.replyToMessageId),
					),
				)
				.for("share");
			if (!source?.headers) return paused("unavailable");
			replyHeaders = outgoingReply(source.headers);
		}
		const snapshot = await draftSnapshot({
			address: account.user,
			draftId,
			version: draft.version,
			createdAt: now,
			content: draft.content,
			replySourceId: draft.content.replyToMessageId,
			replyHeaders,
		});
		if (snapshot.state !== "ready") return paused(snapshot.state);
		if (
			Number(budget.total) + snapshot.raw.length >
				draftMirrorLimits.totalBytes ||
			Number(budget.mailbox) + snapshot.raw.length >
				draftMirrorLimits.mailboxBytes
		)
			return paused("capacity");
		const [previous] = await tx
			.select({ copy: attempts.acknowledged, address: attempts.mailboxAddress })
			.from(attempts)
			.where(
				and(
					scope(account),
					eq(attempts.draftId, draftId),
					eq(attempts.kind, "append"),
					eq(attempts.state, "completed"),
				),
			)
			.orderBy(desc(attempts.version))
			.limit(1);
		if (previous && previous.address !== account.user)
			return { state: "unavailable" };
		await tx
			.update(heads)
			.set({ prepareState: null })
			.where(headKey(account, draftId));
		const id = randomUUID();
		await tx.insert(attempts).values({
			id,
			organizationId: account.organizationId,
			mailboxId: account.mailboxId,
			draftId,
			kind: "append",
			version: draft.version,
			actorId: actor.userId,
			mailboxAddress: account.user,
			path,
			raw: snapshot.raw,
			size: snapshot.raw.length,
			contentHash: snapshot.contentHash,
			targetCopy: previous?.copy ?? null,
			createdAt: now,
			updatedAt: now,
			dueAt: now,
		});
		return { state: "ready", id };
	});
}

// Callback immediately before APPEND. The caller also holds the mailbox sync lock.
export async function beginDraftAppend(
	db: WebmailDatabase,
	account: Account,
	job: Attempt,
	preflight: DraftProviderPreflight,
) {
	if (
		job.organizationId !== account.organizationId ||
		job.mailboxId !== account.mailboxId
	)
		return false;
	return db.transaction(async (tx) => {
		const box = await getAccessibleMailbox(
			tx,
			{ organizationId: account.organizationId, userId: job.actorId },
			account.mailboxId,
			"compose",
			true,
		);
		const [draft] = await tx
			.select({ version: drafts.version, editorId: drafts.editorId })
			.from(drafts)
			.where(draftKey(account, job.draftId))
			.for("update");
		const [head] = await tx
			.select()
			.from(heads)
			.where(headKey(account, job.draftId))
			.for("update");
		const [live] = await tx
			.select()
			.from(attempts)
			.where(and(scope(account), eq(attempts.id, job.id)))
			.for("update");
		if (
			live?.state !== "queued" ||
			live.kind !== "append" ||
			live.actorId !== job.actorId ||
			live.draftId !== job.draftId ||
			live.version !== job.version ||
			live.mailboxAddress !== job.mailboxAddress ||
			live.path !== job.path ||
			live.contentHash !== job.contentHash ||
			live.size !== job.size
		)
			return false;
		if (
			!box ||
			box.address !== account.user ||
			live.mailboxAddress !== account.user ||
			!draft ||
			draft.version !== live.version ||
			draft.editorId !== live.actorId ||
			!head ||
			head.detachedAt !== null ||
			head.providerConflict !== null ||
			head.desiredState !== "present" ||
			head.desiredVersion !== live.version ||
			head.desiredActorId !== live.actorId ||
			head.path !== live.path
		) {
			await tx
				.update(attempts)
				.set({
					state: "cancelled",
					reason:
						"Draft or mailbox permission changed before provider submission.",
					updatedAt: new Date(),
				})
				.where(eq(attempts.id, live.id));
			return false;
		}
		if (
			preflight.path !== live.path ||
			preflight.size !== live.size ||
			preflight.contentHash !== live.contentHash
		)
			return false;
		await tx
			.update(attempts)
			.set({ state: "submitting", preflight, updatedAt: new Date() })
			.where(eq(attempts.id, live.id));
		return true;
	});
}

// Recording an already performed provider write must survive later revocation.
// This internal callback is scoped/fenced by the immutable attempt, not exposed to HTTP.
export async function recordDraftAppend(
	db: WebmailDatabase,
	account: Account,
	id: string,
	copy: DraftProviderCopy,
) {
	return db.transaction(async (tx) => {
		const [job] = await tx
			.select()
			.from(attempts)
			.where(and(scope(account), eq(attempts.id, id)))
			.for("update");
		if (job?.kind !== "append" || job.mailboxAddress !== account.user)
			return false;
		if (job.acknowledged) return sameCopy(job.acknowledged, copy);
		if (!job.preflight || !["submitting", "unknown"].includes(job.state))
			return false;
		await tx
			.update(attempts)
			.set({
				state: "verification_pending",
				acknowledged: copy,
				updatedAt: new Date(),
			})
			.where(eq(attempts.id, id));
		return true;
	});
}

// Call only after exact byte/flag verification. Completing an older generation
// never advances or clears the desired head. Old-copy cleanup is queued atomically.
export async function completeDraftAppend(
	db: WebmailDatabase,
	account: Account,
	id: string,
	copy: DraftProviderCopy,
) {
	const [identity] = await db
		.select({ draftId: attempts.draftId })
		.from(attempts)
		.where(and(scope(account), eq(attempts.id, id)));
	if (!identity) return false;
	return db.transaction(async (tx) => {
		const [head] = await tx
			.select()
			.from(heads)
			.where(headKey(account, identity.draftId))
			.for("update");
		const [job] = await tx
			.select()
			.from(attempts)
			.where(and(scope(account), eq(attempts.id, id)))
			.for("update");
		if (
			!head ||
			!job ||
			job.kind !== "append" ||
			job.mailboxAddress !== account.user ||
			!job.acknowledged ||
			!sameCopy(job.acknowledged, copy)
		)
			return false;
		if (job.state === "completed") return true;
		if (job.state !== "verification_pending") return false;
		await tx
			.update(attempts)
			.set({ state: "completed", reason: null, updatedAt: new Date() })
			.where(eq(attempts.id, id));
		await queueDraftRetirement(tx, account, job.draftId);
		return true;
	});
}

// May also run for a removed head with no in-flight append. Repeated invocation
// drains one verified tracked copy at a time, including discard during replacement.
export async function queueDraftRetirement(
	db: WebmailDatabase,
	account: Account,
	draftId: string,
) {
	return db.transaction(async (tx) => {
		const [mailbox] = await tx
			.select({ address: mailboxes.address })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, account.organizationId),
					eq(mailboxes.id, account.mailboxId),
					eq(mailboxes.status, "active"),
				),
			);
		if (mailbox?.address !== account.user) return false;

		const [head] = await tx
			.select()
			.from(heads)
			.where(headKey(account, draftId))
			.for("update");
		if (!head || head.detachedAt || head.providerConflict) return false;
		// Avoid generating cancelled cleanup attempts on every poll after revocation.
		// This read only decides whether to queue; begin rechecks under grant locks.
		if (
			!(await getAccessibleMailbox(
				tx,
				{ organizationId: account.organizationId, userId: head.desiredActorId },
				account.mailboxId,
				"compose",
			))
		)
			return false;

		const [pending] = await tx
			.select({ id: attempts.id })
			.from(attempts)
			.where(
				and(
					scope(account),
					eq(attempts.draftId, draftId),
					inArray(attempts.state, [...active]),
				),
			);
		if (pending) return false;
		const [original] = await tx
			.select()
			.from(attempts)
			.where(
				and(
					scope(account),
					eq(attempts.draftId, draftId),
					eq(attempts.kind, "append"),
					eq(attempts.state, "completed"),
					eq(attempts.mailboxAddress, account.user),
					sql`(${head.desiredState}='removed' OR EXISTS (SELECT 1 FROM app.draft_mirror_attempts newer WHERE newer.organization_id=${account.organizationId} AND newer.mailbox_id=${account.mailboxId} AND newer.draft_id=${draftId} AND newer.kind='append' AND newer.state='completed' AND newer.mailbox_address=${account.user} AND newer.version>${attempts.version}))`,
					sql`NOT EXISTS (SELECT 1 FROM app.draft_mirror_attempts retired WHERE retired.organization_id=${account.organizationId} AND retired.mailbox_id=${account.mailboxId} AND retired.draft_id=${draftId} AND retired.kind='retire' AND retired.mailbox_address=${account.user} AND retired.target_copy=${attempts.acknowledged} AND retired.state NOT IN ('failed','cancelled'))`,
				),
			)
			.orderBy(attempts.version)
			.limit(1);
		if (!original?.acknowledged) return false;
		await tx.insert(attempts).values({
			id: randomUUID(),
			organizationId: account.organizationId,
			mailboxId: account.mailboxId,
			draftId,
			kind: "retire",
			version: original.version,
			actorId: head.desiredActorId,
			mailboxAddress: account.user,
			path: original.path,
			targetCopy: original.acknowledged,
		});
		return true;
	});
}

// Bounded local retention. Never discard bytes for unresolved provider work or
// for a still-existing provider copy. Receipts, hashes and attribution remain.
export async function reclaimDraftSnapshots(
	db: WebmailDatabase,
	account: Account,
	now = new Date(),
) {
	return db.transaction(async (tx) => {
		const eligible = await tx
			.select({ id: attempts.id })
			.from(attempts)
			.where(
				and(
					scope(account),
					eq(attempts.kind, "append"),
					sql`${attempts.raw} IS NOT NULL AND ${attempts.updatedAt} <= ${new Date(now.getTime() - 7 * 86400000)}`,
					sql`((${attempts.state} IN ('failed','cancelled') AND ${attempts.preflight} IS NULL AND ${attempts.acknowledged} IS NULL) OR (${attempts.state}='completed' AND EXISTS (SELECT 1 FROM app.draft_mirror_attempts retired WHERE retired.organization_id=${account.organizationId} AND retired.mailbox_id=${account.mailboxId} AND retired.draft_id=${attempts.draftId} AND retired.kind='retire' AND retired.state='completed' AND retired.mailbox_address=${attempts.mailboxAddress} AND retired.target_copy=${attempts.acknowledged})))`,
				),
			)
			.orderBy(attempts.updatedAt)
			.limit(100)
			.for("update", { skipLocked: true });
		if (!eligible.length) return 0;
		await tx
			.update(attempts)
			.set({ raw: null, rawReclaimedAt: now })
			.where(
				inArray(
					attempts.id,
					eligible.map((row) => row.id),
				),
			);
		return eligible.length;
	});
}

export async function beginDraftRetirement(
	db: WebmailDatabase,
	account: Account,
	job: Attempt,
	copy: DraftProviderCopy,
) {
	if (
		job.organizationId !== account.organizationId ||
		job.mailboxId !== account.mailboxId
	)
		return false;
	return db.transaction(async (tx) => {
		const box = await getAccessibleMailbox(
			tx,
			{ organizationId: account.organizationId, userId: job.actorId },
			account.mailboxId,
			"compose",
			true,
		);
		const [head] = await tx
			.select()
			.from(heads)
			.where(headKey(account, job.draftId))
			.for("update");
		const [live] = await tx
			.select()
			.from(attempts)
			.where(and(scope(account), eq(attempts.id, job.id)))
			.for("update");
		if (
			live?.state !== "queued" ||
			live.kind !== "retire" ||
			live.actorId !== job.actorId ||
			live.draftId !== job.draftId ||
			live.version !== job.version ||
			live.path !== job.path ||
			!live.targetCopy ||
			!sameCopy(live.targetCopy, copy)
		)
			return false;
		if (
			!box ||
			box.address !== account.user ||
			live.mailboxAddress !== account.user ||
			!head ||
			head.detachedAt !== null ||
			head.providerConflict !== null ||
			head.path !== live.path
		) {
			await tx
				.update(attempts)
				.set({
					state: "cancelled",
					reason: "Mailbox permission or account changed before draft cleanup.",
					updatedAt: new Date(),
				})
				.where(eq(attempts.id, live.id));
			return false;
		}
		if (head.desiredState !== "removed") {
			const [replacement] = await tx
				.select({ id: attempts.id })
				.from(attempts)
				.where(
					and(
						scope(account),
						eq(attempts.draftId, live.draftId),
						eq(attempts.kind, "append"),
						eq(attempts.state, "completed"),
						eq(attempts.mailboxAddress, account.user),
						sql`${attempts.version}>${live.version}`,
					),
				)
				.limit(1);
			if (!replacement) return false;
		}
		await tx
			.update(attempts)
			.set({ state: "submitting", updatedAt: new Date() })
			.where(eq(attempts.id, live.id));
		return true;
	});
}
// Only after read-only confirmation that the exact UID is absent in its original
// folder epoch. Unknown attempts are reconciled by observation, never re-deleted.
export async function completeDraftRetirement(
	db: WebmailDatabase,
	account: Account,
	id: string,
	copy: DraftProviderCopy,
) {
	const [identity] = await db
		.select({ draftId: attempts.draftId })
		.from(attempts)
		.where(and(scope(account), eq(attempts.id, id)));
	if (!identity) return false;
	return db.transaction(async (tx) => {
		const [head] = await tx
			.select()
			.from(heads)
			.where(headKey(account, identity.draftId))
			.for("update");
		const [job] = await tx
			.select()
			.from(attempts)
			.where(and(scope(account), eq(attempts.id, id)))
			.for("update");
		if (
			!head ||
			job?.kind !== "retire" ||
			job.mailboxAddress !== account.user ||
			!job.targetCopy ||
			!sameCopy(job.targetCopy, copy)
		)
			return false;
		if (job.state === "completed") return true;
		if (!["submitting", "unknown"].includes(job.state)) return false;
		await tx
			.update(attempts)
			.set({ state: "completed", reason: null, updatedAt: new Date() })
			.where(eq(attempts.id, id));
		await queueDraftRetirement(tx, account, job.draftId);
		return true;
	});
}
