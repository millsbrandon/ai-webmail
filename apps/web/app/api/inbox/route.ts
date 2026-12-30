import { attachmentDownloadHeaders } from "@ai-webmail/domain/mail-attachments";
import { type NextRequest, NextResponse } from "next/server";
import {
	cookieValue,
	hasValidCsrf,
	hasValidOrigin,
	sessionCookieName,
} from "../../../lib/auth/csrf";
import { readBoundedJsonBody } from "../../../lib/auth/request-body";
import { getActiveSession } from "../../../lib/auth/sessions";
import { getDatabase } from "../../../lib/database";
import {
	conversationTargets,
	correctConversation,
} from "../../../lib/mailboxes/conversation-corrections";
import { queryConversationList } from "../../../lib/mailboxes/conversation-list";
import {
	conversationWorkOperation,
	type WorkState,
} from "../../../lib/mailboxes/conversation-work";
import { readConversation } from "../../../lib/mailboxes/conversations";
import { draftOperation, validMailDraft } from "../../../lib/mailboxes/drafts";
import { previewFollowup } from "../../../lib/mailboxes/followups";
import { inboxCatalog, queryInbox } from "../../../lib/mailboxes/inbox";
import { internalActivity } from "../../../lib/mailboxes/internal-activity";
import { labelOperation } from "../../../lib/mailboxes/labels";
import { recoveryOperation } from "../../../lib/mailboxes/move-recovery";
import { moveOperation } from "../../../lib/mailboxes/moves";
import { redraftCancelled } from "../../../lib/mailboxes/redrafts";
import { relatedMessages } from "../../../lib/mailboxes/related-messages";
import { replySeed } from "../../../lib/mailboxes/reply-drafts";
import { outgoing, queueSend } from "../../../lib/mailboxes/send";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(
		v,
	);
function reply(status: number, data: object = {}) {
	return NextResponse.json(data, {
		status,
		headers: { "Cache-Control": "private, no-store" },
	});
}
async function handle(request: NextRequest) {
	const token = cookieValue(request, sessionCookieName);
	if (!token) return reply(401);
	try {
		const db = getDatabase().db;
		const session = await getActiveSession(db, token);
		if (!session) return reply(401);
		if (request.method === "GET")
			return reply(200, {
				viewSession: session.id,
				mailboxes: await inboxCatalog(db, session.userId),
			});
		if (
			!hasValidOrigin(request) ||
			!hasValidCsrf(request, session.csrfTokenHash)
		)
			return reply(403);
		const parsed = await readBoundedJsonBody(request, 36 * 1024 * 1024);
		if (!parsed.ok) return reply(400);
		const {
			organizationId,
			mailboxId,
			kind,
			id,
			unread,
			index,
			query = "",
			path = "INBOX",
			offset = 0,
			unreadOnly = false,
		} = parsed.value;
		if (kind === "conversation_list") {
			const result = await queryConversationList(
				db,
				session.userId,
				parsed.value,
			);
			return reply(result.status, result.data);
		}
		if (!uuid(organizationId) || !uuid(mailboxId)) return reply(404);
		const actor = { organizationId, userId: session.userId };
		if (kind === "move_candidates" || kind === "recover_move") {
			const { moveId, mode, candidateId } = parsed.value;
			if (!uuid(moveId)) return reply(400);
			if (kind === "move_candidates") {
				const result = await recoveryOperation(db, actor, mailboxId, {
					kind,
					moveId,
				});
				return reply(result.status, result.data);
			}
			if (
				!uuid(id) ||
				(mode !== "source" && mode !== "destination") ||
				(candidateId !== undefined && !uuid(candidateId))
			)
				return reply(400);
			if (process.env.MAIL_MOVES_ENABLED !== "true")
				return reply(409, {
					error: "Move recovery processing is not enabled yet.",
				});
			const result = await recoveryOperation(db, actor, mailboxId, {
				kind,
				id,
				moveId,
				mode,
				candidateId: candidateId as string | undefined,
			});
			return reply(result.status, result.data);
		}

		if (kind === "moves" || kind === "queue_move" || kind === "cancel_move") {
			const { messageId, destination } = parsed.value;
			if (kind === "moves") {
				if (messageId !== undefined && !uuid(messageId)) return reply(400);
				const result = await moveOperation(db, actor, mailboxId, {
					kind,
					messageId: messageId as string | undefined,
				});
				return reply(result.status, {
					...result.data,
					enabled: process.env.MAIL_MOVES_ENABLED === "true",
				});
			}
			if (!uuid(id)) return reply(400);
			if (kind === "queue_move") {
				if (!uuid(messageId) || typeof destination !== "string")
					return reply(400);
				if (process.env.MAIL_MOVES_ENABLED !== "true")
					return reply(409, { error: "Folder moves are not enabled yet." });
				const result = await moveOperation(db, actor, mailboxId, {
					kind,
					id,
					messageId,
					destination,
				});
				return reply(result.status, result.data);
			}
			const result = await moveOperation(db, actor, mailboxId, { kind, id });
			return reply(result.status, result.data);
		}
		if (
			kind === "labels" ||
			kind === "create_label" ||
			kind === "rename_label" ||
			kind === "delete_label" ||
			kind === "set_label"
		) {
			const { messageId, name, version, applied, operationId } = parsed.value;
			if (kind === "labels") {
				if (messageId !== undefined && !uuid(messageId)) return reply(400);
				const result = await labelOperation(db, actor, mailboxId, {
					kind,
					messageId: messageId as string | undefined,
				});
				return reply(result.status, result.data);
			}
			if (!uuid(id) || !uuid(operationId)) return reply(400);
			if (kind === "set_label") {
				if (!uuid(messageId) || typeof applied !== "boolean") return reply(400);
				const result = await labelOperation(db, actor, mailboxId, {
					kind,
					id,
					operationId,
					messageId,
					applied,
				});
				return reply(result.status, result.data);
			}
			if (kind === "create_label") {
				if (typeof name !== "string") return reply(400);
				const result = await labelOperation(db, actor, mailboxId, {
					kind,
					id,
					operationId,
					name,
				});
				return reply(result.status, result.data);
			}
			if (typeof version !== "number") return reply(400);
			if (kind === "rename_label" && typeof name !== "string")
				return reply(400);
			const operation =
				kind === "delete_label"
					? ({ kind, id, version, operationId } as const)
					: ({ kind, id, version, name: name as string, operationId } as const);
			const result = await labelOperation(db, actor, mailboxId, operation);
			return reply(result.status, result.data);
		}

		if (
			kind === "activity" ||
			kind === "add_note" ||
			kind === "assign_message"
		) {
			if (!uuid(id)) return reply(400);
			const { before, operationId, body, assigneeId, version } = parsed.value;
			if (kind === "activity") {
				if (before !== undefined && !uuid(before)) return reply(400);
				const result = await internalActivity(db, actor, mailboxId, id, {
					kind,
					before: before as string | undefined,
				});
				return reply(result.status, result.data);
			}
			if (!uuid(operationId)) return reply(400);
			if (kind === "add_note") {
				if (typeof body !== "string") return reply(400);
				const result = await internalActivity(db, actor, mailboxId, id, {
					kind,
					operationId,
					body,
				});
				return reply(result.status, result.data);
			}
			if (
				(assigneeId !== null && !uuid(assigneeId)) ||
				typeof version !== "number"
			)
				return reply(400);
			const result = await internalActivity(db, actor, mailboxId, id, {
				kind,
				operationId,
				assigneeId,
				version,
			});
			return reply(result.status, result.data);
		}
		if (kind === "conversation_targets") {
			const { sourceId, search = "" } = parsed.value;
			if (!uuid(sourceId) || typeof search !== "string") return reply(400);
			const result = await conversationTargets(
				db,
				actor,
				mailboxId,
				sourceId,
				search,
			);
			return reply(result.status, result.data);
		}
		if (kind === "correct_conversation") {
			const { operationId, sourceId, revision, mode, selection } = parsed.value;
			if (
				!uuid(operationId) ||
				!uuid(sourceId) ||
				!uuid(selection) ||
				typeof revision !== "string" ||
				(mode !== "split" && mode !== "merge")
			)
				return reply(400);
			const result = await correctConversation(db, actor, mailboxId, {
				operationId,
				sourceId,
				revision,
				...(mode === "split"
					? { kind: mode, logicalId: selection }
					: { kind: mode, targetId: selection }),
			});
			return reply(result.status, result.data);
		}
		if (kind === "conversation") {
			const { conversationId, offset = 0, revision } = parsed.value;
			if (
				(id !== undefined && !uuid(id)) ||
				(conversationId !== undefined && !uuid(conversationId)) ||
				Boolean(id) === Boolean(conversationId) ||
				typeof offset !== "number" ||
				!Number.isSafeInteger(offset) ||
				offset < 0 ||
				offset > 10000 ||
				(revision !== undefined &&
					(typeof revision !== "string" || !/^[a-f0-9]{64}$/.test(revision)))
			)
				return reply(400);
			const result = await readConversation(db, actor, mailboxId, {
				sourceId: id as string | undefined,
				conversationId: conversationId as string | undefined,
				offset,
				revision: revision as string | undefined,
			});
			return reply(result.status, result.data);
		}

		if (kind === "related" && uuid(id)) {
			const result = await relatedMessages(db, actor, mailboxId, id);
			return reply(result.status, result.data);
		}
		if (kind === "reply_seed") {
			const { mode, includeAttachments } = parsed.value;
			if (
				!uuid(id) ||
				(mode !== "reply" && mode !== "reply_all" && mode !== "forward") ||
				typeof includeAttachments !== "boolean"
			)
				return reply(400);
			const result = await replySeed(
				db,
				actor,
				mailboxId,
				id,
				mode,
				includeAttachments,
			);
			return reply(result.status, result.data);
		}
		if (
			kind === "acquire_draft" ||
			kind === "renew_draft" ||
			kind === "release_draft" ||
			kind === "drafts" ||
			kind === "draft_sync" ||
			kind === "draft" ||
			kind === "save_draft" ||
			kind === "discard_draft" ||
			kind === "send_draft"
		) {
			const {
				version,
				content,
				leaseToken,
				leaseRevision,
				scheduledAt,
				followup,
			} = parsed.value;
			if (
				(leaseToken !== undefined && typeof leaseToken !== "string") ||
				(leaseRevision !== undefined && typeof leaseRevision !== "string")
			)
				return reply(400);
			if (kind !== "drafts" && !uuid(id)) return reply(400);
			if (
				kind !== "drafts" &&
				kind !== "draft" &&
				kind !== "draft_sync" &&
				(typeof version !== "number" ||
					!Number.isSafeInteger(version) ||
					version < 0 ||
					version >= 2147483647)
			)
				return reply(400);
			if (kind === "save_draft" && !validMailDraft(content)) return reply(400);
			const operation =
				kind === "drafts"
					? ({ kind } as const)
					: kind === "draft" || kind === "draft_sync"
						? ({ kind, id: id as string } as const)
						: kind === "save_draft"
							? ({
									kind,
									id: id as string,
									version: version as number,
									content:
										content as import("../../../lib/mailboxes/drafts").MailDraft,
								} as const)
							: ({
									kind,
									id: id as string,
									version: version as number,
									scheduledAt,
									followup,
								} as const);
			const result = await draftOperation(db, actor, mailboxId, {
				...operation,
				leaseToken: leaseToken as string | undefined,
				leaseRevision: leaseRevision as string | undefined,
			});
			return reply(result.status, result.data);
		}
		if (
			kind === "redraft_cancelled" &&
			uuid(id) &&
			uuid(parsed.value.operationId)
		) {
			const result = await redraftCancelled(
				db,
				actor,
				mailboxId,
				id as string,
				parsed.value.operationId as string,
			);
			return reply(result.status, result.data);
		}

		if (
			(kind === "conversation_work" || kind === "set_conversation_work") &&
			uuid(parsed.value.conversationId)
		) {
			const { operationId, revision, state } = parsed.value;
			if (
				kind === "set_conversation_work" &&
				(!uuid(operationId) ||
					typeof revision !== "string" ||
					typeof state !== "string" ||
					!["needs_reply", "waiting", "clear"].includes(state))
			)
				return reply(400);
			const result = await conversationWorkOperation(
				db,
				actor,
				mailboxId,
				parsed.value.conversationId,
				kind === "set_conversation_work"
					? {
							id: operationId as string,
							revision: revision as string,
							state: state as WorkState,
						}
					: undefined,
			);
			return reply(result.status, result.data);
		}

		if (kind === "followup_preview" && uuid(id)) {
			const result = await previewFollowup(db, actor, mailboxId, id as string);
			return reply(result.status, result.data);
		}

		if (kind === "outgoing" || (kind === "cancel" && uuid(id))) {
			const result = await outgoing(
				db,
				actor,
				mailboxId,
				kind === "cancel" ? (id as string) : undefined,
				kind === "outgoing" ? parsed.value.beforeId : undefined,
			);
			return result ? reply(200, result) : reply(404);
		}
		if (kind === "send") {
			const result = await queueSend(db, actor, mailboxId, parsed.value);
			return result ? reply(200, result) : reply(400);
		}

		const { assignedToMe, labelId, starredOnly } = parsed.value;
		let result: Awaited<ReturnType<typeof queryInbox>>;
		if (
			kind === "list" &&
			typeof path === "string" &&
			path.length > 0 &&
			path.length <= 1024 &&
			!/[\r\n\0]/.test(path) &&
			typeof query === "string" &&
			query.length <= 200 &&
			!query.includes("\0") &&
			query.trim().split(/\s+/).length <= 20 &&
			typeof unreadOnly === "boolean" &&
			(assignedToMe === undefined || typeof assignedToMe === "boolean") &&
			(starredOnly === undefined || typeof starredOnly === "boolean") &&
			(labelId === undefined || uuid(labelId)) &&
			typeof offset === "number" &&
			Number.isSafeInteger(offset) &&
			offset >= 0 &&
			offset <= 10000
		) {
			result = await queryInbox(db, actor, mailboxId, {
				kind,
				path,
				query,
				unreadOnly,
				assignedToMe: assignedToMe === true,
				starredOnly: starredOnly === true,
				labelId: labelId as string | undefined,
				offset,
			});
		} else if (kind === "folders")
			result = await queryInbox(db, actor, mailboxId, { kind });
		else if (kind === "detail" && uuid(id))
			result = await queryInbox(db, actor, mailboxId, { kind, id });
		else if (
			kind === "attachment" &&
			uuid(id) &&
			typeof index === "number" &&
			Number.isSafeInteger(index) &&
			index >= 0 &&
			index < 100
		) {
			result = await queryInbox(db, actor, mailboxId, { kind, id, index });
			if (
				result &&
				("missingMessage" in result || "missingAttachment" in result)
			)
				return reply(404, result);
			if (!result || !("attachment" in result)) return reply(404);
			const a = result.attachment;
			if (!a) return reply(404);
			return new NextResponse(Buffer.from(a.data, "base64"), {
				headers: attachmentDownloadHeaders({
					safeFilename: a.name,
					mimeType: a.type,
					size: a.size,
				}),
			});
		} else if (kind === "mark" && uuid(id) && typeof unread === "boolean")
			result = await queryInbox(db, actor, mailboxId, { kind, id, unread });
		else return reply(400);
		if (result && "missingMessage" in result)
			return reply(404, { missingMessage: true });
		if (result && "message" in result && result.message === null)
			return reply(404, { missingMessage: true });
		return result ? reply(200, result) : reply(404);
	} catch {
		return reply(503);
	}
}

export { handle as GET, handle as POST };
