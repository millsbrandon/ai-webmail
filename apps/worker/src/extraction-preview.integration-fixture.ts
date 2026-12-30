import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import {
	mailboxMemberships,
	sourcePrivacyAssessments,
} from "@ai-webmail/db/schema";
import { previewCandidateExtraction } from "@ai-webmail/domain/extraction-preview";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import { changeSourcePrivacy } from "@ai-webmail/domain/source-privacy";
import { and, eq } from "drizzle-orm";
import type { Pool } from "pg";
import { exerciseExtractionRecords } from "./extraction-records.integration-fixture";
/** Only the caller's fake accepted-source fixture; no provider/model calls. */
export async function exerciseExtractionPreview(
	db: WebmailDatabase,
	pool: Pool,
	owner: MailboxActor,
	sender: MailboxActor,
	box: string,
	intentId: string,
	revisionId: string,
	assessmentId: string,
) {
	const preview = () =>
		previewCandidateExtraction(db, owner, box, intentId, revisionId);
	const [a, b] = await Promise.all([preview(), preview()]);
	assert.equal(a.status, 200);
	assert.equal(b.status, 200);
	assert.equal(a.previewId, b.previewId);
	assert.equal(
		(
			await previewCandidateExtraction(
				db,
				owner,
				box.toUpperCase(),
				intentId.toUpperCase(),
				revisionId.toUpperCase(),
			)
		).previewId,
		a.previewId,
	);
	assert.deepEqual(a.hints, b.hints);
	assert.equal(a.hints?.length, 1);
	assert.equal(a.hints?.[0].value.kind, "unknown");
	assert.equal(a.canPromote, false);
	assert.equal(a.persisted, false);
	assert.equal(a.modelCalls, 0);
	assert(a.expiresAt);
	assert(!JSON.stringify(a).includes("Private"));
	assert(!JSON.stringify(a).includes("hidden@example.test"));
	assert(!JSON.stringify(a).includes("customer@example.test"));
	assert.equal(
		(await previewCandidateExtraction(db, sender, box, intentId, revisionId))
			.status,
		404,
	);
	assert.equal(
		(
			await previewCandidateExtraction(
				db,
				{ ...owner, organizationId: randomUUID() },
				box,
				intentId,
				revisionId,
			)
		).status,
		404,
	);
	assert.equal(
		(await previewCandidateExtraction(db, owner, box, intentId, randomUUID()))
			.status,
		404,
	);
	const [assessment] = await db
		.select()
		.from(sourcePrivacyAssessments)
		.where(eq(sourcePrivacyAssessments.id, assessmentId));
	const rollback = new Error("synthetic preview rollback");
	for (const damage of ["withdraw", "grant", "candidate"]) {
		await assert.rejects(
			db.transaction(async (tx) => {
				if (damage === "withdraw")
					assert.equal(
						(
							await changeSourcePrivacy(tx, sender, box, {
								operationId: randomUUID(),
								intentId,
								expectedVersion: assessment.version,
								reason: "Synthetic sharing withdrawal",
								action: "withdraw",
							})
						).status,
						200,
					);
				if (damage === "grant")
					await tx
						.delete(mailboxMemberships)
						.where(
							and(
								eq(mailboxMemberships.mailboxId, box),
								eq(mailboxMemberships.userId, owner.userId),
							),
						);
				if (damage === "candidate")
					await tx.insert(sourcePrivacyAssessments).values({
						...assessment,
						id: randomUUID(),
						version: assessment.version + 1,
					});
				assert.equal(
					(
						await previewCandidateExtraction(
							tx,
							owner,
							box,
							intentId,
							revisionId,
						)
					).status,
					404,
					damage,
				);
				throw rollback;
			}),
			(e) => e === rollback,
		);
	}
	// Owner permission is rechecked after the mailbox lock, and source expiry is not a preview lease.
	for (const mode of ["role", "expiry"]) {
		const deadlineTime = Date.now() + 1800;
		if (mode === "expiry")
			await db
				.update(sourcePrivacyAssessments)
				.set({ expiresAt: new Date(deadlineTime) })
				.where(eq(sourcePrivacyAssessments.id, assessmentId));
		const blocker = await pool.connect();
		let pending: ReturnType<typeof preview> | undefined;
		try {
			await blocker.query("begin");
			await blocker.query(
				"select id from app.mailboxes where id=$1 for update",
				[box],
			);
			const {
				rows: [{ pid }],
			} = await blocker.query("select pg_backend_pid() pid");
			pending = preview();
			let waiting = false;
			const until = Date.now() + 1200;
			while (Date.now() < until) {
				await blocker.query("select pg_stat_clear_snapshot()");
				const {
					rows: [r],
				} = await blocker.query(
					"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike '%mailboxes%') waiting",
					[pid],
				);
				if (r.waiting) {
					waiting = true;
					break;
				}
				await new Promise((r) => setTimeout(r, 10));
			}
			assert(waiting, "preview actually waits for mailbox lock");
			if (mode === "role")
				await blocker.query(
					"update app.organization_memberships set role='administrator' where organization_id=$1 and user_id=$2",
					[owner.organizationId, owner.userId],
				);
			else
				await new Promise((r) =>
					setTimeout(r, Math.max(0, deadlineTime - Date.now() + 100)),
				);
			await blocker.query("commit");
			assert.equal((await pending).status, 404);
		} finally {
			await blocker.query("rollback");
			await pending;
			blocker.release();
			if (mode === "role")
				await pool.query(
					"update app.organization_memberships set role='owner' where organization_id=$1 and user_id=$2",
					[owner.organizationId, owner.userId],
				);
			else
				await db
					.update(sourcePrivacyAssessments)
					.set({ expiresAt: assessment.expiresAt })
					.where(eq(sourcePrivacyAssessments.id, assessmentId));
		}
	}
	assert.equal(
		(await preview()).previewId,
		a.previewId,
		"restored synthetic permission does not alter exact preview identity",
	);
	await exerciseExtractionRecords(
		db,
		pool,
		owner,
		sender,
		box,
		intentId,
		revisionId,
		assessmentId,
	);
}
