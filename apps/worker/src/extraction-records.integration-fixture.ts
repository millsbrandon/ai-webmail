import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import * as schema from "@ai-webmail/db/schema";
import { previewCandidateExtraction } from "@ai-webmail/domain/extraction-preview";
import {
	captureExtraction,
	dismissExtractionHint,
	readExtraction,
	withdrawExtraction,
} from "@ai-webmail/domain/extraction-records";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import { captureReviewedCandidate } from "@ai-webmail/domain/reviewed-capture";
import { changeSourcePrivacy } from "@ai-webmail/domain/source-privacy";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool, PoolClient } from "pg";
import { exerciseExtractionDismissal } from "./extraction-dismissal.integration-fixture";
import { exerciseExtractionOrigins } from "./extraction-origin.integration-fixture";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
async function isolated(
	db: WebmailDatabase,
	run: (tx: WebmailDatabase) => Promise<void>,
) {
	const rollback = new Error("synthetic extraction rollback");
	await assert.rejects(
		db.transaction(async (tx) => {
			await run(tx);
			throw rollback;
		}),
		(e) => e === rollback,
	);
}
async function waitFor(
	pool: Pool,
	lock: (c: PoolClient) => Promise<void>,
	run: () => Promise<unknown>,
	pattern: string,
	until: number,
) {
	const c = await pool.connect();
	let pending: Promise<unknown> | undefined;
	try {
		await c.query("begin");
		await lock(c);
		const {
			rows: [{ pid }],
		} = await c.query("select pg_backend_pid() pid");
		pending = run();
		let waiting = false;
		const deadline = Date.now() + 1300;
		while (Date.now() < deadline) {
			await c.query("select pg_stat_clear_snapshot()");
			const {
				rows: [r],
			} = await c.query(
				"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid)) and query ilike $2) waiting",
				[pid, pattern],
			);
			if (r.waiting) {
				waiting = true;
				break;
			}
			await new Promise((r) => setTimeout(r, 10));
		}
		assert(waiting, "actual PostgreSQL extraction wait observed");
		await new Promise((r) =>
			setTimeout(r, Math.max(0, until - Date.now() + 100)),
		);
		await c.query("commit");
		return await pending;
	} finally {
		await c.query("rollback");
		await pending;
		c.release();
	}
}
/** Uses only the caller's fake accepted-source fixture. */
export async function exerciseExtractionRecords(
	db: WebmailDatabase,
	pool: Pool,
	owner: MailboxActor,
	sender: MailboxActor,
	box: string,
	intentId: string,
	revisionId: string,
	assessmentId: string,
) {
	const preview = await previewCandidateExtraction(
		db,
		owner,
		box,
		intentId,
		revisionId,
	);
	assert(preview.previewId && preview.candidateVersion);
	const command = {
		intentId,
		candidateRevisionId: revisionId,
		previewDigest: preview.previewId,
	};
	const [assessment] = await db
		.select()
		.from(schema.sourcePrivacyAssessments)
		.where(eq(schema.sourcePrivacyAssessments.id, assessmentId));
	const queries: string[] = [];
	const logged = drizzle(pool, {
		schema,
		logger: {
			logQuery(q) {
				queries.push(q);
			},
		},
	});
	const privateReads = () =>
		queries.filter((q) => q.includes('from "app"."extraction_hints"')).length;
	// All proof checks pass before insertion blocks; expiry must roll back both tables.
	const shortExpiry = Date.now() + 2000;
	await db
		.update(schema.sourcePrivacyAssessments)
		.set({ expiresAt: new Date(shortExpiry) })
		.where(eq(schema.sourcePrivacyAssessments.id, assessmentId));
	try {
		const result = (await waitFor(
			pool,
			async (c) => {
				await c.query("lock table app.extraction_runs in share mode");
			},
			() => captureExtraction(db, owner, box, command),
			"insert%extraction_runs%",
			shortExpiry,
		)) as { status: number };
		assert.equal(result.status, 409);
	} finally {
		await db
			.update(schema.sourcePrivacyAssessments)
			.set({ expiresAt: assessment.expiresAt })
			.where(eq(schema.sourcePrivacyAssessments.id, assessmentId));
	}
	assert.equal(
		(
			await db
				.select()
				.from(schema.extractionRuns)
				.where(eq(schema.extractionRuns.mailboxId, box))
		).length,
		0,
	);
	assert.equal(
		(
			await db
				.select()
				.from(schema.extractionHints)
				.where(eq(schema.extractionHints.mailboxId, box))
		).length,
		0,
	);
	assert.equal(
		(
			await captureExtraction(db, owner, box, {
				...command,
				previewDigest: "a".repeat(64),
			})
		).status,
		409,
	);
	assert.equal((await captureExtraction(db, sender, box, command)).status, 404);
	const captures = await Promise.all([
		captureExtraction(db, owner, box, command),
		captureExtraction(db, owner, box, command),
	]);
	assert(captures.every((r) => r.status === 200));
	assert.equal(captures.filter((r) => !r.deduplicated).length, 1);
	const runId = captures[0].runId;
	assert(runId);
	assert.equal(captures[1].runId, runId);
	assert.equal(
		(await captureExtraction(db, owner, box, command)).deduplicated,
		true,
		"retry after committed response loss reuses identity",
	);
	const [original] = await db
		.select()
		.from(schema.extractionRuns)
		.where(eq(schema.extractionRuns.id, runId));
	const withdrawal = {
		runId,
		operationId: randomUUID(),
		reason: "Synthetic permanent extraction withdrawal",
	};
	const visible = await readExtraction(db, owner, box, runId);
	assert.equal(visible.status, 200);
	assert.deepEqual(visible.hints, preview.hints);
	assert.equal(visible.canPromote, false);
	assert.equal((await readExtraction(db, sender, box, runId)).status, 404);
	assert.equal(
		(
			await readExtraction(
				db,
				{ ...owner, organizationId: randomUUID() },
				box,
				runId,
			)
		).status,
		404,
	);
	for (const damage of [
		"missing",
		"changed",
		"extra",
		"digest",
		"algorithm",
		"expired",
	]) {
		await isolated(logged, async (tx) => {
			if (damage === "missing")
				await tx
					.delete(schema.extractionHints)
					.where(eq(schema.extractionHints.runId, runId));
			if (damage === "changed")
				await tx
					.update(schema.extractionHints)
					.set({ payload: { changed: true } })
					.where(eq(schema.extractionHints.runId, runId));
			if (damage === "extra")
				await tx.insert(schema.extractionHints).values({
					organizationId: owner.organizationId,
					mailboxId: box,
					runId,
					position: 7,
					fingerprint: "b".repeat(64),
					payload: { extra: true },
				});
			if (damage === "digest")
				await tx
					.update(schema.extractionRuns)
					.set({ outputDigest: "a".repeat(64) })
					.where(eq(schema.extractionRuns.id, runId));
			if (damage === "algorithm")
				await tx
					.update(schema.extractionRuns)
					.set({ algorithm: "unsupported_old_version" })
					.where(eq(schema.extractionRuns.id, runId));
			if (damage === "expired")
				await tx
					.update(schema.extractionRuns)
					.set({
						createdAt: new Date(Date.now() - 2000),
						expiresAt: new Date(Date.now() - 1000),
					})
					.where(eq(schema.extractionRuns.id, runId));
			assert.equal(
				(await readExtraction(tx, owner, box, runId)).status,
				404,
				damage,
			);
			if (damage !== "algorithm")
				assert.equal(
					(await captureExtraction(tx, owner, box, command)).status,
					409,
					"retry cannot repair or renew retained output",
				);
		});
	}
	await isolated(logged, async (tx) => {
		assert.equal(
			(
				await changeSourcePrivacy(tx, sender, box, {
					operationId: randomUUID(),
					intentId,
					expectedVersion: assessment.version,
					reason: "Synthetic source withdrawal",
					action: "withdraw",
				})
			).status,
			200,
		);
		queries.length = 0;
		assert.equal((await readExtraction(tx, owner, box, runId)).status, 404);
		assert.equal(privateReads(), 0);
		assert.equal(
			(await captureExtraction(tx, owner, box, command)).status,
			404,
		);
		assert.equal(
			(await withdrawExtraction(tx, owner, box, withdrawal)).status,
			200,
			"withdrawal survives lost source proof",
		);
	});
	// Original captured expiry cannot be extended by still-valid current source proofs.
	const expires = Date.now() + 2000;
	await db
		.update(schema.extractionRuns)
		.set({ expiresAt: new Date(expires) })
		.where(eq(schema.extractionRuns.id, runId));
	try {
		queries.length = 0;
		const result = (await waitFor(
			pool,
			async (c) => {
				await c.query(
					"select user_id from app.mailbox_memberships where mailbox_id=$1 and user_id=$2 for update",
					[box, sender.userId],
				);
			},
			() => readExtraction(logged, owner, box, runId),
			"%mailbox_memberships%",
			expires,
		)) as { status: number };
		assert.equal(result.status, 404);
		assert.equal(privateReads(), 0);
		assert.equal(
			(await captureExtraction(db, owner, box, command)).status,
			409,
		);
	} finally {
		await db
			.update(schema.extractionRuns)
			.set({ expiresAt: original.expiresAt })
			.where(eq(schema.extractionRuns.id, runId));
	}

	// Dismissal metadata can itself wait: expiry must precede retained hint fetch.
	const dismissalExpiry = Date.now() + 2000;
	await db
		.update(schema.extractionRuns)
		.set({ expiresAt: new Date(dismissalExpiry) })
		.where(eq(schema.extractionRuns.id, runId));
	try {
		queries.length = 0;
		const result = (await waitFor(
			pool,
			async (c) => {
				await c.query(
					"lock table app.extraction_hint_dismissals in access exclusive mode",
				);
			},
			() => readExtraction(logged, owner, box, runId),
			"%extraction_hint_dismissals%",
			dismissalExpiry,
		)) as { status: number };
		assert.equal(result.status, 404);
		assert.equal(
			privateReads(),
			0,
			"expiry after dismissal metadata wait precedes retained payload fetch",
		);
	} finally {
		await db
			.update(schema.extractionRuns)
			.set({ expiresAt: original.expiresAt })
			.where(eq(schema.extractionRuns.id, runId));
	}
	const newEmpty = async (tx: WebmailDatabase) => {
		assert(assessment.selectedText && assessment.selectionStart !== null);
		const fragment = assessment.selectedText.split("$")[0],
			operationId = randomUUID();
		const changed = await changeSourcePrivacy(tx, sender, box, {
			operationId,
			intentId,
			expectedVersion: assessment.version,
			reason: "Synthetic new selected source without amounts",
			action: "assess",
			privacy: "potential_shared_policy",
			shareWithOwners: true,
			payloadDigest: assessment.payloadDigest,
			policyId: assessment.policyId,
			policyVersion: assessment.policyVersion,
			categoryDecisionId: assessment.categoryDecisionId,
			categoryDecisionVersion: assessment.categoryDecisionVersion,
			contextEvidenceDigest: assessment.contextEvidenceDigest,
			expiresAt: assessment.expiresAt.toISOString(),
			selection: {
				start: assessment.selectionStart,
				end: assessment.selectionStart + Array.from(fragment).length,
				digest: hash(fragment),
			},
		});
		assert.equal(changed.status, 200);
		assert(changed.assessment?.id);
		const candidate = await captureReviewedCandidate(tx, sender, box, {
			operationId: randomUUID(),
			intentId,
			assessmentId: changed.assessment.id,
			expectedVersion: preview.candidateVersion,
		});
		assert.equal(candidate.status, 200);
		assert(candidate.revisionId);
		const p = await previewCandidateExtraction(
			tx,
			owner,
			box,
			intentId,
			candidate.revisionId,
		);
		assert(p.previewId);
		assert.deepEqual(p.hints, []);
		return {
			intentId,
			candidateRevisionId: candidate.revisionId,
			previewDigest: p.previewId,
		};
	};
	await isolated(db, async (tx) => {
		const empty = await newEmpty(tx);
		assert.equal(
			(await readExtraction(tx, owner, box, runId)).status,
			404,
			"source replacement invalidates older output",
		);
		const saved = await captureExtraction(tx, owner, box, empty);
		assert.equal(saved.status, 200);
		assert(saved.runId);
		assert.equal(saved.hintCount, 0);
		assert.equal(
			(await captureExtraction(tx, owner, box, empty)).runId,
			saved.runId,
		);
		assert.deepEqual(
			(await readExtraction(tx, owner, box, saved.runId)).hints,
			[],
		);
		assert.equal(
			(await withdrawExtraction(tx, owner, box, withdrawal)).status,
			200,
		);
		assert.equal(
			(
				await withdrawExtraction(tx, owner, box, {
					...withdrawal,
					runId: saved.runId,
				})
			).status,
			409,
			"withdraw operation cannot cross runs",
		);
		assert.equal(
			(await readExtraction(tx, owner, box, saved.runId)).status,
			200,
			"conflicting withdrawal rolls back atomically",
		);
	});
	for (const mailboxCap of [false, true])
		await isolated(db, async (tx) => {
			const empty = await newEmpty(tx);
			const extras = Array.from({ length: mailboxCap ? 999 : 99 }, () => ({
				...original,
				id: randomUUID(),
				intentId: mailboxCap ? randomUUID() : intentId,
				candidateRevisionId: randomUUID(),
			}));
			await tx.insert(schema.extractionRuns).values(extras);
			assert.equal(
				(await captureExtraction(tx, owner, box, empty)).status,
				409,
			);
			assert.equal(
				(await withdrawExtraction(tx, owner, box, withdrawal)).status,
				200,
				"terminal withdrawal stays available at retained capacity",
			);
			assert.equal(
				(await withdrawExtraction(tx, owner, box, withdrawal)).replayed,
				true,
			);
		});
	await exerciseExtractionOrigins(
		logged,
		owner,
		sender,
		box,
		runId,
		intentId,
		revisionId,
		queries,
		pool,
		waitFor,
	);
	const dismissal = await exerciseExtractionDismissal(
		logged,
		owner,
		sender,
		box,
		runId,
		command,
		queries,
	);
	const raced = await Promise.all([
		withdrawExtraction(db, owner, box, withdrawal),
		captureExtraction(db, owner, box, command),
		readExtraction(db, owner, box, runId),
	]);
	assert.equal(raced[0].status, 200);
	assert([200, 409].includes(raced[1].status));
	assert([200, 404].includes(raced[2].status));
	assert.equal(
		(await dismissExtractionHint(db, owner, box, dismissal)).replayed,
		true,
	);
	assert.equal((await readExtraction(db, owner, box, runId)).status, 404);
	assert.equal((await captureExtraction(db, owner, box, command)).status, 409);
	assert.equal(
		(await withdrawExtraction(db, owner, box, withdrawal)).replayed,
		true,
	);
	assert.equal(
		(
			await withdrawExtraction(db, owner, box, {
				...withdrawal,
				reason: "Changed request",
			})
		).status,
		409,
	);
	assert.equal(
		(await withdrawExtraction(db, sender, box, withdrawal)).status,
		404,
	);
	assert.equal(
		(
			await db
				.select()
				.from(schema.extractionHints)
				.where(eq(schema.extractionHints.runId, runId))
		).length,
		0,
	);
	assert.equal(
		(
			await db
				.select()
				.from(schema.extractionRuns)
				.where(
					and(
						eq(schema.extractionRuns.id, runId),
						eq(schema.extractionRuns.state, "withdrawn"),
					),
				)
		).length,
		1,
	);
	// End this synthetic withdrawal scenario before independent approval fixtures
	// use the same fake accepted source. No application retention path deletes heads.
	await db.transaction(async (tx) => {
		await tx
			.delete(schema.extractionHintDismissals)
			.where(eq(schema.extractionHintDismissals.runId, runId));
		await tx
			.delete(schema.extractionRuns)
			.where(eq(schema.extractionRuns.id, runId));
	});
}
