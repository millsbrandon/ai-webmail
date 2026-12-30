import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import type { WebmailDatabase } from "@ai-webmail/db/client";
import * as schema from "@ai-webmail/db/schema";
import {
	dismissExtractionHint,
	readExtraction,
	withdrawExtraction,
} from "@ai-webmail/domain/extraction-records";
import {
	changeFactProposal,
	parseFactProposalCommand,
	readFactProposal,
} from "@ai-webmail/domain/fact-proposal-store";
import type { MailboxActor } from "@ai-webmail/domain/mailbox-access";
import { eq } from "drizzle-orm";
import type { Pool, PoolClient } from "pg";

export async function exerciseExtractionOrigins(
	db: WebmailDatabase,
	owner: MailboxActor,
	sender: MailboxActor,
	box: string,
	runId: string,
	intentId: string,
	candidateRevisionId: string,
	queries: string[],
	pool: Pool,
	waitFor: (
		pool: Pool,
		lock: (c: PoolClient) => Promise<void>,
		run: () => Promise<unknown>,
		pattern: string,
		until: number,
	) => Promise<unknown>,
) {
	const read = await readExtraction(db, owner, box, runId);
	assert(read.hints?.length);
	const hint = read.hints[0],
		extract = {
			runId,
			hintFingerprint: hint.fingerprint,
			confirmInterpretation: true,
		};
	const content = {
		subject: "synthetic_admission",
		venueId: "synthetic_venue",
		audience: "general_public",
		unit: "person",
		category: "price",
		value: { kind: "money_exact", minor: 2000, currency: "USD" },
		condition: { kind: "default" },
		temporal: {
			kind: "absolute",
			validFrom: "2026-01-01T00:00:00.000Z",
			validUntil: "2027-12-31T00:00:00.000Z",
			timezone: "America/New_York",
			cutoffMinute: 240,
		},
		statementKind: "general_policy",
		attribution: "sender_statement",
		tax: "included",
		minimumQuantity: 1,
		confidence: 1,
		reason: "Synthetic human interpretation",
		quote: {
			start: hint.quote.start,
			end: hint.quote.end,
			digest: hint.quote.digest,
		},
	};
	const base = {
		operationId: randomUUID(),
		proposalId: randomUUID(),
		expectedVersion: 0,
		reason: "Synthetic linked interpretation",
		action: "propose",
		intentId,
		candidateRevisionId,
		content,
	};
	const linked = { ...base, extraction: extract };
	const change = (tx: WebmailDatabase, c: unknown) =>
		changeFactProposal(tx, owner, box, c);
	const get = (tx: WebmailDatabase, id = base.proposalId) =>
		readFactProposal(tx, owner, box, id);
	const isolated = async (run: (tx: WebmailDatabase) => Promise<void>) => {
		const stop = new Error("synthetic origin rollback");
		await assert.rejects(
			db.transaction(async (tx) => {
				await run(tx);
				throw stop;
			}),
			(e) => e === stop,
		);
	};
	assert.deepEqual(Object.keys(parseFactProposalCommand(base) ?? {}), [
		"operationId",
		"proposalId",
		"expectedVersion",
		"reason",
		"action",
		"intentId",
		"candidateRevisionId",
		"content",
	]);
	// Exact legacy serialization (including nested temporal key order) protects receipt hashes.
	const expected = {
		...base,
		content: {
			...content,
			temporal: {
				kind: "absolute",
				timezone: content.temporal.timezone,
				cutoffMinute: content.temporal.cutoffMinute,
				validFrom: content.temporal.validFrom,
				validUntil: content.temporal.validUntil,
			},
		},
	};
	assert.equal(
		JSON.stringify(parseFactProposalCommand(base)),
		JSON.stringify(expected),
	);

	for (const extraction of [
		null,
		{ ...extract, confirmInterpretation: false },
		{ ...extract, extra: true },
	])
		assert.equal(parseFactProposalCommand({ ...base, extraction }), null);
	assert.equal((await changeFactProposal(db, sender, box, linked)).status, 404);
	await isolated(async (tx) => {
		const text = Array.from(hint.quote.text).slice(1).join("");
		assert.equal(
			(
				await change(tx, {
					...linked,
					content: {
						...content,
						quote: {
							start: hint.quote.start + 1,
							end: hint.quote.end,
							digest: createHash("sha256").update(text).digest("hex"),
						},
					},
				})
			).status,
			409,
		);
		assert.equal((await change(tx, linked)).status, 200);
		assert.equal((await change(tx, linked)).replayed, true);
		assert.equal((await change(tx, base)).status, 409);
		const first = await get(tx);
		assert(first.status === 200);
		assert.deepEqual(first.extraction, {
			runId,
			hintFingerprint: hint.fingerprint,
		});
		const revision = {
			...linked,
			expectedVersion: 1,
			operationId: randomUUID(),
		};
		for (const extraction of [
			undefined,
			{ ...extract, runId: randomUUID() },
			{ ...extract, hintFingerprint: "a".repeat(64) },
		])
			assert.equal((await change(tx, { ...revision, extraction })).status, 409);
		assert.equal((await change(tx, revision)).status, 200);
		const updated = await get(tx);
		assert(updated.status === 200);
		assert.equal(updated.version, 2);
		const second = {
			...linked,
			operationId: randomUUID(),
			proposalId: randomUUID(),
		};
		assert.equal((await change(tx, second)).status, 200);
		const manual = {
			...base,
			operationId: randomUUID(),
			proposalId: randomUUID(),
		};
		assert.equal((await change(tx, manual)).status, 200);
		assert.equal(
			(
				await change(tx, {
					...manual,
					operationId: randomUUID(),
					expectedVersion: 1,
					extraction: extract,
				})
			).status,
			409,
		);
		const dismissal = {
			runId,
			fingerprint: hint.fingerprint,
			operationId: randomUUID(),
			reason: "Synthetic dismissal",
		};
		assert.equal(
			(await dismissExtractionHint(tx, owner, box, dismissal)).status,
			200,
		);
		queries.length = 0;
		assert.equal((await get(tx)).status, 404);
		assert.equal((await get(tx, second.proposalId)).status, 404);
		assert(
			!queries.some(
				(q) =>
					q.includes('from "app"."fact_proposal_revisions"') &&
					q.includes('"quote_text"'),
			),
		);
		assert.equal((await get(tx, manual.proposalId)).status, 200);
		assert.equal(
			(
				await change(tx, {
					...linked,
					proposalId: randomUUID(),
					operationId: randomUUID(),
				})
			).status,
			409,
		);
		assert.equal((await change(tx, linked)).replayed, true);
		assert.equal(
			(
				await change(tx, {
					operationId: randomUUID(),
					proposalId: base.proposalId,
					expectedVersion: 2,
					reason: "Synthetic withdrawal",
					action: "withdraw",
				})
			).status,
			200,
		);
	});
	for (const damage of ["origin", "history", "latest", "withdrawn", "run"]) {
		await isolated(async (tx) => {
			assert.equal((await change(tx, linked)).status, 200);
			const op = randomUUID();
			if (damage === "origin")
				await tx
					.delete(schema.extractionProposalOrigins)
					.where(
						eq(schema.extractionProposalOrigins.proposalId, base.proposalId),
					);
			if (damage === "history")
				await tx
					.delete(schema.factProposalRevisions)
					.where(eq(schema.factProposalRevisions.proposalId, base.proposalId));
			if (damage === "latest" || damage === "withdrawn") {
				const c =
					damage === "latest"
						? { ...linked, operationId: op, expectedVersion: 1 }
						: {
								action: "withdraw",
								operationId: op,
								proposalId: base.proposalId,
								expectedVersion: 1,
								reason: "Synthetic withdrawal",
							};
				assert.equal((await change(tx, c)).status, 200);
				await tx
					.delete(schema.factProposalRevisions)
					.where(eq(schema.factProposalRevisions.id, op));
			}
			if (damage === "run")
				assert.equal(
					(
						await withdrawExtraction(tx, owner, box, {
							runId,
							operationId: op,
							reason: "Synthetic whole run withdrawal",
						})
					).status,
					200,
				);
			assert.equal((await get(tx)).status, 404, damage);
			assert.equal(
				(
					await change(tx, {
						...linked,
						operationId: randomUUID(),
						expectedVersion: damage === "history" ? 0 : 1,
					})
				).status,
				409,
				damage,
			);
		});
	}
	const [storedRun] = await db
		.select({ expiresAt: schema.extractionRuns.expiresAt })
		.from(schema.extractionRuns)
		.where(eq(schema.extractionRuns.id, runId));
	assert(storedRun);
	const originalExpiry = storedRun.expiresAt;
	try {
		const creations = await Promise.all([
			change(db, linked),
			change(db, linked),
		]);
		assert(creations.every((r) => r.status === 200));
		assert.equal(creations.filter((r) => !r.replayed).length, 1);
		const next = { ...linked, expectedVersion: 1, operationId: randomUUID() };
		const competing = await Promise.all([
			change(db, next),
			change(db, { ...next, operationId: randomUUID() }),
		]);
		assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409]);
		const [head] = await db
			.select()
			.from(schema.extractionProposalOrigins)
			.where(eq(schema.extractionProposalOrigins.proposalId, base.proposalId));
		assert.equal(head.latestVersion, 2);
		const current = await get(db);
		assert(current.status === 200);
		assert.equal(current.revisionId, head.latestRevisionId);
		const expiry = Date.now() + 2000;
		await db
			.update(schema.extractionRuns)
			.set({ expiresAt: new Date(expiry) })
			.where(eq(schema.extractionRuns.id, runId));
		const pending = {
			...linked,
			expectedVersion: 2,
			operationId: randomUUID(),
		};
		const result = (await waitFor(
			pool,
			async (c) => {
				await c.query(
					"select proposal_id from app.extraction_proposal_origins where proposal_id=$1 for update",
					[base.proposalId],
				);
			},
			() => change(db, pending),
			"%update%extraction_proposal_origins%",
			expiry,
		)) as { status: number };
		assert.equal(result.status, 409);
		const [after] = await db
			.select()
			.from(schema.extractionProposalOrigins)
			.where(eq(schema.extractionProposalOrigins.proposalId, base.proposalId));
		assert.equal(after.latestRevisionId, head.latestRevisionId);
		assert.equal(after.latestVersion, 2);
		assert.equal(
			(
				await db
					.select()
					.from(schema.factProposalRevisions)
					.where(eq(schema.factProposalRevisions.id, pending.operationId))
			).length,
			0,
		);
		queries.length = 0;
		assert.equal((await get(db)).status, 404);
		assert(
			!queries.some(
				(q) =>
					q.includes('from "app"."fact_proposal_revisions"') &&
					q.includes('"quote_text"'),
			),
		);
	} finally {
		await db
			.update(schema.extractionRuns)
			.set({ expiresAt: originalExpiry })
			.where(eq(schema.extractionRuns.id, runId));
		// Synthetic fixture teardown only, after concurrency and expiry assertions.
		await db.transaction(async (tx) => {
			await tx
				.delete(schema.factProposalRevisions)
				.where(eq(schema.factProposalRevisions.proposalId, base.proposalId));
			await tx
				.delete(schema.extractionProposalOrigins)
				.where(
					eq(schema.extractionProposalOrigins.proposalId, base.proposalId),
				);
		});
	}
}
