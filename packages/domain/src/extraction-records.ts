import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	extractionHintDismissals,
	extractionHints,
	extractionRuns,
	mailboxes,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { extractionVersion } from "./deterministic-extraction";
import { previewCandidateExtraction } from "./extraction-preview";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import { erasedSourceReason } from "./source-retention";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const hash = (v: unknown): v is string =>
	typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const object = (v: unknown): v is Record<string, unknown> =>
	!!v && typeof v === "object" && !Array.isArray(v);
const digest = (v: unknown) =>
	createHash("sha256").update(JSON.stringify(v)).digest("hex");
export function parseExtractionCapture(v: unknown) {
	if (
		!object(v) ||
		Object.keys(v).some(
			(k) => !["intentId", "candidateRevisionId", "previewDigest"].includes(k),
		) ||
		!uuid(v.intentId) ||
		!uuid(v.candidateRevisionId) ||
		!hash(v.previewDigest)
	)
		return null;
	return {
		intentId: v.intentId.toLowerCase(),
		candidateRevisionId: v.candidateRevisionId.toLowerCase(),
		previewDigest: v.previewDigest,
	};
}
export function parseExtractionWithdrawal(v: unknown) {
	if (
		!object(v) ||
		Object.keys(v).some(
			(k) => !["runId", "operationId", "reason"].includes(k),
		) ||
		!uuid(v.runId) ||
		!uuid(v.operationId) ||
		typeof v.reason !== "string" ||
		!v.reason.trim() ||
		Buffer.byteLength(v.reason) > 1000 ||
		Buffer.from(v.reason).toString("utf8") !== v.reason ||
		Array.from(v.reason).some(
			(c) => c.charCodeAt(0) < 32 && ![9, 10, 13].includes(c.charCodeAt(0)),
		)
	)
		return null;
	return {
		runId: v.runId.toLowerCase(),
		operationId: v.operationId.toLowerCase(),
		reason: v.reason,
	};
}
/** A terminal review decision, not erasure or source withdrawal. */
export function parseExtractionDismissal(v: unknown) {
	if (
		!object(v) ||
		Object.keys(v).some(
			(k) => !["runId", "operationId", "reason", "fingerprint"].includes(k),
		) ||
		!hash(v.fingerprint)
	)
		return null;
	const withdrawal = parseExtractionWithdrawal({
		runId: v.runId,
		operationId: v.operationId,
		reason: v.reason,
	});
	return withdrawal ? { ...withdrawal, fingerprint: v.fingerprint } : null;
}
async function clock(db: WebmailDatabase) {
	const r = await db.execute<{ now: Date }>(sql`select clock_timestamp() now`);
	return new Date(r.rows[0].now);
}
async function ownerLock(db: WebmailDatabase, a: MailboxActor, box: string) {
	if (!(await getAccessibleMailbox(db, a, box, "read"))) return false;
	await db
		.select({ id: mailboxes.id })
		.from(mailboxes)
		.where(
			and(
				eq(mailboxes.organizationId, a.organizationId),
				eq(mailboxes.id, box),
			),
		)
		.for("update");
	if (!(await getAccessibleMailbox(db, a, box, "read", true))) return false;
	return !!(
		await db
			.select({ id: organizationMemberships.userId })
			.from(organizationMemberships)
			.where(
				and(
					eq(organizationMemberships.organizationId, a.organizationId),
					eq(organizationMemberships.userId, a.userId),
					eq(organizationMemberships.role, "owner"),
				),
			)
			.for("share")
	)[0];
}
function completePreview(
	p: Awaited<ReturnType<typeof previewCandidateExtraction>>,
) {
	if (
		p.status !== 200 ||
		!p.previewId ||
		!p.candidateRevisionId ||
		!p.candidateVersion ||
		!p.fragmentDigest ||
		!p.assessmentId ||
		!p.eventId ||
		!p.version ||
		!p.hints ||
		p.scanComplete === undefined ||
		!p.expiresAt
	)
		return null;
	return {
		previewDigest: p.previewId,
		candidateRevisionId: p.candidateRevisionId,
		candidateVersion: p.candidateVersion,
		fragmentDigest: p.fragmentDigest,
		assessmentId: p.assessmentId,
		eventId: p.eventId,
		algorithm: p.version,
		hints: p.hints,
		scanComplete: p.scanComplete,
		expiresAt: p.expiresAt,
		outputDigest: digest({
			version: p.version,
			scanComplete: p.scanComplete,
			hints: p.hints,
		}),
	};
}
type Preview = NonNullable<ReturnType<typeof completePreview>>;
type Run = typeof extractionRuns.$inferSelect;
function bound(r: Run, p: Preview) {
	return (
		r.state === "pending_review" &&
		!r.erasedAt &&
		r.algorithm === extractionVersion &&
		r.previewDigest === p.previewDigest &&
		r.candidateRevisionId === p.candidateRevisionId &&
		r.candidateVersion === p.candidateVersion &&
		r.assessmentId === p.assessmentId &&
		r.eventId === p.eventId &&
		r.fragmentDigest === p.fragmentDigest &&
		r.outputDigest === p.outputDigest &&
		r.hintCount === p.hints.length &&
		r.scanComplete === p.scanComplete
	);
}
async function intact(db: WebmailDatabase, r: Run, p: Preview) {
	const rows = await db
		.select()
		.from(extractionHints)
		.where(
			and(
				eq(extractionHints.organizationId, r.organizationId),
				eq(extractionHints.mailboxId, r.mailboxId),
				eq(extractionHints.runId, r.id),
			),
		)
		.orderBy(extractionHints.position)
		.limit(9);
	return (
		rows.length === r.hintCount &&
		rows.every(
			(h, i) =>
				h.position === i &&
				h.fingerprint === p.hints[i]?.fingerprint &&
				isDeepStrictEqual(h.payload, p.hints[i]),
		)
	);
}
async function run(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	id: string,
) {
	return (
		await db
			.select()
			.from(extractionRuns)
			.where(
				and(
					eq(extractionRuns.organizationId, a.organizationId),
					eq(extractionRuns.mailboxId, box),
					eq(extractionRuns.id, id),
				),
			)
			.limit(1)
	)[0];
}
async function dismissals(db: WebmailDatabase, r: Run) {
	const rows = await db
		.select({ fingerprint: extractionHintDismissals.fingerprint })
		.from(extractionHintDismissals)
		.where(
			and(
				eq(extractionHintDismissals.organizationId, r.organizationId),
				eq(extractionHintDismissals.mailboxId, r.mailboxId),
				eq(extractionHintDismissals.runId, r.id),
			),
		)
		.limit(9);
	if (rows.length !== r.dismissalCount) return null;
	return rows.map((row) => row.fingerprint);
}
class ExtractionConflict extends Error {}
const conflict = (e: unknown) =>
	e instanceof ExtractionConflict ||
	(object(e) && object(e.cause) && e.cause.code === "23505");
/** Synchronous retained capture identity, not a model job. Failed/missing output is never regenerated on retry. */
export async function captureExtraction(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) {
	const c = parseExtractionCapture(input);
	if (!c || !uuid(box)) return { status: 400 };
	box = box.toLowerCase();
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await ownerLock(tx, a, box))) return { status: 404 };
			// A lost retained head must not let capture assign a new identity and revive dismissed hints.
			const orphan = await tx.execute(
				sql`select 1 from ${extractionHintDismissals} d left join ${extractionRuns} r on r.id=d.run_id and r.organization_id=d.organization_id and r.mailbox_id=d.mailbox_id where d.organization_id=${a.organizationId} and d.mailbox_id=${box} and r.id is null limit 1`,
			);
			if (orphan.rows.length) return { status: 409 };
			const p = completePreview(
				await previewCandidateExtraction(
					tx,
					a,
					box,
					c.intentId,
					c.candidateRevisionId,
				),
			);
			if (!p) return { status: 404 };
			if (p.previewDigest !== c.previewDigest) return { status: 409 };
			const [existing] = await tx
				.select()
				.from(extractionRuns)
				.where(
					and(
						eq(extractionRuns.organizationId, a.organizationId),
						eq(extractionRuns.mailboxId, box),
						eq(extractionRuns.intentId, c.intentId),
						eq(extractionRuns.candidateRevisionId, c.candidateRevisionId),
						eq(extractionRuns.algorithm, p.algorithm),
					),
				)
				.limit(1);
			const now = await clock(tx);
			if (existing) {
				const expiresAt = new Date(
					Math.min(existing.expiresAt.getTime(), p.expiresAt.getTime()),
				);
				if (
					!bound(existing, p) ||
					existing.createdAt > now ||
					expiresAt <= (await clock(tx))
				)
					return { status: 409 };
				if (!(await intact(tx, existing, p)) || expiresAt <= (await clock(tx)))
					return { status: 409 };

				return {
					status: 200,
					runId: existing.id,
					deduplicated: true,
					state: "pending_review" as const,
					hintCount: existing.hintCount,
					expiresAt,
				};
			}
			const counts = await tx.execute<{ total: number; source: number }>(
				sql`select count(*)::int total,count(*) filter(where intent_id=${c.intentId})::int source from ${extractionRuns} where organization_id=${a.organizationId} and mailbox_id=${box}`,
			);
			if (
				counts.rows[0].total >= 1000 ||
				counts.rows[0].source >= 100 ||
				p.expiresAt <= now
			)
				return { status: 409 };
			const id = randomUUID();
			await tx.insert(extractionRuns).values({
				id,
				organizationId: a.organizationId,
				mailboxId: box,
				intentId: c.intentId,
				candidateRevisionId: p.candidateRevisionId,
				candidateVersion: p.candidateVersion,
				assessmentId: p.assessmentId,
				eventId: p.eventId,
				algorithm: p.algorithm,
				previewDigest: p.previewDigest,
				fragmentDigest: p.fragmentDigest,
				outputDigest: p.outputDigest,
				capturedBy: a.userId,
				createdAt: now,
				expiresAt: p.expiresAt,
				state: "pending_review",
				hintCount: p.hints.length,
				scanComplete: p.scanComplete,
			});
			if (p.hints.length)
				await tx.insert(extractionHints).values(
					p.hints.map((h, position) => ({
						organizationId: a.organizationId,
						mailboxId: box,
						runId: id,
						position,
						fingerprint: h.fingerprint,
						payload: h,
					})),
				);
			if (p.expiresAt <= (await clock(tx))) throw new ExtractionConflict();
			return {
				status: 200,
				runId: id,
				deduplicated: false,
				state: "pending_review" as const,
				hintCount: p.hints.length,
				expiresAt: p.expiresAt,
			};
		});
	} catch (e) {
		if (conflict(e)) return { status: 409 };
		throw e;
	}
}
/** Current proof precedes retained hint fetch. This returns review evidence, never an approved fact. */
export async function readExtraction(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	runId: string,
) {
	if (!uuid(box) || !uuid(runId)) return { status: 400 };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await ownerLock(tx, a, box))) return { status: 404 };
		const r = await run(tx, a, box, runId);
		const now = await clock(tx);
		if (
			r?.state !== "pending_review" ||
			r.erasedAt ||
			r.algorithm !== extractionVersion ||
			r.createdAt > now ||
			r.expiresAt <= now
		)
			return { status: 404 };
		const p = completePreview(
			await previewCandidateExtraction(
				tx,
				a,
				box,
				r.intentId,
				r.candidateRevisionId,
			),
		);
		if (!p || !bound(r, p)) return { status: 404 };
		const expiresAt = new Date(
			Math.min(r.expiresAt.getTime(), p.expiresAt.getTime()),
		);
		if (expiresAt <= (await clock(tx))) return { status: 404 };
		const dismissed = await dismissals(tx, r);
		if (
			!dismissed ||
			dismissed.some((f) => !p.hints.some((h) => h.fingerprint === f))
		)
			return { status: 404 };
		if (expiresAt <= (await clock(tx))) return { status: 404 };
		if (!(await intact(tx, r, p)) || expiresAt <= (await clock(tx)))
			return { status: 404 };
		return {
			status: 200,
			runId: r.id,
			state: "pending_review" as const,
			reviewOnly: true as const,
			canPromote: false as const,
			algorithm: r.algorithm,
			candidateRevisionId: r.candidateRevisionId,
			assessmentId: r.assessmentId,
			capturedAt: r.createdAt,
			expiresAt,
			hints: p.hints.filter((h) => !dismissed.includes(h.fingerprint)),
			originalHintCount: r.hintCount,
			dismissedFingerprints: dismissed.sort(),
			scanComplete: p.scanComplete,
		};
	});
}
/** Terminal metadata survives source/hint loss; withdrawal remains available at capacity and after expiry. */
export async function withdrawExtraction(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) {
	const c = parseExtractionWithdrawal(input);
	if (!c || !uuid(box)) return { status: 400 };
	const requestHash = digest(c);
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await ownerLock(tx, a, box))) return { status: 404 };
			const r = await run(tx, a, box, c.runId);
			if (!r) return { status: 404 };
			if (r.state === "withdrawn")
				return r.withdrawalOperationId === c.operationId &&
					r.withdrawalHash === requestHash &&
					r.withdrawnBy === a.userId
					? { status: 200, runId: r.id, replayed: true }
					: { status: 409 };
			await tx
				.update(extractionRuns)
				.set({
					state: "withdrawn",
					withdrawalOperationId: c.operationId,
					withdrawalHash: requestHash,
					withdrawnBy: a.userId,
					withdrawnAt: await clock(tx),
					withdrawalReason: r.erasedAt ? erasedSourceReason : c.reason,
				})
				.where(eq(extractionRuns.id, r.id));
			await tx.delete(extractionHints).where(eq(extractionHints.runId, r.id));
			return { status: 200, runId: r.id, replayed: false };
		});
	} catch (e) {
		if (conflict(e)) return { status: 409 };
		throw e;
	}
}

/** Current owner/read access, source-independent revocation, metadata-only receipt replay. */
export async function dismissExtractionHint(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) {
	const c = parseExtractionDismissal(input);
	if (!c || !uuid(box)) return { status: 400 };
	box = box.toLowerCase();
	const requestHash = digest(c);
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await ownerLock(tx, a, box))) return { status: 404 };
			const [receipt] = await tx
				.select({
					organizationId: extractionHintDismissals.organizationId,
					mailboxId: extractionHintDismissals.mailboxId,
					actorId: extractionHintDismissals.actorId,
					requestHash: extractionHintDismissals.requestHash,
				})
				.from(extractionHintDismissals)
				.where(eq(extractionHintDismissals.operationId, c.operationId));
			if (receipt)
				return receipt.organizationId === a.organizationId &&
					receipt.mailboxId === box &&
					receipt.actorId === a.userId &&
					receipt.requestHash === requestHash
					? {
							status: 200,
							runId: c.runId,
							fingerprint: c.fingerprint,
							replayed: true,
						}
					: { status: 409 };
			const r = await run(tx, a, box, c.runId);
			if (r?.state !== "pending_review" || r.erasedAt) return { status: 404 };
			const dismissed = await dismissals(tx, r);
			if (
				!dismissed ||
				dismissed.includes(c.fingerprint) ||
				r.dismissalCount >= r.hintCount
			)
				return { status: 409 };
			const hints = await tx
				.select({
					fingerprint: extractionHints.fingerprint,
					position: extractionHints.position,
				})
				.from(extractionHints)
				.where(
					and(
						eq(extractionHints.organizationId, a.organizationId),
						eq(extractionHints.mailboxId, box),
						eq(extractionHints.runId, r.id),
					),
				)
				.orderBy(extractionHints.position)
				.limit(9);
			if (
				hints.length !== r.hintCount ||
				hints.some((h, i) => h.position !== i) ||
				dismissed.some((f) => !hints.some((h) => h.fingerprint === f))
			)
				return { status: 409 };
			if (!hints.some((h) => h.fingerprint === c.fingerprint))
				return { status: 404 };
			await tx.insert(extractionHintDismissals).values({
				operationId: c.operationId,
				organizationId: a.organizationId,
				mailboxId: box,
				runId: r.id,
				fingerprint: c.fingerprint,
				requestHash,
				actorId: a.userId,
				reason: c.reason,
				createdAt: await clock(tx),
			});
			await tx
				.update(extractionRuns)
				.set({ dismissalCount: r.dismissalCount + 1 })
				.where(eq(extractionRuns.id, r.id));
			return {
				status: 200,
				runId: r.id,
				fingerprint: c.fingerprint,
				replayed: false,
			};
		});
	} catch (e) {
		if (conflict(e)) return { status: 409 };
		throw e;
	}
}
