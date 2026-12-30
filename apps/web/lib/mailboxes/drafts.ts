import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	draftMirrorAttempts,
	draftMirrorHeads,
	drafts,
	mailboxes,
	mailMessages,
	outbox,
} from "@ai-webmail/db/schema";
import { type MailDraft, validMailDraft } from "@ai-webmail/domain/mail-draft";
import {
	newSendScheduleAllowed,
	parseSendSchedule,
} from "@ai-webmail/domain/send-schedule";

export { type MailDraft, validMailDraft } from "@ai-webmail/domain/mail-draft";

import { outgoingReply } from "@ai-webmail/domain/mail-reply";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { draftSyncStatus } from "./draft-sync-status";
import { captureFollowup } from "./followups";
import { validSend } from "./send";

type Operation = (
	| { kind: "drafts" }
	| { kind: "draft"; id: string }
	| { kind: "draft_sync"; id: string }
	| { kind: "save_draft"; id: string; version: number; content: MailDraft }
	| { kind: "discard_draft" | "send_draft"; id: string; version: number }
	| {
			kind: "acquire_draft" | "renew_draft" | "release_draft";
			id: string;
			version: number;
	  }
) & {
	scheduledAt?: unknown;
	followup?: unknown;
	leaseToken?: string;
	leaseRevision?: string;
};
export async function draftOperation(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	operation: Operation,
) {
	const scheduledAt = parseSendSchedule(operation.scheduledAt);
	const followupRevision =
		operation.followup === undefined || operation.followup === null
			? null
			: typeof operation.followup === "object" &&
					"revision" in operation.followup &&
					typeof operation.followup.revision === "string" &&
					/^[a-f0-9]{64}$/.test(operation.followup.revision)
				? operation.followup.revision
				: undefined;
	if (
		operation.kind === "send_draft" &&
		(followupRevision === undefined || (followupRevision && !scheduledAt))
	)
		return { status: 400, data: {} };
	if (operation.kind === "send_draft" && scheduledAt === undefined)
		return { status: 400, data: {} };
	const leaseAction = [
		"acquire_draft",
		"renew_draft",
		"release_draft",
	].includes(operation.kind);
	if (
		(leaseAction || operation.leaseToken !== undefined) &&
		(typeof operation.leaseToken !== "string" ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
				operation.leaseToken,
			))
	)
		return { status: 400, data: {} };
	if (
		operation.kind === "acquire_draft" &&
		(typeof operation.leaseRevision !== "string" ||
			!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
				operation.leaseRevision,
			))
	)
		return { status: 400, data: {} };
	const tokenHash = operation.leaseToken
		? createHash("sha256").update(operation.leaseToken).digest("hex")
		: null;
	if (operation.kind === "save_draft" && !validMailDraft(operation.content))
		return { status: 400, data: {} };
	if (
		"version" in operation &&
		(!Number.isSafeInteger(operation.version) ||
			operation.version < 0 ||
			operation.version >= 2147483647)
	)
		return { status: 400, data: {} };
	return db.transaction(async (tx) => {
		if (operation.kind === "send_draft" && followupRevision) {
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "send")))
				return { status: 404, data: {} };
			await tx
				.select({ id: mailboxes.id })
				.from(mailboxes)
				.where(
					and(
						eq(mailboxes.organizationId, actor.organizationId),
						eq(mailboxes.id, mailboxId),
					),
				)
				.for("update");
		}
		if (
			!(await getAccessibleMailbox(
				tx,
				actor,
				mailboxId,
				operation.kind === "send_draft" ? "send" : "compose",
				true,
			))
		)
			return { status: 404, data: {} };
		const scope = and(
			eq(drafts.organizationId, actor.organizationId),
			eq(drafts.mailboxId, mailboxId),
		);
		if (operation.kind === "drafts") {
			const rows = await tx
				.select({
					id: drafts.id,
					version: drafts.version,
					subject: sql<string>`${drafts.content}->>'subject'`,
					recipient: sql<string>`${drafts.content}->>'recipient'`,
					updatedAt: drafts.updatedAt,
				})
				.from(drafts)
				.where(and(scope, sql`${drafts.content}->>'format' = 'mail-v1'`))
				.orderBy(desc(drafts.updatedAt))
				.limit(100);
			return { status: 200, data: { rows } };
		}
		const key = and(scope, eq(drafts.id, operation.id));
		if (operation.kind === "draft_sync") {
			const [saved] = await tx
				.select({ version: drafts.version })
				.from(drafts)
				.where(and(key, sql`${drafts.content}->>'format'='mail-v1'`));
			return saved
				? {
						status: 200,
						data: {
							version: saved.version,
							sync: await draftSyncStatus(
								tx,
								{
									organizationId: actor.organizationId,
									mailboxId,
									draftId: operation.id,
								},
								saved.version,
							),
						},
					}
				: { status: 404, data: {} };
		}

		// Reservation heartbeats need only metadata. Never transfer attachment/base64
		// content from PostgreSQL for an acquire/renew/release request.
		const [row] = await tx
			.select({
				id: drafts.id,
				version: drafts.version,
				content: leaseAction ? sql<unknown>`NULL` : drafts.content,
				leaseActorId: drafts.leaseActorId,
				leaseTokenHash: drafts.leaseTokenHash,
				leaseExpiresAt: drafts.leaseExpiresAt,
				leaseRevision: drafts.leaseRevision,
			})
			.from(drafts)
			.where(
				leaseAction
					? and(key, sql`${drafts.content}->>'format' = 'mail-v1'`)
					: key,
			)
			.for("update");
		if (operation.kind === "draft")
			return row && validMailDraft(row.content)
				? {
						status: 200,
						data: {
							id: row.id,
							version: row.version,
							content: row.content,
							leaseRevision: row.leaseRevision,
						},
					}
				: { status: 404, data: {} };
		if (operation.kind === "send_draft") {
			// A draft ID is also its stable send-intent ID. A lost response cannot send twice.
			const [sent] = await tx
				.select({
					state: outbox.state,
					scheduledAt: outbox.scheduledAt,
					followupCondition: outbox.followupCondition,
					userId: outbox.userId,
				})
				.from(outbox)
				.where(
					and(
						eq(outbox.id, operation.id),
						eq(outbox.organizationId, actor.organizationId),
						eq(outbox.mailboxId, mailboxId),
					),
				);
			if (sent)
				return sent.scheduledAt?.getTime() === scheduledAt?.getTime() &&
					sent.userId === actor.userId &&
					(sent.followupCondition?.reviewRevision ?? null) === followupRevision
					? {
							status: 200,
							data: { state: sent.state, scheduledAt: sent.scheduledAt },
						}
					: {
							status: 409,
							data: {
								error:
									"This send intent was already reviewed with different scheduling or by another sender.",
							},
						};
		}

		// Database time is sampled after obtaining the draft lock. A waiting request
		// must not extend a lease using its earlier transaction start time.
		const time = await tx.execute<{ now: Date }>(
			sql`select clock_timestamp() as now`,
		);
		const now = new Date(time.rows[0].now);
		if (
			operation.kind === "send_draft" &&
			!newSendScheduleAllowed(scheduledAt ?? null, now)
		)
			return {
				status: 400,
				data: { error: "Choose a future time within 90 days." },
			};
		const active = !!row?.leaseExpiresAt && row.leaseExpiresAt > now;
		const owns =
			!!row &&
			row.leaseActorId === actor.userId &&
			row.leaseTokenHash === tokenHash &&
			!!tokenHash;
		const leaseFields = {
			leaseActorId: actor.userId,
			leaseTokenHash: tokenHash,
			leaseExpiresAt: new Date(now.getTime() + 90000),
		};
		const leaseConflict = {
			status: 409,
			data: {
				error:
					"This editing reservation is unavailable or expired. Your edits are preserved. Compare the saved version, then try editing again.",
				leaseConflict: true,
			},
		};
		if (leaseAction) {
			if (!row) return { status: 404, data: {} };
			if (operation.kind === "release_draft") {
				if (!owns) return leaseConflict;
				await tx.update(drafts).set({ leaseExpiresAt: now }).where(key);
				return { status: 200, data: { released: true } };
			}
			if (!("version" in operation) || row.version !== operation.version)
				return { status: 409, data: { versionConflict: true } };
			if (
				(operation.kind === "renew_draft" && (!owns || !active)) ||
				(active && !owns) ||
				(operation.kind === "acquire_draft" &&
					!active &&
					(row.leaseTokenHash === tokenHash ||
						row.leaseRevision !== operation.leaseRevision))
			)
				return leaseConflict;
			const leaseRevision =
				operation.kind === "acquire_draft" && !active
					? randomUUID()
					: row.leaseRevision;
			await tx
				.update(drafts)
				.set({ ...leaseFields, leaseRevision })
				.where(key);
			return {
				status: 200,
				data: {
					expiresAt: leaseFields.leaseExpiresAt.toISOString(),
					leaseRevision,
					version: row.version,
				},
			};
		}
		if (
			operation.kind === "acquire_draft" ||
			operation.kind === "renew_draft" ||
			operation.kind === "release_draft"
		)
			return { status: 400, data: {} };
		// Legacy unleased rows remain compatible with old clients. Once a row has
		// entered the lease protocol, even an expired/released lease requires explicit
		// acquisition; missing tokens never bypass a reservation.
		if (row?.leaseTokenHash && (!owns || !active)) return leaseConflict;
		// All mirror services use grants -> draft -> head -> attempt lock order.
		// These hooks remain active even if provider processing is paused.
		const mirrorKey = and(
			eq(draftMirrorHeads.organizationId, actor.organizationId),
			eq(draftMirrorHeads.mailboxId, mailboxId),
			eq(draftMirrorHeads.draftId, operation.id),
		);
		const [mirror] = await tx
			.select()
			.from(draftMirrorHeads)
			.where(mirrorKey)
			.for("update");

		if (
			!row &&
			operation.kind === "discard_draft" &&
			mirror?.desiredState === "removed"
		)
			return { status: 200, data: { discarded: true } };
		if (
			(row?.version ?? 0) !== operation.version ||
			(row && !validMailDraft(row.content))
		)
			return { status: 409, data: { versionConflict: true } };
		const attemptScope = and(
			eq(draftMirrorAttempts.organizationId, actor.organizationId),
			eq(draftMirrorAttempts.mailboxId, mailboxId),
			eq(draftMirrorAttempts.draftId, operation.id),
		);
		if (
			mirror?.desiredState === "removed" &&
			operation.kind !== "discard_draft"
		)
			return {
				status: 409,
				data: {
					error:
						"This draft has already been sent or discarded. Start a new draft to continue.",
				},
			};
		if (mirror && !row && operation.kind !== "discard_draft")
			return {
				status: 409,
				data: {
					error:
						"The saved draft is unavailable. Start a new draft to continue.",
				},
			};
		if (mirror && !mirror.detachedAt && operation.kind === "send_draft") {
			if (mirror.providerConflict)
				return {
					status: 409,
					data: {
						error:
							"The provider draft changed or is missing. An owner must review it before sending. Your app draft is preserved.",
					},
				};
			const [unresolved] = await tx
				.select({ id: draftMirrorAttempts.id })
				.from(draftMirrorAttempts)
				.where(
					and(
						attemptScope,
						inArray(draftMirrorAttempts.state, [
							"submitting",
							"verification_pending",
							"unknown",
							"conflict",
						]),
					),
				)
				.for("update")
				.limit(1);
			if (unresolved)
				return {
					status: 409,
					data: {
						error:
							"Provider draft synchronization needs to finish or be reviewed before sending. Your saved draft is preserved.",
					},
				};
		}
		async function removeMirror() {
			if (!mirror || mirror.desiredState === "removed") return;
			await tx
				.update(draftMirrorHeads)
				.set({
					desiredState: "removed",
					desiredActorId: actor.userId,
					updatedAt: new Date(),
				})
				.where(mirrorKey);
			await tx
				.update(draftMirrorAttempts)
				.set({
					state: "cancelled",
					reason: "Draft sent or discarded before provider submission.",
					updatedAt: new Date(),
				})
				.where(
					and(
						attemptScope,
						eq(draftMirrorAttempts.kind, "append"),
						eq(draftMirrorAttempts.state, "queued"),
					),
				);
		}
		const sourceId =
			operation.kind === "save_draft"
				? operation.content.replyToMessageId
				: row && validMailDraft(row.content)
					? row.content.replyToMessageId
					: undefined;
		let replyHeaders = null;
		let replySourceLogicalId: string | null = null;
		if (sourceId && operation.kind !== "discard_draft") {
			const [source] = await tx
				.select({
					headers: mailMessages.replyHeaders,
					contentHash: mailMessages.contentHash,
					size: mailMessages.size,
				})
				.from(mailMessages)
				.where(
					and(
						eq(mailMessages.id, sourceId),
						eq(mailMessages.mailboxId, mailboxId),
						eq(mailMessages.organizationId, actor.organizationId),
					),
				)
				.for("share");
			if (!source?.headers)
				return {
					status: 422,
					data: {
						error:
							"The original message is unavailable. Use as a new message, then save the draft, or discard it.",
					},
				};
			replyHeaders = outgoingReply(source.headers);
			if (operation.kind === "send_draft" && replyHeaders) {
				const [copy] = await tx
					.select({ id: conversationMessages.id })
					.from(conversationCopies)
					.innerJoin(
						conversationMessages,
						and(
							eq(conversationMessages.id, conversationCopies.logicalMessageId),
							eq(conversationMessages.organizationId, actor.organizationId),
							eq(conversationMessages.mailboxId, mailboxId),
						),
					)
					.where(
						and(
							eq(conversationCopies.messageId, sourceId),
							eq(conversationCopies.organizationId, actor.organizationId),
							eq(conversationCopies.mailboxId, mailboxId),
							eq(conversationMessages.contentHash, source.contentHash ?? ""),
							eq(conversationMessages.size, source.size),
						),
					);
				replySourceLogicalId = copy?.id ?? null;
			}
		}
		if (operation.kind === "save_draft") {
			const [sent] = await tx
				.select({ id: outbox.id })
				.from(outbox)
				.where(eq(outbox.id, operation.id));
			if (sent) return { status: 409, data: {} };
			const [saved] = row
				? await tx
						.update(drafts)
						.set({
							content: operation.content,
							...(tokenHash ? leaseFields : {}),
							version: row.version + 1,
							editorId: actor.userId,
							updatedAt: new Date(),
						})
						.where(key)
						.returning({ version: drafts.version })
				: await tx
						.insert(drafts)
						.values({
							id: operation.id,
							organizationId: actor.organizationId,
							mailboxId,
							authorId: actor.userId,
							editorId: actor.userId,
							content: operation.content,
							...(tokenHash ? leaseFields : {}),
						})
						.onConflictDoNothing()
						.returning({ version: drafts.version });
			if (saved && mirror) {
				await tx
					.update(draftMirrorHeads)
					.set({
						desiredVersion: saved.version,
						desiredActorId: actor.userId,
						updatedAt: new Date(),
					})
					.where(mirrorKey);
				await tx
					.update(draftMirrorAttempts)
					.set({
						state: "cancelled",
						reason:
							"A newer draft version was saved before provider submission.",
						updatedAt: new Date(),
					})
					.where(
						and(
							attemptScope,
							eq(draftMirrorAttempts.kind, "append"),
							eq(draftMirrorAttempts.state, "queued"),
						),
					);
			}
			return saved ? { status: 200, data: saved } : { status: 409, data: {} };
		}
		if (operation.kind === "send_draft") {
			if (
				!row ||
				!validMailDraft(row.content) ||
				!validSend({ id: row.id, ...row.content })
			)
				return { status: 400, data: {} };
			const followupCondition =
				followupRevision && sourceId
					? await captureFollowup(tx, actor, mailboxId, sourceId)
					: null;
			if (
				followupRevision &&
				(!followupCondition ||
					followupCondition.reviewRevision !== followupRevision)
			)
				return {
					status: 409,
					data: {
						followupConflict: true,
						error:
							"Conversation evidence changed or is incomplete. Refresh the follow-up check before scheduling. Your draft is saved.",
					},
				};

			await tx.insert(outbox).values({
				id: row.id,
				followupCondition,
				state: followupCondition ? "waiting" : "queued",
				scheduledAt,
				createdAt: sql`clock_timestamp()`,
				...actor,
				mailboxId,
				recipient: row.content.recipient,
				cc: row.content.cc ?? "",
				bcc: row.content.bcc ?? "",
				replyHeaders,
				replySourceLogicalId,
				subject: row.content.subject,
				body: row.content.body,
				attachments: row.content.attachments,
			});
			await removeMirror();
			await tx.delete(drafts).where(key);
			return {
				status: 200,
				data: { state: followupCondition ? "waiting" : "queued" },
			};
		}
		await removeMirror();
		await tx.delete(drafts).where(key);
		return { status: 200, data: { discarded: true } };
	});
}
