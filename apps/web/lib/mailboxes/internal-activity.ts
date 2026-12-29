import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	mailboxMemberships,
	mailMessages,
	messageActivity,
	messageAssignments,
	organizationMemberships,
	users,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, asc, desc, eq, sql } from "drizzle-orm";

type Operation =
	| { kind: "activity"; before?: string }
	| { kind: "add_note"; operationId: string; body: string }
	| {
			kind: "assign_message";
			operationId: string;
			assigneeId: string | null;
			version: number;
	  };
export function internalActivity(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	messageId: string,
	operation: Operation,
) {
	return db.transaction(async (tx) => {
		if (
			operation.kind === "add_note" &&
			(!operation.body.trim() ||
				operation.body.length > 4000 ||
				operation.body.includes("\0"))
		)
			return {
				status: 400,
				data: { error: "Enter an internal note of 1–4000 characters." },
			};
		if (
			operation.kind === "assign_message" &&
			(!Number.isSafeInteger(operation.version) ||
				operation.version < 0 ||
				operation.version >= 2147483647)
		)
			return {
				status: 400,
				data: { error: "Invalid assignment version." },
			};
		const capability =
			operation.kind === "activity"
				? "read"
				: operation.kind === "add_note"
					? "notes"
					: "assign";
		const box = await getAccessibleMailbox(
			tx,
			actor,
			mailboxId,
			capability,
			true,
		);
		if (!box)
			return { status: 404, data: { error: "Internal activity unavailable." } };
		const scope = and(
			eq(messageActivity.organizationId, actor.organizationId),
			eq(messageActivity.mailboxId, mailboxId),
			eq(messageActivity.messageId, messageId),
		);
		const assignmentScope = and(
			eq(messageAssignments.organizationId, actor.organizationId),
			eq(messageAssignments.mailboxId, mailboxId),
			eq(messageAssignments.messageId, messageId),
		);
		const [source] = await tx
			.select({ id: mailMessages.id })
			.from(mailMessages)
			.where(
				and(
					eq(mailMessages.organizationId, actor.organizationId),
					eq(mailMessages.mailboxId, mailboxId),
					eq(mailMessages.id, messageId),
				),
			)
			.for("share");
		const [history] = source
			? []
			: await tx
					.select({ id: messageActivity.id })
					.from(messageActivity)
					.where(scope)
					.limit(1);
		if (!source && !history)
			return {
				status: 422,
				data: {
					error:
						"The message is unavailable. Your unsaved note is still in the editor.",
				},
			};
		if (operation.kind === "activity") {
			if (operation.before) {
				const [cursor] = await tx
					.select({ id: messageActivity.id })
					.from(messageActivity)
					.where(and(scope, eq(messageActivity.id, operation.before)));
				if (!cursor)
					return {
						status: 404,
						data: { error: "Internal activity unavailable." },
					};
			}
			const entries = await tx
				.select({
					id: messageActivity.id,
					kind: messageActivity.kind,
					authorName: messageActivity.authorName,
					body: messageActivity.body,
					assigneeName: messageActivity.assigneeName,
					createdAt: messageActivity.createdAt,
				})
				.from(messageActivity)
				.where(
					and(
						scope,
						operation.before
							? sql`(${messageActivity.createdAt},${messageActivity.id}) < (select created_at,id from app.message_activity where id=${operation.before})`
							: undefined,
					),
				)
				.orderBy(desc(messageActivity.createdAt), desc(messageActivity.id))
				.limit(51);
			const candidates = await tx
				.select({ id: users.id, name: users.displayName })
				.from(users)
				.innerJoin(
					mailboxMemberships,
					and(
						eq(mailboxMemberships.userId, users.id),
						eq(mailboxMemberships.organizationId, actor.organizationId),
						eq(mailboxMemberships.mailboxId, mailboxId),
					),
				)
				.innerJoin(
					organizationMemberships,
					and(
						eq(organizationMemberships.userId, users.id),
						eq(organizationMemberships.organizationId, actor.organizationId),
					),
				)
				.where(eq(users.status, "active"))
				.orderBy(asc(users.displayName), asc(users.id))
				.limit(501);
			const [assignment] = await tx
				.select({
					assigneeId: messageAssignments.assigneeId,
					assigneeName: messageAssignments.assigneeName,
					version: messageAssignments.version,
				})
				.from(messageAssignments)
				.where(assignmentScope);
			return {
				status: 200,
				data: {
					entries: entries.slice(0, 50),
					nextCursor: entries.length > 50 ? entries[49].id : null,
					assignment: assignment ?? {
						assigneeId: null,
						assigneeName: null,
						version: 0,
					},
					assigneeAvailable:
						!assignment?.assigneeId ||
						!!(await getAccessibleMailbox(
							tx,
							{ ...actor, userId: assignment.assigneeId },
							mailboxId,
							"read",
						)),
					candidates: candidates.slice(0, 500),
					candidateLimit: candidates.length > 500,
					canNote: box.capabilities.includes("notes"),
					canAssign: box.capabilities.includes("assign"),
					sourceMissing: !source,
				},
			};
		}
		const [author] = await tx
			.select({ name: users.displayName })
			.from(users)
			.where(eq(users.id, actor.userId));
		const [prior] = await tx
			.select()
			.from(messageActivity)
			.where(eq(messageActivity.id, operation.operationId));
		if (prior) {
			const same =
				prior.organizationId === actor.organizationId &&
				prior.mailboxId === mailboxId &&
				prior.messageId === messageId &&
				prior.authorId === actor.userId &&
				prior.kind ===
					(operation.kind === "add_note" ? "note" : "assignment") &&
				(operation.kind === "add_note"
					? prior.body === operation.body
					: prior.assigneeId === operation.assigneeId &&
						prior.assignmentVersion === operation.version + 1);
			return same
				? { status: 200, data: { saved: true } }
				: {
						status: 409,
						data: {
							error:
								"This operation was already recorded with different content. Refresh internal activity before continuing.",
						},
					};
		}
		const createdAt = new Date();
		const event = {
			id: operation.operationId,
			organizationId: actor.organizationId,
			mailboxId,
			messageId,
			authorId: actor.userId,
			authorName: author.name,
			createdAt,
		};
		if (operation.kind === "add_note") {
			const [saved] = await tx
				.insert(messageActivity)
				.values({ ...event, kind: "note", body: operation.body })
				.onConflictDoNothing()
				.returning({ id: messageActivity.id });
			if (!saved)
				return {
					status: 409,
					data: {
						error:
							"The note changed in another request. Refresh before retrying.",
					},
				};
		} else {
			let assigneeName: string | null = null;
			if (operation.assigneeId) {
				if (
					!(await getAccessibleMailbox(
						tx,
						{ ...actor, userId: operation.assigneeId },
						mailboxId,
						"read",
						true,
					))
				)
					return {
						status: 422,
						data: {
							error: "Choose an active member with access to this mailbox.",
						},
					};
				const [target] = await tx
					.select({ name: users.displayName })
					.from(users)
					.where(eq(users.id, operation.assigneeId));
				assigneeName = target.name;
			}
			const [current] = await tx
				.select()
				.from(messageAssignments)
				.where(assignmentScope)
				.for("update");
			if ((current?.version ?? 0) !== operation.version)
				return {
					status: 409,
					data: {
						error:
							"Assignment changed. Reload the latest assignment before saving again.",
					},
				};
			const value = {
				assigneeId: operation.assigneeId,
				assigneeName,
				version: operation.version + 1,
				updatedAt: createdAt,
			};
			const [saved] = current
				? await tx
						.update(messageAssignments)
						.set(value)
						.where(assignmentScope)
						.returning({ version: messageAssignments.version })
				: await tx
						.insert(messageAssignments)
						.values({
							...value,
							organizationId: actor.organizationId,
							mailboxId,
							messageId,
						})
						.onConflictDoNothing()
						.returning({ version: messageAssignments.version });
			if (!saved)
				return {
					status: 409,
					data: {
						error:
							"Assignment changed. Reload the latest assignment before saving again.",
					},
				};
			await tx.insert(messageActivity).values({
				...event,
				kind: "assignment",
				assigneeId: operation.assigneeId,
				assigneeName,
				assignmentVersion: value.version,
			});
		}
		await tx.insert(auditEvents).values({
			actorUserId: actor.userId,
			organizationId: actor.organizationId,
			action:
				operation.kind === "add_note" ? "note.created" : "assignment.changed",
			targetId: operation.operationId,
		});
		return { status: 200, data: { saved: true } };
	});
}
