import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	knowledgeOperations,
	knowledgeRevisions,
	knowledgeSources,
	mailboxes,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

// Deliberately disconnected: no URL fetcher, mail extraction, model or send adapter.
const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const text = (v: unknown, max: number): v is string =>
	typeof v === "string" &&
	v.trim().length > 0 &&
	Buffer.byteLength(v) <= max &&
	!Array.from(v).some(
		(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
	);
const instant = (v: unknown): v is string =>
	typeof v === "string" &&
	/^\d{4}-/.test(v) &&
	Number.isFinite(Date.parse(v)) &&
	new Date(v).toISOString() === v;
type Content = {
	title: string;
	body: string;
	evidence: string;
	validFrom: string;
	validUntil: string;
};
export type KnowledgeCommand = {
	operationId: string;
	sourceId: string;
	expectedVersion: number;
	reason: string;
} & (
	| { action: "create"; kind: "faq" | "template"; content: Content }
	| { action: "revise"; content: Content }
	| { action: "approve"; revisionId: string; approvedUntil: string }
	| { action: "revoke" }
);
export function parseKnowledgeCommand(value: unknown): KnowledgeCommand | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const v = value as Record<string, unknown>;
	if (
		!uuid(v.operationId) ||
		!uuid(v.sourceId) ||
		!Number.isSafeInteger(v.expectedVersion) ||
		Number(v.expectedVersion) < 0 ||
		!text(v.reason, 1000)
	)
		return null;
	const base = {
		operationId: v.operationId,
		sourceId: v.sourceId,
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
	};
	if (v.action === "create" || v.action === "revise") {
		if (
			v.action === "create" &&
			(v.expectedVersion !== 0 ||
				!["faq", "template"].includes(v.kind as string))
		)
			return null;
		if (!v.content || typeof v.content !== "object" || Array.isArray(v.content))
			return null;
		const c = v.content as Record<string, unknown>;
		if (
			!text(c.title, 400) ||
			!text(c.body, 16384) ||
			!text(c.evidence, 1000) ||
			!instant(c.validFrom) ||
			!instant(c.validUntil) ||
			c.validUntil <= c.validFrom
		)
			return null;
		const content = {
			title: c.title,
			body: c.body,
			evidence: c.evidence,
			validFrom: c.validFrom,
			validUntil: c.validUntil,
		};
		return v.action === "create"
			? {
					...base,
					action: v.action,
					kind: v.kind as "faq" | "template",
					content,
				}
			: { ...base, action: v.action, content };
	}
	if (v.action === "approve" && uuid(v.revisionId) && instant(v.approvedUntil))
		return {
			...base,
			action: v.action,
			revisionId: v.revisionId,
			approvedUntil: v.approvedUntil,
		};
	if (v.action === "revoke") return { ...base, action: v.action };
	return null;
}
class ReceiptConflict extends Error {}
/** Owner decision plus explicit mailbox grant required; owner status never grants content access. */
export async function changeKnowledge(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: unknown,
) {
	const command = parseKnowledgeCommand(input);
	if (!command || !uuid(mailboxId)) return { status: 400 };
	const requestHash = createHash("sha256")
		.update(JSON.stringify(command))
		.digest("hex");
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read")))
				return { status: 404 };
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
			if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)))
				return { status: 404 };
			const [owner] = await tx
				.select()
				.from(organizationMemberships)
				.where(
					and(
						eq(organizationMemberships.organizationId, actor.organizationId),
						eq(organizationMemberships.userId, actor.userId),
						eq(organizationMemberships.role, "owner"),
					),
				)
				.for("share");
			if (!owner) return { status: 404 };
			const [receipt] = await tx
				.select()
				.from(knowledgeOperations)
				.where(eq(knowledgeOperations.id, command.operationId));
			if (receipt)
				return receipt.organizationId === actor.organizationId &&
					receipt.mailboxId === mailboxId &&
					receipt.actorId === actor.userId &&
					receipt.requestHash === requestHash
					? {
							status: 200,
							version: receipt.resultingVersion,
							revisionId: receipt.revisionId,
						}
					: { status: 409 };
			const scope = { organizationId: actor.organizationId, mailboxId };
			const where = and(
				eq(knowledgeSources.organizationId, actor.organizationId),
				eq(knowledgeSources.mailboxId, mailboxId),
				eq(knowledgeSources.id, command.sourceId),
			);
			const [source] = await tx.select().from(knowledgeSources).where(where);
			if (command.action === "create") {
				if (source) return { status: 409 };
				const count = await tx
					.select({ n: sql<number>`count(*)::int` })
					.from(knowledgeSources)
					.where(
						and(
							eq(knowledgeSources.organizationId, actor.organizationId),
							eq(knowledgeSources.mailboxId, mailboxId),
						),
					);
				if (count[0].n >= 1000) return { status: 422 };
				const inserted = await tx
					.insert(knowledgeSources)
					.values({
						...scope,
						id: command.sourceId,
						kind: command.kind,
						version: 1,
						createdBy: actor.userId,
					})
					.onConflictDoNothing()
					.returning({ id: knowledgeSources.id });
				if (!inserted.length) return { status: 409 };
			} else if (!source) return { status: 404 };
			else if (
				source.version !== command.expectedVersion ||
				source.status !== "active"
			)
				return { status: 409 };
			const version = command.expectedVersion + 1;
			let revisionId: string | null = null;
			const clock = await tx.execute<{ now: Date }>(
				sql`select clock_timestamp() as now`,
			);
			const now = new Date(clock.rows[0].now);
			if (command.action === "create" || command.action === "revise") {
				const count = await tx
					.select({ n: sql<number>`count(*)::int` })
					.from(knowledgeRevisions)
					.where(
						and(
							eq(knowledgeRevisions.organizationId, actor.organizationId),
							eq(knowledgeRevisions.mailboxId, mailboxId),
							eq(knowledgeRevisions.sourceId, command.sourceId),
						),
					);
				if (count[0].n >= 1000) throw new ReceiptConflict("Revision capacity");
				revisionId = command.operationId;
				const c = command.content;
				const inserted = await tx
					.insert(knowledgeRevisions)
					.values({
						...scope,
						id: revisionId,
						sourceId: command.sourceId,
						title: c.title,
						body: c.body,
						evidence: c.evidence,
						validFrom: new Date(c.validFrom),
						validUntil: new Date(c.validUntil),
						authorId: actor.userId,
					})
					.onConflictDoNothing()
					.returning({ id: knowledgeRevisions.id });
				if (!inserted.length) throw new ReceiptConflict();
				await tx.update(knowledgeSources).set({ version }).where(where);
			} else if (command.action === "approve") {
				const [revision] = await tx
					.select()
					.from(knowledgeRevisions)
					.where(
						and(
							eq(knowledgeRevisions.organizationId, actor.organizationId),
							eq(knowledgeRevisions.mailboxId, mailboxId),
							eq(knowledgeRevisions.sourceId, command.sourceId),
							eq(knowledgeRevisions.id, command.revisionId),
						),
					);
				const until = new Date(command.approvedUntil);
				if (
					!revision ||
					revision.validUntil <= now ||
					until <= now ||
					until.getTime() - now.getTime() > 90 * 86400000
				)
					return { status: 422 };
				revisionId = revision.id;
				await tx
					.update(knowledgeSources)
					.set({
						version,
						approvedRevisionId: revisionId,
						approvedUntil: until,
						approvedBy: actor.userId,
						approvedAt: now,
					})
					.where(where);
			} else
				await tx
					.update(knowledgeSources)
					.set({
						version,
						status: "revoked",
						approvedRevisionId: null,
						approvedUntil: null,
						approvedBy: null,
						approvedAt: null,
					})
					.where(where);
			const inserted = await tx
				.insert(knowledgeOperations)
				.values({
					...scope,
					id: command.operationId,
					sourceId: command.sourceId,
					actorId: actor.userId,
					action: command.action,
					requestHash,
					revisionId,
					resultingVersion: version,
					approvedUntil:
						command.action === "approve"
							? new Date(command.approvedUntil)
							: null,
					reason: command.reason,
				})
				.onConflictDoNothing()
				.returning({ id: knowledgeOperations.id });
			if (!inserted.length) throw new ReceiptConflict();
			return { status: 200, version, revisionId };
		});
	} catch (error) {
		if (error instanceof ReceiptConflict) return { status: 409 };
		throw error;
	}
}
/** Plain-text evidence only. No factual inference, automatic draft, send or cross-source precedence. */
export async function retrieveKnowledge(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	query: unknown,
) {
	if (
		!uuid(mailboxId) ||
		typeof query !== "string" ||
		Buffer.byteLength(query) > 200 ||
		Array.from(query).some((c) => c.charCodeAt(0) < 32)
	)
		return { status: 400 };
	const terms = [
		...new Set(query.trim().toLowerCase().split(/\s+/).filter(Boolean)),
	];
	if (terms.length > 12) return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read")))
			return { status: 404 };
		await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, actor.organizationId),
					eq(mailboxes.id, mailboxId),
				),
			)
			.for("share");
		if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read", true)))
			return { status: 404 };
		const rows = await tx
			.select({
				sourceId: knowledgeSources.id,
				kind: knowledgeSources.kind,
				version: knowledgeSources.version,
				revisionId: knowledgeRevisions.id,
				title: knowledgeRevisions.title,
				body: knowledgeRevisions.body,
				evidence: knowledgeRevisions.evidence,
				authorId: knowledgeRevisions.authorId,
				validFrom: knowledgeRevisions.validFrom,
				validUntil: knowledgeRevisions.validUntil,
				approvedUntil: knowledgeSources.approvedUntil,
				approvedBy: knowledgeSources.approvedBy,
				approvedAt: knowledgeSources.approvedAt,
			})
			.from(knowledgeSources)
			.innerJoin(
				knowledgeRevisions,
				and(
					eq(
						knowledgeRevisions.organizationId,
						knowledgeSources.organizationId,
					),
					eq(knowledgeRevisions.mailboxId, knowledgeSources.mailboxId),
					eq(knowledgeRevisions.sourceId, knowledgeSources.id),
					eq(knowledgeRevisions.id, knowledgeSources.approvedRevisionId),
				),
			)
			.where(
				and(
					eq(knowledgeSources.organizationId, actor.organizationId),
					eq(knowledgeSources.mailboxId, mailboxId),
					eq(knowledgeSources.status, "active"),
					sql`${knowledgeSources.approvedUntil}>statement_timestamp()`,
					sql`${knowledgeRevisions.validFrom}<=statement_timestamp()`,
					sql`${knowledgeRevisions.validUntil}>statement_timestamp()`,
					...terms.map(
						(term) =>
							sql`position(${term} in lower(${knowledgeRevisions.title} || ' ' || ${knowledgeRevisions.body}))>0`,
					),
				),
			)
			.orderBy(knowledgeSources.id)
			.limit(11);
		return { status: 200, rows: rows.slice(0, 10), limited: rows.length > 10 };
	});
}
