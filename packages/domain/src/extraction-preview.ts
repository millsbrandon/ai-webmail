import { createHash } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import { sql } from "drizzle-orm";
import { extractMoneyHints } from "./deterministic-extraction";
import type { MailboxActor } from "./mailbox-access";
import { readReviewedCandidate } from "./reviewed-capture";

const uuid = (v: unknown): v is string =>
	typeof v === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const digest = (v: unknown) =>
	createHash("sha256").update(JSON.stringify(v)).digest("hex");
/** Owner-only disconnected preview of the exact current shared candidate; never a persisted job or approved fact. */
export async function previewCandidateExtraction(
	db: WebmailDatabase,
	actor: MailboxActor,
	mailboxId: string,
	intentId: string,
	candidateRevisionId: string,
) {
	if (!uuid(mailboxId) || !uuid(intentId) || !uuid(candidateRevisionId))
		return { status: 400 };
	mailboxId = mailboxId.toLowerCase();
	intentId = intentId.toLowerCase();
	candidateRevisionId = candidateRevisionId.toLowerCase();
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		const source = await readReviewedCandidate(tx, actor, mailboxId, intentId);
		if (
			source.status !== 200 ||
			source.revisionId !== candidateRevisionId ||
			!source.expiresAt ||
			!source.assessmentId ||
			!source.eventId ||
			!source.version
		)
			return { status: 404 };
		const preview = extractMoneyHints(source.fragment, source.fragmentDigest);
		if (!preview) return { status: 409 };
		const r = await tx.execute<{ now: Date }>(
				sql`select clock_timestamp() now`,
			),
			checkedAt = new Date(r.rows[0].now);
		if (source.expiresAt <= checkedAt) return { status: 404 };
		const binding = [
			actor.organizationId.toLowerCase(),
			mailboxId,
			intentId,
			candidateRevisionId,
			source.assessmentId,
			preview.version,
			preview.fragmentDigest,
		];
		return {
			status: 200,
			state: "pending_review" as const,
			reviewOnly: true as const,
			canPromote: false as const,
			persisted: false as const,
			modelCalls: 0 as const,
			version: preview.version,
			previewId: digest(binding),
			candidateRevisionId,
			candidateVersion: source.version,
			fragmentDigest: preview.fragmentDigest,
			assessmentId: source.assessmentId,
			eventId: source.eventId,
			checkedAt,
			expiresAt: source.expiresAt,
			limited: preview.limited,
			scanComplete: preview.scanComplete,
			hints: preview.hints.map((h) => ({
				...h,
				fingerprint: digest([...binding, h.fingerprint]),
			})),
		};
	});
}
