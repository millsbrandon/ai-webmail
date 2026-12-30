import type { WebmailDatabase } from "@ai-webmail/db/client";
import { mailboxes, sourceLearningBlocks } from "@ai-webmail/db/schema";
import { and, eq, type SQL, sql } from "drizzle-orm";
import { getAccessibleMailbox, type MailboxActor } from "./mailbox-access";
import { erasedSourceReason } from "./source-retention";
import { readSourceRetentionInventory } from "./source-retention-inventory";

const uuid = (value: unknown): value is string =>
	typeof value === "string" &&
	/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
export function parseSourcePayloadErasure(input: unknown) {
	if (!input || typeof input !== "object" || Array.isArray(input)) return null;
	const v = input as Record<string, unknown>;
	if (
		Object.keys(v).some(
			(k) =>
				!["intentId", "operationId", "confirmAttributableErasure"].includes(k),
		) ||
		!uuid(v.intentId) ||
		!uuid(v.operationId) ||
		v.confirmAttributableErasure !== true
	)
		return null;
	return {
		intentId: v.intentId.toLowerCase(),
		operationId: v.operationId.toLowerCase(),
		confirmAttributableErasure: true as const,
	};
}
class ErasureConflict extends Error {}
/** Current sender may erase source-linked derived payloads only after permanent learning block. */
export async function eraseSourcePayloads(
	db: WebmailDatabase,
	a: MailboxActor,
	box: string,
	input: unknown,
) {
	const c = parseSourcePayloadErasure(input);
	if (!c || !uuid(box)) return { status: 400 as const };
	box = box.toLowerCase();
	try {
		return await db.transaction(async (tx) => {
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
				.select()
				.from(sourceLearningBlocks)
				.where(
					and(
						eq(sourceLearningBlocks.organizationId, a.organizationId),
						eq(sourceLearningBlocks.mailboxId, box),
						eq(sourceLearningBlocks.intentId, c.intentId),
						eq(sourceLearningBlocks.senderId, a.userId),
					),
				)
				.limit(1);
			if (!block) return { status: 404 as const };
			if (block.erasedAt) {
				if (
					block.erasureOperationId !== c.operationId ||
					block.erasureRows === null
				)
					return { status: 409 as const };
				return {
					status: 200 as const,
					operationId: c.operationId,
					intentId: c.intentId,
					attributablePayloadsErased: true as const,
					complete: false as const,
					erasedRows: block.erasureRows,
					replayed: true,
				};
			}
			const collision = await tx
				.select({ operationId: sourceLearningBlocks.operationId })
				.from(sourceLearningBlocks)
				.where(eq(sourceLearningBlocks.erasureOperationId, c.operationId))
				.limit(1);
			if (collision.length) return { status: 409 as const };
			const inventory = await readSourceRetentionInventory(
				tx,
				a,
				box,
				c.intentId,
			);
			if (inventory.status !== 200 || inventory.limited)
				return { status: 409 as const };
			const counts = inventory.counts;
			const time = await tx.execute<{ now: Date }>(
				sql`select clock_timestamp() now`,
			);
			const at = new Date(time.rows[0].now);
			const scope = sql`organization_id=${a.organizationId} and mailbox_id=${box}`;
			const source = sql`${scope} and intent_id=${c.intentId}`;
			const events = sql`select id from app.reviewed_learning_events where ${source}`;
			const runs = sql`select id from app.extraction_runs where ${source}`;
			const consents = sql`select id from app.source_consent_heads where ${source}`;
			const facts = sql`select fact_id from app.policy_approval_values where ${source}`;
			let erasedRows = 0;
			const apply = async (statement: SQL, expected: number) => {
				const result = await tx.execute(statement);
				if (result.rowCount !== expected)
					throw new ErasureConflict("attributable set changed");
				erasedRows += expected;
			};
			// All changes use the same mailbox transaction and preserve the original identity and state.
			await apply(
				sql`update app.source_privacy_assessments set selected_text=null,reason=${erasedSourceReason},erased_at=${at} where ${source}`,
				counts.assessments,
			);
			await apply(
				sql`update app.reviewed_candidate_revisions set selected_text=null,erased_at=${at} where ${scope} and event_id in (${events})`,
				counts.candidates,
			);
			await apply(
				sql`update app.fact_proposal_revisions set content=null,quote_text=null,reason=${erasedSourceReason},erased_at=${at} where ${source}`,
				counts.proposals,
			);
			await apply(
				sql`update app.source_consent_revisions set reason=${erasedSourceReason},erased_at=${at} where ${scope} and head_id in (${consents})`,
				counts.consentRevisions,
			);
			await apply(
				sql`update app.policy_approval_decisions set reason=${erasedSourceReason},erased_at=${at} where ${scope} and fact_id in (${facts})`,
				counts.approvalDecisions,
			);
			await apply(
				sql`update app.policy_approval_values set value_minor=null,confidence=null,erased_at=${at} where ${source}`,
				counts.approvalValues,
			);
			await apply(
				sql`update app.extraction_hint_dismissals set reason=${erasedSourceReason},erased_at=${at} where ${scope} and run_id in (${runs})`,
				counts.dismissals,
			);
			await apply(
				sql`delete from app.extraction_hints where ${scope} and run_id in (${runs})`,
				counts.hints,
			);
			await apply(
				sql`update app.extraction_runs set withdrawal_reason=case when withdrawal_reason is null then null else ${erasedSourceReason} end,erased_at=${at} where ${source}`,
				counts.runs,
			);
			const saved = await tx
				.update(sourceLearningBlocks)
				.set({
					erasedAt: at,
					erasureOperationId: c.operationId,
					erasureRows: erasedRows,
				})
				.where(
					and(
						eq(sourceLearningBlocks.operationId, block.operationId),
						eq(sourceLearningBlocks.organizationId, a.organizationId),
						eq(sourceLearningBlocks.mailboxId, box),
					),
				)
				.returning({ operationId: sourceLearningBlocks.operationId });
			if (saved.length !== 1) throw new ErasureConflict();
			return {
				status: 200 as const,
				operationId: c.operationId,
				intentId: c.intentId,
				attributablePayloadsErased: true as const,
				complete: false as const,
				erasedRows,
				replayed: false,
			};
		});
	} catch (e) {
		if (
			e instanceof ErasureConflict ||
			(e &&
				typeof e === "object" &&
				"cause" in e &&
				e.cause &&
				typeof e.cause === "object" &&
				"code" in e.cause &&
				e.cause.code === "23505")
		)
			return { status: 409 as const };
		throw e;
	}
}
