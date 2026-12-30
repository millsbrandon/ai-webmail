import type { WebmailDatabase } from "@ai-webmail/db/client";
import { extractionProposalOrigins } from "@ai-webmail/db/schema";
import { and, eq } from "drizzle-orm";
import { readExtraction } from "./extraction-records";
import type { FactProposal } from "./fact-proposal";
import type { MailboxActor } from "./mailbox-access";

export type ExtractionLink = {
	runId: string;
	hintFingerprint: string;
	confirmInterpretation: true;
};
export function parseExtractionLink(input: unknown): ExtractionLink | null {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		Object.keys(v).some(
			(k) => !["runId", "hintFingerprint", "confirmInterpretation"].includes(k),
		) ||
		typeof v.runId !== "string" ||
		!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v.runId) ||
		typeof v.hintFingerprint !== "string" ||
		!/^[a-f0-9]{64}$/.test(v.hintFingerprint) ||
		v.confirmInterpretation !== true
	)
		return null;
	return {
		runId: v.runId.toLowerCase(),
		hintFingerprint: v.hintFingerprint,
		confirmInterpretation: true,
	};
}
export async function findExtractionOrigin(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	proposalId: string,
) {
	return (
		await db
			.select()
			.from(extractionProposalOrigins)
			.where(
				and(
					eq(extractionProposalOrigins.organizationId, a.organizationId),
					eq(extractionProposalOrigins.mailboxId, box),
					eq(extractionProposalOrigins.proposalId, proposalId),
				),
			)
			.limit(1)
	)[0];
}
/** Called while holding the proposal transaction's mailbox lock. */
export async function validateExtractionLink(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	link: ExtractionLink,
	candidateRevisionId: string,
) {
	const result = await readExtraction(db, a, box, link.runId);
	if (
		result.status !== 200 ||
		result.candidateRevisionId !== candidateRevisionId ||
		!result.expiresAt
	)
		return null;
	const hint = result.hints?.find(
		(h) => h.fingerprint === link.hintFingerprint,
	);
	return hint ? { hint, expiresAt: result.expiresAt } : null;
}
export function matchesHintQuote(
	proposal: FactProposal,
	quoteText: string,
	hint: Awaited<ReturnType<typeof validateExtractionLink>>,
) {
	return (
		!hint ||
		(proposal.quote.start === hint.hint.quote.start &&
			proposal.quote.end === hint.hint.quote.end &&
			proposal.quote.digest === hint.hint.quote.digest &&
			quoteText === hint.hint.quote.text)
	);
}
