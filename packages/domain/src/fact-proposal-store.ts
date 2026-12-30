import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	extractionProposalOrigins,
	factProposalRevisions,
	mailboxes,
	organizationMemberships,
} from "@ai-webmail/db/schema";
import { and, desc, eq, sql } from "drizzle-orm";
import {
	findExtractionOrigin,
	matchesHintQuote,
	parseExtractionLink,
	validateExtractionLink,
} from "./extraction-origin";
import { parseFactProposal, prepareFactProposal } from "./fact-proposal";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import { readReviewedCandidate } from "./reviewed-capture";
import { erasedSourceReason, sourceErasedAt } from "./source-retention";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export function parseFactProposalCommand(input: unknown) {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		!uuid(v.operationId) ||
		!uuid(v.proposalId) ||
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
		proposalId: v.proposalId.toLowerCase(),
		expectedVersion: Number(v.expectedVersion),
		reason: v.reason,
	};
	if (v.action === "withdraw")
		return v.extraction === undefined
			? { ...base, action: "withdraw" as const }
			: null;
	const extraction =
		v.extraction === undefined ? undefined : parseExtractionLink(v.extraction);
	if (extraction === null) return null;
	const content = parseFactProposal(v.content);
	if (
		v.action !== "propose" ||
		!uuid(v.intentId) ||
		!uuid(v.candidateRevisionId) ||
		!content
	)
		return null;
	return {
		...base,
		action: "propose" as const,
		intentId: v.intentId.toLowerCase(),
		candidateRevisionId: v.candidateRevisionId.toLowerCase(),
		content,
		...(extraction ? { extraction } : {}),
	};
}
async function ownerLock(
	tx: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
) {
	if (!(await getAccessibleMailbox(tx, actor, mailboxId, "read"))) return false;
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
		return false;
	const [owner] = await tx
		.select({ id: organizationMemberships.userId })
		.from(organizationMemberships)
		.where(
			and(
				eq(organizationMemberships.organizationId, actor.organizationId),
				eq(organizationMemberships.userId, actor.userId),
				eq(organizationMemberships.role, "owner"),
			),
		)
		.for("share");
	return !!owner;
}
async function latest(
	tx: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	proposalId: string,
) {
	return (
		await tx
			.select({
				id: factProposalRevisions.id,
				version: factProposalRevisions.version,
				erasedAt: factProposalRevisions.erasedAt,
				intentId: factProposalRevisions.intentId,
				candidateRevisionId: factProposalRevisions.candidateRevisionId,
				state: factProposalRevisions.state,
				terminal: factProposalRevisions.terminal,
				actorId: factProposalRevisions.actorId,
				createdAt: factProposalRevisions.createdAt,
				extractionRunId: factProposalRevisions.extractionRunId,
				extractionFingerprint: factProposalRevisions.extractionFingerprint,
			})
			.from(factProposalRevisions)
			.where(
				and(
					eq(factProposalRevisions.organizationId, actor.organizationId),
					eq(factProposalRevisions.mailboxId, mailboxId),
					eq(factProposalRevisions.proposalId, proposalId),
				),
			)
			.orderBy(desc(factProposalRevisions.version))
			.limit(1)
	)[0];
}
async function now(tx: WebmailDatabase) {
	const r = await tx.execute<{ now: Date }>(
		sql`select clock_timestamp() as now`,
	);
	return new Date(r.rows[0].now);
}
class ProposalConflict extends Error {}
/** Explicit owner extraction proposal. Not approval, adoption, factual authority or model execution. */
export async function changeFactProposal(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	input: unknown,
) {
	const command = parseFactProposalCommand(input);
	if (!command || !uuid(mailboxId)) return { status: 400 };
	const requestHash = digest(JSON.stringify(command));
	try {
		return await db.transaction(async (tx) => {
			await tx.execute(sql`set local statement_timeout='5s'`);
			if (!(await ownerLock(tx, actor, mailboxId))) return { status: 404 };
			const [receipt] = await tx
				.select({
					id: factProposalRevisions.id,
					organizationId: factProposalRevisions.organizationId,
					mailboxId: factProposalRevisions.mailboxId,
					actorId: factProposalRevisions.actorId,
					requestHash: factProposalRevisions.requestHash,
					proposalId: factProposalRevisions.proposalId,
					version: factProposalRevisions.version,
				})
				.from(factProposalRevisions)
				.where(eq(factProposalRevisions.id, command.operationId));
			if (receipt)
				return receipt.organizationId === actor.organizationId &&
					receipt.mailboxId === mailboxId &&
					receipt.actorId === actor.userId &&
					receipt.requestHash === requestHash
					? {
							status: 200,
							revisionId: receipt.id,
							proposalId: receipt.proposalId,
							version: receipt.version,
							replayed: true,
						}
					: { status: 409 };
			const current = await latest(tx, actor, mailboxId, command.proposalId);
			const origin = await findExtractionOrigin(
				tx,
				actor,
				mailboxId,
				command.proposalId,
			);
			if (
				origin &&
				(!current ||
					current.id !== origin.latestRevisionId ||
					current.version !== origin.latestVersion ||
					current.state !== origin.latestState)
			)
				return { status: 409 };
			if (
				!origin &&
				(current?.extractionRunId || current?.extractionFingerprint)
			)
				return { status: 409 };

			if (command.action === "propose") {
				if (
					origin &&
					(!current ||
						current.extractionRunId !== origin.runId ||
						current.extractionFingerprint !== origin.fingerprint ||
						!command.extraction ||
						command.extraction.runId !== origin.runId ||
						command.extraction.hintFingerprint !== origin.fingerprint ||
						command.intentId !== origin.intentId ||
						command.candidateRevisionId !== origin.candidateRevisionId)
				)
					return { status: 409 };
				if (
					!origin &&
					(current?.extractionRunId ||
						current?.extractionFingerprint ||
						(current && command.extraction))
				)
					return { status: 409 };
			}
			if (
				(current?.version ?? 0) !== command.expectedVersion ||
				current?.terminal
			)
				return { status: 409 };
			if (command.action === "withdraw" && !current) return { status: 404 };
			const count = await tx.execute<{ n: number }>(
				sql`select count(*)::integer n from ${factProposalRevisions} where organization_id=${actor.organizationId} and mailbox_id=${mailboxId}`,
			);
			const atCapacity =
				(current?.version ?? 0) >= 100 || count.rows[0].n >= 1000;
			if (atCapacity && command.action !== "withdraw") return { status: 409 };
			const base = {
				id: command.operationId,
				organizationId: actor.organizationId,
				mailboxId,
				proposalId: command.proposalId,
				version: command.expectedVersion + 1,
				actorId: actor.userId,
				requestHash,
				reason: command.reason,
				terminal: atCapacity,
			};
			let expiryAfterWrite: number | null = null;
			if (command.action === "withdraw" && current) {
				const erasedAt = await sourceErasedAt(
					tx,
					actor,
					mailboxId,
					current.intentId,
				);
				const rows = await tx
					.insert(factProposalRevisions)
					.values({
						...base,
						reason: erasedAt ? erasedSourceReason : base.reason,
						erasedAt,
						extractionRunId: current.extractionRunId,
						extractionFingerprint: current.extractionFingerprint,
						intentId: current.intentId,
						candidateRevisionId: current.candidateRevisionId,
						state: "withdrawn",
						createdAt: await now(tx),
					})
					.onConflictDoNothing()
					.returning({ id: factProposalRevisions.id });
				if (!rows.length) throw new ProposalConflict();
			} else if (command.action === "propose") {
				if (current && current.intentId !== command.intentId)
					return { status: 409 };
				const linked = command.extraction
					? await validateExtractionLink(
							tx,
							actor,
							mailboxId,
							command.extraction,
							command.candidateRevisionId,
						)
					: null;
				if (command.extraction && !linked) return { status: 409 };
				const candidate = await readReviewedCandidate(
					tx,
					actor,
					mailboxId,
					command.intentId,
				);
				if (
					candidate.status !== 200 ||
					candidate.revisionId !== command.candidateRevisionId ||
					!candidate.fragment ||
					!candidate.expiresAt
				)
					return { status: 409 };
				const prepared = prepareFactProposal(
					command.content,
					candidate.fragment,
				);
				if (
					!prepared ||
					!matchesHintQuote(prepared.proposal, prepared.quoteText, linked)
				)
					return { status: 409 };
				const expiresAt = Math.min(
					candidate.expiresAt.getTime(),
					linked?.expiresAt.getTime() ?? Infinity,
				);
				expiryAfterWrite = expiresAt;
				if (expiresAt <= (await now(tx)).getTime()) return { status: 409 };
				const encoded = JSON.stringify(prepared.proposal);
				if (Buffer.byteLength(encoded) > 12000) return { status: 400 };
				if (command.extraction && !origin) {
					const retained = await tx.execute<{ n: number }>(
						sql`select count(*)::int n from ${extractionProposalOrigins} where organization_id=${actor.organizationId} and mailbox_id=${mailboxId}`,
					);
					if (retained.rows[0].n >= 1000) return { status: 409 };
					await tx.insert(extractionProposalOrigins).values({
						organizationId: actor.organizationId,
						mailboxId,
						proposalId: command.proposalId,
						runId: command.extraction.runId,
						fingerprint: command.extraction.hintFingerprint,
						intentId: command.intentId,
						candidateRevisionId: command.candidateRevisionId,
						firstRevisionId: command.operationId,
						latestRevisionId: command.operationId,
						latestVersion: 1,
						latestState: "pending_review",
						reviewedBy: actor.userId,
						createdAt: await now(tx),
					});
				}
				const rows = await tx
					.insert(factProposalRevisions)
					.values({
						...base,
						extractionRunId: command.extraction?.runId,
						extractionFingerprint: command.extraction?.hintFingerprint,
						intentId: command.intentId,
						candidateRevisionId: command.candidateRevisionId,
						state: "pending_review",
						content: prepared.proposal,
						contentDigest: digest(encoded),
						quoteText: prepared.quoteText,
						createdAt: await now(tx),
					})
					.onConflictDoNothing()
					.returning({ id: factProposalRevisions.id });
				if (!rows.length) throw new ProposalConflict();
				if (expiresAt <= (await now(tx)).getTime())
					throw new ProposalConflict();
			} else throw new ProposalConflict();
			if (origin) {
				await tx
					.update(extractionProposalOrigins)
					.set({
						latestRevisionId: command.operationId,
						latestVersion: base.version,
						latestState:
							command.action === "withdraw" ? "withdrawn" : "pending_review",
					})
					.where(
						and(
							eq(
								extractionProposalOrigins.organizationId,
								actor.organizationId,
							),
							eq(extractionProposalOrigins.mailboxId, mailboxId),
							eq(extractionProposalOrigins.proposalId, command.proposalId),
						),
					);
				if (
					command.action === "propose" &&
					expiryAfterWrite !== null &&
					expiryAfterWrite <= (await now(tx)).getTime()
				)
					throw new ProposalConflict();
			}
			return {
				status: 200,
				revisionId: command.operationId,
				proposalId: command.proposalId,
				version: command.expectedVersion + 1,
				replayed: false,
			};
		});
	} catch (error) {
		if (error instanceof ProposalConflict) return { status: 409 };
		throw error;
	}
}
/** Proposal visibility remains revocable with the exact candidate/source; no permanent adoption is implied. */
export async function readFactProposal(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	proposalId: string,
) {
	if (!uuid(mailboxId) || !uuid(proposalId)) return { status: 400 as const };
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await ownerLock(tx, actor, mailboxId)))
			return { status: 404 as const };
		const revision = await latest(tx, actor, mailboxId, proposalId);
		if (revision?.state !== "pending_review" || revision.erasedAt)
			return { status: 404 as const };
		const origin = await findExtractionOrigin(tx, actor, mailboxId, proposalId);
		if (
			origin &&
			(revision.id !== origin.latestRevisionId ||
				revision.version !== origin.latestVersion ||
				revision.state !== origin.latestState ||
				revision.extractionRunId !== origin.runId ||
				revision.extractionFingerprint !== origin.fingerprint ||
				revision.intentId !== origin.intentId ||
				revision.candidateRevisionId !== origin.candidateRevisionId)
		)
			return { status: 404 as const };
		if (!origin && (revision.extractionRunId || revision.extractionFingerprint))
			return { status: 404 as const };
		const linked = origin
			? await validateExtractionLink(
					tx,
					actor,
					mailboxId,
					{
						runId: origin.runId,
						hintFingerprint: origin.fingerprint,
						confirmInterpretation: true,
					},
					revision.candidateRevisionId,
				)
			: null;
		if (origin && !linked) return { status: 404 as const };
		const candidate = await readReviewedCandidate(
			tx,
			actor,
			mailboxId,
			revision.intentId,
		);
		if (
			candidate.status !== 200 ||
			candidate.revisionId !== revision.candidateRevisionId ||
			!candidate.fragment ||
			!candidate.expiresAt
		)
			return { status: 404 as const };
		const expiresAt = new Date(
			Math.min(
				candidate.expiresAt.getTime(),
				linked?.expiresAt.getTime() ?? Infinity,
			),
		);
		if (expiresAt <= (await now(tx))) return { status: 404 as const };
		const [payload] = await tx
			.select({
				content: factProposalRevisions.content,
				quoteText: factProposalRevisions.quoteText,
				contentDigest: factProposalRevisions.contentDigest,
			})
			.from(factProposalRevisions)
			.where(
				and(
					eq(factProposalRevisions.id, revision.id),
					eq(factProposalRevisions.organizationId, actor.organizationId),
					eq(factProposalRevisions.mailboxId, mailboxId),
				),
			)
			.limit(1);
		if (!payload) return { status: 404 as const };
		const prepared = prepareFactProposal(payload.content, candidate.fragment);
		if (
			!prepared ||
			!matchesHintQuote(prepared.proposal, prepared.quoteText, linked) ||
			prepared.quoteText !== payload.quoteText ||
			digest(JSON.stringify(prepared.proposal)) !== payload.contentDigest ||
			expiresAt <= (await now(tx))
		)
			return { status: 404 as const };
		return {
			status: 200 as const,
			proposalId,
			intentId: revision.intentId,
			revisionId: revision.id,
			version: revision.version,
			state: "pending_review" as const,
			proposal: prepared.proposal,
			quoteText: prepared.quoteText,
			reviewReasons: prepared.reviewReasons,
			candidateRevisionId: revision.candidateRevisionId,
			assessmentId: candidate.assessmentId,
			sourceReviewerId: candidate.assessorId,
			sourceAuthorship: "unknown" as const,
			sourceAcceptedAt: candidate.sourceAcceptedAt,
			proposedBy: revision.actorId,
			proposedAt: revision.createdAt,
			expiresAt,
			...(origin
				? {
						extraction: {
							runId: origin.runId,
							hintFingerprint: origin.fingerprint,
						},
					}
				: {}),
		};
	});
}
