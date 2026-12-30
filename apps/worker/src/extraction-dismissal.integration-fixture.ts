import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import * as schema from "@ai-webmail/db/schema";
import {
	captureExtraction,
	dismissExtractionHint,
	readExtraction,
	withdrawExtraction,
} from "@ai-webmail/domain/extraction-records";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import { and, eq } from "drizzle-orm";

async function isolated(
	db: WebmailDatabase,
	run: (tx: WebmailDatabase) => Promise<void>,
) {
	const stop = new Error("synthetic dismissal rollback");
	await assert.rejects(
		db.transaction(async (tx) => {
			await run(tx);
			throw stop;
		}),
		(e) => e === stop,
	);
}
/** Synthetic retained run only; no provider/model/send calls. */
export async function exerciseExtractionDismissal(
	db: WebmailDatabase,
	owner: MailboxActor,
	sender: MailboxActor,
	box: string,
	runId: string,
	capture: {
		intentId: string;
		candidateRevisionId: string;
		previewDigest: string;
	},
	queries: string[],
) {
	const visible = await readExtraction(db, owner, box, runId);
	assert(visible.hints?.length);
	const hint = visible.hints[0];
	const c = {
		runId,
		operationId: randomUUID(),
		reason: "Synthetic terminal hint review",
		fingerprint: hint.fingerprint,
	};
	assert.equal((await dismissExtractionHint(db, sender, box, c)).status, 404);
	assert.equal(
		(
			await dismissExtractionHint(
				db,
				{ ...owner, organizationId: randomUUID() },
				box,
				c,
			)
		).status,
		404,
	);
	assert.equal(
		(
			await dismissExtractionHint(db, owner, box, {
				...c,
				fingerprint: "f".repeat(64),
			})
		).status,
		404,
	);
	await isolated(db, async (tx) => {
		await tx
			.delete(schema.mailboxMemberships)
			.where(
				and(
					eq(schema.mailboxMemberships.mailboxId, box),
					eq(schema.mailboxMemberships.userId, owner.userId),
				),
			);
		assert.equal((await dismissExtractionHint(tx, owner, box, c)).status, 404);
	});
	await isolated(db, async (tx) => {
		// Expired source/run cannot prevent review revocation. No retained payload query.
		await tx
			.update(schema.extractionRuns)
			.set({
				createdAt: new Date(Date.now() - 3000),
				expiresAt: new Date(Date.now() - 2000),
			})
			.where(eq(schema.extractionRuns.id, runId));
		await tx
			.delete(schema.reviewedCandidateRevisions)
			.where(
				eq(schema.reviewedCandidateRevisions.id, capture.candidateRevisionId),
			);
		queries.length = 0;
		assert.equal((await dismissExtractionHint(tx, owner, box, c)).status, 200);
		assert(
			!queries.some((q) => q.includes('"payload"')),
			"dismissal never fetches retained payload or source body",
		);
		assert.equal((await readExtraction(tx, owner, box, runId)).status, 404);
	});
	await isolated(db, async (tx) => {
		assert.equal((await dismissExtractionHint(tx, owner, box, c)).status, 200);
		assert.equal(
			(await dismissExtractionHint(tx, owner, box, c)).replayed,
			true,
		);
		assert.equal(
			(
				await dismissExtractionHint(tx, owner, box, {
					...c,
					reason: "Changed request",
				})
			).status,
			409,
		);
		assert.equal(
			(
				await dismissExtractionHint(tx, owner, box, {
					...c,
					operationId: randomUUID(),
				})
			).status,
			409,
		);
		assert.equal(
			(
				await dismissExtractionHint(tx, owner, box, {
					...c,
					runId: randomUUID(),
				})
			).status,
			409,
		);
		const [retained] = await tx
			.select()
			.from(schema.extractionHints)
			.where(
				and(
					eq(schema.extractionHints.runId, runId),
					eq(schema.extractionHints.fingerprint, hint.fingerprint),
				),
			);
		assert(retained, "dismissal is not payload erasure");
		await tx
			.update(schema.extractionHints)
			.set({ payload: { corrupted: true } })
			.where(
				and(
					eq(schema.extractionHints.runId, runId),
					eq(schema.extractionHints.fingerprint, hint.fingerprint),
				),
			);
		assert.equal(
			(await readExtraction(tx, owner, box, runId)).status,
			404,
			"dismissed payload still participates in whole-output integrity",
		);
	});
	for (const damage of ["missing", "extra", "foreign"]) {
		await isolated(db, async (tx) => {
			assert.equal(
				(await dismissExtractionHint(tx, owner, box, c)).status,
				200,
			);
			if (damage === "missing")
				await tx
					.delete(schema.extractionHintDismissals)
					.where(
						eq(schema.extractionHintDismissals.operationId, c.operationId),
					);
			if (damage === "foreign")
				await tx
					.update(schema.extractionHintDismissals)
					.set({ fingerprint: "f".repeat(64) })
					.where(
						eq(schema.extractionHintDismissals.operationId, c.operationId),
					);
			if (damage === "extra")
				await tx.insert(schema.extractionHintDismissals).values({
					organizationId: owner.organizationId,
					mailboxId: box,
					runId,
					fingerprint: "f".repeat(64),
					operationId: randomUUID(),
					actorId: owner.userId,
					requestHash: "a".repeat(64),
					reason: "Synthetic damage",
					createdAt: new Date(),
				});
			queries.length = 0;
			assert.equal(
				(await readExtraction(tx, owner, box, runId)).status,
				404,
				damage,
			);
			assert(
				!queries.some((q) => q.includes('from "app"."extraction_hints"')),
				"damaged dismissal metadata denies before retained payload fetch",
			);
			assert.equal(
				(
					await dismissExtractionHint(tx, owner, box, {
						...c,
						operationId: randomUUID(),
					})
				).status,
				409,
			);
		});
	}
	await isolated(db, async (tx) => {
		await dismissExtractionHint(tx, owner, box, c);
		await withdrawExtraction(tx, owner, box, {
			runId,
			operationId: randomUUID(),
			reason: "Synthetic whole-run withdrawal",
		});
		assert.equal(
			(await dismissExtractionHint(tx, owner, box, c)).replayed,
			true,
			"receipt survives whole-run hint deletion",
		);
		assert.equal(
			(
				await dismissExtractionHint(tx, owner, box, {
					...c,
					operationId: randomUUID(),
				})
			).status,
			404,
		);
		await tx
			.delete(schema.extractionRuns)
			.where(eq(schema.extractionRuns.id, runId));
		assert.equal(
			(await dismissExtractionHint(tx, owner, box, c)).replayed,
			true,
			"logical receipt survives run retention",
		);
		assert.equal(
			(await captureExtraction(tx, owner, box, capture)).status,
			409,
			"orphan dismissal quarantines capture rather than recreating a lost identity",
		);
		assert.equal((await readExtraction(tx, owner, box, runId)).status, 404);
	});
	const results = await Promise.all([
		dismissExtractionHint(db, owner, box, c),
		dismissExtractionHint(db, owner, box, c),
		readExtraction(db, owner, box, runId),
		captureExtraction(db, owner, box, capture),
	]);
	assert.equal(results[0].status, 200);
	assert.equal(results[1].status, 200);
	assert.equal([results[0], results[1]].filter((r) => !r.replayed).length, 1);
	assert.equal(results[2].status, 200);
	assert.equal(results[3].status, 200);
	for (const h of visible.hints.slice(1))
		assert.equal(
			(
				await dismissExtractionHint(db, owner, box, {
					...c,
					operationId: randomUUID(),
					fingerprint: h.fingerprint,
				})
			).status,
			200,
		);
	const empty = await readExtraction(db, owner, box, runId);
	assert.equal(empty.status, 200);
	assert.deepEqual(empty.hints, []);
	assert.equal(empty.originalHintCount, visible.hints.length);
	assert.deepEqual(
		empty.dismissedFingerprints,
		visible.hints.map((h) => h.fingerprint).sort(),
	);
	assert.equal(empty.scanComplete, visible.scanComplete);
	assert.equal(
		(await captureExtraction(db, owner, box, capture)).deduplicated,
		true,
	);
	assert.deepEqual(
		(await readExtraction(db, owner, box, runId)).hints,
		[],
		"capture retry cannot clear dismissal",
	);
	return c;
}
