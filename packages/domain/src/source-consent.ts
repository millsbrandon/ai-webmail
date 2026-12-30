import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	sourceConsentHeads,
	sourceConsentRevisions,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { decisionScopeDigest, parseDecisionScope } from "./decision-authority";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import {
	readSenderSourceFragment,
	readSharedSourceFragment,
} from "./source-privacy";

import {
	erasedSourceReason,
	sourceErasedAt,
	sourceLearningBlocked,
} from "./source-retention";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const hash = (v: unknown): v is string =>
	typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const object = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);
const digest = (v: string) => createHash("sha256").update(v).digest("hex");
function consentScope(v: unknown) {
	if (
		object(v) &&
		Object.keys(v).some(
			(k) =>
				![
					"venueId",
					"audience",
					"subject",
					"unit",
					"currency",
					"currencyMinorDigits",
					"tax",
					"minimumQuantity",
					"conditionKind",
				].includes(k),
		)
	)
		return null;
	return parseDecisionScope(v);
}
export function parseSourceConsentCommand(v: unknown) {
	if (
		!object(v) ||
		!uuid(v.operationId) ||
		!uuid(v.intentId) ||
		!Number.isSafeInteger(v.expectedVersion) ||
		Number(v.expectedVersion) < 0 ||
		typeof v.reason !== "string" ||
		!v.reason.trim() ||
		Buffer.byteLength(v.reason) > 1000 ||
		Buffer.from(v.reason).toString("utf8") !== v.reason ||
		Array.from(v.reason).some(
			(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
		)
	)
		return null;
	const base = {
		operationId: v.operationId.toLowerCase(),
		intentId: v.intentId.toLowerCase(),
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
	};
	if (v.action === "withdraw" && hash(v.scopeDigest))
		return { ...base, action: "withdraw" as const, scopeDigest: v.scopeDigest };
	const scope = consentScope(v.scope);

	if (
		v.action !== "grant" ||
		v.permitDerivedStructuredPolicy !== true ||
		!scope ||
		!uuid(v.assessmentId) ||
		!Number.isSafeInteger(v.assessmentVersion) ||
		Number(v.assessmentVersion) < 1 ||
		!hash(v.fragmentDigest) ||
		typeof v.expiresAt !== "string" ||
		!Number.isFinite(Date.parse(v.expiresAt)) ||
		new Date(v.expiresAt).toISOString() !== v.expiresAt
	)
		return null;
	return {
		...base,
		action: "grant" as const,
		scope,
		scopeDigest: decisionScopeDigest(scope),
		assessmentId: v.assessmentId.toLowerCase(),
		assessmentVersion: Number(v.assessmentVersion),
		fragmentDigest: v.fragmentDigest,
		expiresAt: v.expiresAt,
		permitDerivedStructuredPolicy: true as const,
	};
}
async function clock(db: WebmailDatabase) {
	const r = await db.execute<{ now: Date }>(
		sql`select clock_timestamp() as now`,
	);
	return new Date(r.rows[0].now);
}
async function lockBox(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
) {
	if (!(await getAccessibleMailbox(db, actor, mailboxId, "read"))) return false;
	await db
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.where(
			and(
				eq(mailboxes.organizationId, actor.organizationId),
				eq(mailboxes.id, mailboxId),
			),
		)
		.for("update");
	return !!(await getAccessibleMailbox(db, actor, mailboxId, "read", true));
}
async function head(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	intentId: string,
	scopeDigest: string,
) {
	return (
		await db
			.select()
			.from(sourceConsentHeads)
			.where(
				and(
					eq(sourceConsentHeads.organizationId, actor.organizationId),
					eq(sourceConsentHeads.mailboxId, mailboxId),
					eq(sourceConsentHeads.intentId, intentId),
					eq(sourceConsentHeads.scopeDigest, scopeDigest),
				),
			)
			.limit(1)
	)[0];
}
class ConsentConflict extends Error {}
/** Explicit sender permission for separately approved structured facts only. Not factual approval, model permission or a send authorization. */
export async function changeSourceConsent(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: unknown,
) {
	const c = parseSourceConsentCommand(input);
	if (!c || !uuid(mailboxId)) return { status: 400 };
	const requestHash = digest(JSON.stringify(c));
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await lockBox(tx, actor, mailboxId))) return { status: 404 };
			if (
				c.action === "grant" &&
				(await sourceLearningBlocked(tx, actor, mailboxId, c.intentId))
			)
				return { status: 404 };
			const current = await head(
				tx,
				actor,
				mailboxId,
				c.intentId,
				c.scopeDigest,
			);
			if (current && current.senderId !== actor.userId) return { status: 404 };
			// A retained head independently identifies the sender after source/evidence deletion.
			const source =
				c.action === "grant"
					? await readSenderSourceFragment(tx, actor, mailboxId, c.intentId)
					: null;
			if (
				c.action === "grant" &&
				(source?.status !== 200 || source.assessorId !== actor.userId)
			)
				return { status: 404 };
			if (c.action === "withdraw" && !current) return { status: 404 };
			const [receipt] = await tx
				.select({
					id: sourceConsentRevisions.id,
					headId: sourceConsentRevisions.headId,
					requestHash: sourceConsentRevisions.requestHash,
					version: sourceConsentRevisions.version,
				})
				.from(sourceConsentRevisions)
				.where(eq(sourceConsentRevisions.id, c.operationId));
			if (receipt)
				return current &&
					receipt.headId === current.id &&
					receipt.requestHash === requestHash
					? {
							status: 200,
							revisionId: receipt.id,
							version: receipt.version,
							replayed: true,
						}
					: { status: 409 };
			if ((current?.version ?? 0) !== c.expectedVersion || current?.terminal)
				return { status: 409 };
			const count = await tx.execute<{ n: number }>(
				sql`select greatest((select count(*)::integer from ${sourceConsentRevisions} where organization_id=${actor.organizationId} and mailbox_id=${mailboxId}), (select count(*)::integer from ${sourceConsentHeads} where organization_id=${actor.organizationId} and mailbox_id=${mailboxId})) n`,
			);
			const atCapacity =
				(current?.version ?? 0) >= 100 || count.rows[0].n >= 1000;
			if (atCapacity && c.action === "grant") return { status: 409 };
			const now = await clock(tx);
			if (
				c.action === "grant" &&
				(!source ||
					source.assessmentId !== c.assessmentId ||
					source.version !== c.assessmentVersion ||
					source.fragmentDigest !== c.fragmentDigest ||
					!source.expiresAt ||
					new Date(c.expiresAt) <= now ||
					new Date(c.expiresAt) > source.expiresAt)
			)
				return { status: 409 };
			const headId = current?.id ?? randomUUID(),
				version = c.expectedVersion + 1;
			if (current)
				await tx
					.update(sourceConsentHeads)
					.set({ version, terminal: atCapacity })
					.where(eq(sourceConsentHeads.id, current.id));
			else
				await tx.insert(sourceConsentHeads).values({
					id: headId,
					organizationId: actor.organizationId,
					mailboxId,
					intentId: c.intentId,
					senderId: actor.userId,
					scopeDigest: c.scopeDigest,
					version,
				});
			const erasedAt = await sourceErasedAt(tx, actor, mailboxId, c.intentId);
			const [saved] = await tx
				.insert(sourceConsentRevisions)
				.values({
					id: c.operationId,
					organizationId: actor.organizationId,
					mailboxId,
					headId,
					version,
					requestHash,
					reason: erasedAt ? erasedSourceReason : c.reason,
					erasedAt,
					granted: c.action === "grant",
					assessmentId: c.action === "grant" ? c.assessmentId : null,
					assessmentVersion: c.action === "grant" ? c.assessmentVersion : null,
					fragmentDigest: c.action === "grant" ? c.fragmentDigest : null,
					scope: c.action === "grant" ? c.scope : null,
					expiresAt: c.action === "grant" ? new Date(c.expiresAt) : null,
					createdAt: now,
				})
				.onConflictDoNothing()
				.returning({ id: sourceConsentRevisions.id });
			if (!saved) throw new ConsentConflict();
			if (c.action === "grant" && new Date(c.expiresAt) <= (await clock(tx)))
				throw new ConsentConflict();
			return { status: 200, revisionId: saved.id, version, replayed: false };
		});
	} catch (e) {
		if (e instanceof ConsentConflict) return { status: 409 };
		throw e;
	}
}
/** Owner-review metadata only. Caller must keep transaction locks through approval/selection; returned IDs are not transferable authorization. */
export async function loadSourceConsent(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	intentId: string,
	inputScope: unknown,
) {
	const scope = consentScope(inputScope);
	if (!scope || !uuid(mailboxId) || !uuid(intentId)) return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await lockBox(tx, actor, mailboxId))) return { status: 404 };
		if (await sourceLearningBlocked(tx, actor, mailboxId, intentId))
			return { status: 404 };
		const current = await head(
			tx,
			actor,
			mailboxId,
			intentId,
			decisionScopeDigest(scope),
		);
		if (!current || current.terminal) return { status: 404 };
		const [revision] = await tx
			.select()
			.from(sourceConsentRevisions)
			.where(
				and(
					eq(sourceConsentRevisions.headId, current.id),
					eq(sourceConsentRevisions.version, current.version),
				),
			);
		if (
			!revision?.granted ||
			!revision.expiresAt ||
			!revision.assessmentId ||
			!revision.fragmentDigest
		)
			return { status: 404 };
		const stored = consentScope(revision.scope);
		if (!stored || decisionScopeDigest(stored) !== current.scopeDigest)
			return { status: 404 };
		const source = await readSharedSourceFragment(
			tx,
			actor,
			mailboxId,
			intentId,
		);
		const now = await clock(tx);
		if (
			source.status !== 200 ||
			source.assessorId !== current.senderId ||
			source.assessmentId !== revision.assessmentId ||
			source.version !== revision.assessmentVersion ||
			source.fragmentDigest !== revision.fragmentDigest ||
			!source.expiresAt ||
			source.expiresAt <= now ||
			revision.expiresAt <= now ||
			revision.createdAt > now
		)
			return { status: 404 };
		return {
			status: 200,
			consentId: revision.id,
			version: revision.version,
			assessmentId: revision.assessmentId,
			senderId: current.senderId,
			scopeDigest: current.scopeDigest,
			expiresAt: new Date(
				Math.min(revision.expiresAt.getTime(), source.expiresAt.getTime()),
			),
		};
	});
}
