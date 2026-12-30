import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	labelOperations,
	mailboxLabels,
	mailMessages,
	messageLabels,
} from "@ai-webmail/db/schema";
import {
	getAccessibleMailbox,
	type MailboxActor,
} from "@ai-webmail/domain/mailbox-access";
import { and, asc, eq, sql } from "drizzle-orm";

type Operation =
	| { kind: "labels"; messageId?: string }
	| ({ operationId: string } & (
			| { kind: "create_label"; id: string; name: string }
			| { kind: "rename_label"; id: string; name: string; version: number }
			| { kind: "delete_label"; id: string; version: number }
			| { kind: "set_label"; id: string; messageId: string; applied: boolean }
	  ));
export function normalizeLabel(value: string) {
	const name = value.normalize("NFKC").trim().replace(/\s+/gu, " ");
	const nameKey = name.toLowerCase();
	if (
		!name ||
		name.length > 64 ||
		nameKey.length > 64 ||
		/[\p{Cc}\p{Cf}]/u.test(value)
	)
		return null;
	return { name, nameKey };
}
export function labelOperation(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	op: Operation,
) {
	return db.transaction(async (tx) => {
		if (op.kind !== "labels")
			await tx.execute(
				sql`select pg_advisory_xact_lock(hashtextextended(${`labels:${actor.organizationId}:${mailboxId}`},0))`,
			);
		const box = await getAccessibleMailbox(
			tx,
			actor,
			mailboxId,
			op.kind === "labels" ? "read" : "labels",
			true,
		);
		if (!box) return { status: 404, data: { error: "Labels unavailable." } };
		if (op.kind !== "labels") {
			const [prior] = await tx
				.select({
					organizationId: labelOperations.organizationId,
					mailboxId: labelOperations.mailboxId,
					actorId: labelOperations.actorId,
					same: sql<boolean>`${labelOperations.payload} = ${JSON.stringify(op)}::jsonb`,
				})
				.from(labelOperations)
				.where(eq(labelOperations.id, op.operationId));
			if (prior)
				return prior.organizationId === actor.organizationId &&
					prior.mailboxId === mailboxId &&
					prior.actorId === actor.userId &&
					prior.same
					? { status: 200, data: { saved: true } }
					: {
							status: 409,
							data: { error: "This label operation was already used." },
						};
		}
		const apply = async () => {
			const scope = and(
				eq(mailboxLabels.organizationId, actor.organizationId),
				eq(mailboxLabels.mailboxId, mailboxId),
			);
			const sourceId =
				op.kind === "labels" || op.kind === "set_label"
					? op.messageId
					: undefined;
			if (sourceId) {
				const [source] = await tx
					.select({ id: mailMessages.id })
					.from(mailMessages)
					.where(
						and(
							eq(mailMessages.organizationId, actor.organizationId),
							eq(mailMessages.mailboxId, mailboxId),
							eq(mailMessages.id, sourceId),
						),
					)
					.for("share");
				if (!source)
					return {
						status: 422,
						data: { error: "This message is no longer available." },
					};
			}
			if (op.kind === "labels") {
				const labels = await tx
					.select({
						id: mailboxLabels.id,
						name: mailboxLabels.name,
						version: mailboxLabels.version,
					})
					.from(mailboxLabels)
					.where(scope)
					.orderBy(asc(mailboxLabels.nameKey), asc(mailboxLabels.id))
					.limit(100);
				const applied = sourceId
					? await tx
							.select({ id: messageLabels.labelId })
							.from(messageLabels)
							.where(
								and(
									eq(messageLabels.organizationId, actor.organizationId),
									eq(messageLabels.mailboxId, mailboxId),
									eq(messageLabels.messageId, sourceId),
								),
							)
					: [];
				return {
					status: 200,
					data: {
						labels,
						applied: applied.map((row) => row.id),
						canManage: box.capabilities.includes("labels"),
					},
				};
			}
			const idScope = and(scope, eq(mailboxLabels.id, op.id));
			const [existing] = await tx.select().from(mailboxLabels).where(idScope);
			const named =
				op.kind === "create_label" || op.kind === "rename_label"
					? normalizeLabel(op.name)
					: null;
			if ((op.kind === "create_label" || op.kind === "rename_label") && !named)
				return {
					status: 400,
					data: {
						error:
							"Use a label name of 1–64 characters without control characters.",
					},
				};
			const audit = async (action: typeof auditEvents.$inferInsert.action) =>
				tx.insert(auditEvents).values({
					id: crypto.randomUUID(),
					organizationId: actor.organizationId,
					actorUserId: actor.userId,
					action,
					targetId: sourceId ? `${sourceId}:${op.id}` : op.id,
				});
			if (op.kind === "create_label") {
				if (!named)
					return { status: 400, data: { error: "Invalid label name." } };
				if (existing)
					return existing.nameKey === named?.nameKey
						? { status: 200, data: { saved: true } }
						: {
								status: 409,
								data: { error: "This label operation was already used." },
							};
				const [count] = await tx
					.select({ n: sql<number>`count(*)::int` })
					.from(mailboxLabels)
					.where(scope);
				if (count.n >= 100)
					return {
						status: 422,
						data: { error: "This mailbox has reached its 100-label limit." },
					};
				const added = await tx
					.insert(mailboxLabels)
					.values({
						id: op.id,
						organizationId: actor.organizationId,
						mailboxId,
						...named,
					})
					.onConflictDoNothing()
					.returning({ id: mailboxLabels.id });
				if (!added.length)
					return {
						status: 409,
						data: { error: "A label with this name already exists." },
					};
				await audit("label.created");
				return { status: 200, data: { saved: true } };
			}
			if (!existing)
				return {
					status: 422,
					data: { error: "Label unavailable. Reload labels." },
				};
			if (op.kind === "set_label") {
				const linkScope = and(
					eq(messageLabels.organizationId, actor.organizationId),
					eq(messageLabels.mailboxId, mailboxId),
					eq(messageLabels.messageId, op.messageId),
					eq(messageLabels.labelId, op.id),
				);
				const changed = op.applied
					? await tx
							.insert(messageLabels)
							.values({
								organizationId: actor.organizationId,
								mailboxId,
								messageId: op.messageId,
								labelId: op.id,
							})
							.onConflictDoNothing()
							.returning({ id: messageLabels.labelId })
					: await tx
							.delete(messageLabels)
							.where(linkScope)
							.returning({ id: messageLabels.labelId });
				if (changed.length) await audit("message.labels_changed");
				return { status: 200, data: { saved: true } };
			}
			if (
				!Number.isSafeInteger(op.version) ||
				op.version < 1 ||
				op.version >= 2147483647
			)
				return { status: 400, data: { error: "Invalid label version." } };
			if (existing.version !== op.version)
				return {
					status: 409,
					data: { error: "Label changed. Reload before editing." },
				};
			if (op.kind === "delete_label") {
				await tx.delete(mailboxLabels).where(idScope);
				await audit("label.deleted");
				return { status: 200, data: { saved: true } };
			}
			if (!named)
				return { status: 400, data: { error: "Invalid label name." } };
			if (existing.name === named.name)
				return { status: 200, data: { saved: true } };
			const [duplicate] = await tx
				.select({ id: mailboxLabels.id })
				.from(mailboxLabels)
				.where(and(scope, eq(mailboxLabels.nameKey, named.nameKey)));
			if (duplicate && duplicate.id !== op.id)
				return {
					status: 409,
					data: { error: "A label with this name already exists." },
				};
			await tx
				.update(mailboxLabels)
				.set({ ...named, version: existing.version + 1 })
				.where(idScope);
			await audit("label.renamed");
			return { status: 200, data: { saved: true } };
		};
		const result = await apply();
		if (op.kind !== "labels" && result.status === 200)
			await tx.insert(labelOperations).values({
				id: op.operationId,
				organizationId: actor.organizationId,
				mailboxId,
				actorId: actor.userId,
				payload: op,
			});
		return result;
	});
}
