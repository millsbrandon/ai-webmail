import type { WebmailDatabase } from "@ai-webmail/db/client";
import { mailboxes, sourceLearningBlocks } from "@ai-webmail/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";

const uuid = (value: unknown): value is string =>
	typeof value === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);

/** Counts source-linked rows under the mailbox lock. No retained text or values leave the database. */
export async function readSourceRetentionInventory(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	intentId: string,
) {
	if (!uuid(box) || !uuid(intentId)) return { status: 400 as const };
	box = box.toLowerCase();
	intentId = intentId.toLowerCase();
	return db.transaction(async (tx) => {
		await tx.execute(sql`set local statement_timeout='5s'`);
		if (!(await getAccessibleMailbox(tx, a, box, "read")))
			return { status: 404 as const };
		await tx
			.select({ id: mailboxes.id })
			.from(mailboxes)
			.where(
				and(
					eq(mailboxes.organizationId, a.organizationId),
					eq(mailboxes.id, box),
				),
			)
			.for("update");
		if (!(await getAccessibleMailbox(tx, a, box, "read", true)))
			return { status: 404 as const };
		const [block] = await tx
			.select({
				operationId: sourceLearningBlocks.operationId,
				erasedAt: sourceLearningBlocks.erasedAt,
			})
			.from(sourceLearningBlocks)
			.where(
				and(
					eq(sourceLearningBlocks.organizationId, a.organizationId),
					eq(sourceLearningBlocks.mailboxId, box),
					eq(sourceLearningBlocks.intentId, intentId),
					eq(sourceLearningBlocks.senderId, a.userId),
				),
			)
			.limit(1);
		if (!block) return { status: 404 as const };
		const result = await tx.execute<{
			assessments: number;
			selectedAssessments: number;
			events: number;
			observations: number;
			observationReceipts: number;
			candidates: number;
			candidatePayloads: number;
			captures: number;
			runs: number;
			hints: number;
			dismissals: number;
			origins: number;
			proposals: number;
			pendingProposals: number;
			consentHeads: number;
			consentRevisions: number;
			approvalValues: number;
			approvalPayloads: number;
			approvalDecisions: number;
		}>(sql`
  with
  assessments as (select id, selected_text is not null as has_text from app.source_privacy_assessments where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${intentId} limit 1001),
  events as (select id from app.reviewed_learning_events where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${intentId} limit 1001),
  observations as (select id from app.learning_observations where organization_id=${a.organizationId} and mailbox_id=${box} and source_type='outbox_snapshot' and source_id=${intentId} limit 1001),
  observation_receipts as (select 1 from app.learning_observation_receipts where organization_id=${a.organizationId} and mailbox_id=${box} and source_type='outbox_snapshot' and source_id=${intentId} limit 1001),
  candidates as (select id, selected_text is not null as has_text from app.reviewed_candidate_revisions where organization_id=${a.organizationId} and mailbox_id=${box} and event_id in (select id from events) limit 1001),
  captures as (select id from app.reviewed_capture_receipts where organization_id=${a.organizationId} and mailbox_id=${box} and revision_id in (select id from candidates) limit 1001),
  runs as (select id from app.extraction_runs where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${intentId} limit 1001),
  hints as (select 1 from app.extraction_hints where organization_id=${a.organizationId} and mailbox_id=${box} and run_id in (select id from runs) limit 8001),
  dismissals as (select 1 from app.extraction_hint_dismissals where organization_id=${a.organizationId} and mailbox_id=${box} and run_id in (select id from runs) limit 8001),
  origins as (select 1 from app.extraction_proposal_origins where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${intentId} limit 1001),
  proposals as (select id,content is not null as has_content from app.fact_proposal_revisions where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${intentId} limit 1001),
  consent_heads as (select id from app.source_consent_heads where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${intentId} limit 1001),
  consent_revisions as (select 1 from app.source_consent_revisions where organization_id=${a.organizationId} and mailbox_id=${box} and head_id in (select id from consent_heads) limit 1001),
  approval_values as (select fact_id,value_minor is not null as has_value from app.policy_approval_values where organization_id=${a.organizationId} and mailbox_id=${box} and intent_id=${intentId} limit 1001),
  approval_decisions as (select 1 from app.policy_approval_decisions where organization_id=${a.organizationId} and mailbox_id=${box} and fact_id in (select fact_id from approval_values) limit 2001)
  select (select count(*)::int from assessments) assessments,
   (select count(*)::int from assessments where has_text) "selectedAssessments",
   (select count(*)::int from events) events,
   (select count(*)::int from observations) observations,
   (select count(*)::int from observation_receipts) "observationReceipts",
   (select count(*)::int from candidates) candidates,
 (select count(*)::int from candidates where has_text) "candidatePayloads",
   (select count(*)::int from captures) captures,
   (select count(*)::int from runs) runs,
   (select count(*)::int from hints) hints,
   (select count(*)::int from dismissals) dismissals,
   (select count(*)::int from origins) origins,
   (select count(*)::int from proposals) proposals,
   (select count(*)::int from proposals where has_content) "pendingProposals",
   (select count(*)::int from consent_heads) "consentHeads",
   (select count(*)::int from consent_revisions) "consentRevisions",
   (select count(*)::int from approval_values) "approvalValues",
 (select count(*)::int from approval_values where has_value) "approvalPayloads",
   (select count(*)::int from approval_decisions) "approvalDecisions"
  `);
		const counts = result.rows[0];
		const limited = Object.entries(counts).some(
			([key, value]) =>
				value >
				(key === "hints" || key === "dismissals"
					? 8000
					: key === "approvalDecisions"
						? 2000
						: 1000),
		);
		return {
			status: 200 as const,
			operationId: block.operationId,
			intentId,
			counts,
			limited,
			attributablePayloadsErased: !!block.erasedAt,
			complete: false as const,
			erased: false as const,
		};
	});
}
