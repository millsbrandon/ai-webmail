import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	authSessions,
	conversationCopies,
	conversationMessages,
	conversations,
	learningPolicyRevisions,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	outbox,
	sourcePrivacyAssessments,
	submissionAcknowledgements,
	users,
} from "@ai-webmail/db/schema";
import { changeContextCategory } from "@ai-webmail/domain/context-category";
import { readContextEvidence } from "@ai-webmail/domain/context-evidence";
import { changeLearningPolicy } from "@ai-webmail/domain/learning-authorization";
import {
	createManuallyReviewedIntent,
	manualIntentFingerprint,
} from "@ai-webmail/domain/manual-review-proof";
import {
	changeSourcePrivacy,
	readSharedSourceFragment,
} from "@ai-webmail/domain/source-privacy";
import { and, eq, sql } from "drizzle-orm";
import {
	prepareReviewedSubmission,
	recordSubmissionAcknowledgement,
} from "./reviewed-submission";

const hash = (v: string) => createHash("sha256").update(v).digest("hex");
test("original sender explicitly shares only a reviewed fragment and can withdraw after authorization or source loss", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const org = randomUUID(),
		box = randomUUID(),
		sender = randomUUID(),
		owner = randomUUID(),
		session = randomUUID(),
		conversation = randomUUID(),
		logical = randomUUID(),
		message = randomUUID();
	const scope = { organizationId: org, mailboxId: box },
		actor = { organizationId: org, userId: sender },
		ownerActor = { organizationId: org, userId: owner };
	const account = {
		...scope,
		user: `${box}@example.test`,
		pass: "unused-synthetic",
		credential: "synthetic-binding",
	};
	const selected = "😀 Fictional policy: admission is $20.";
	const body = `Private customer reference. ${selected} Private account details.`;
	const start = Array.from(body).indexOf("😀"),
		end = start + Array.from(selected).length;
	const content = {
		recipient: "customer@example.test",
		cc: "",
		bcc: "hidden@example.test",
		subject: "Synthetic reviewed reply",
		body,
		attachments: [],
		replyHeaders: { inReplyTo: "question@example.test", references: [] },
		replySourceLogicalId: logical,
	};
	const fp = manualIntentFingerprint(content, account.user);
	assert(fp);
	const expiration = new Date(Date.now() + 86400000).toISOString();
	const config = {
		enabled: true,
		learnerIds: [sender],
		reviewerIds: [sender],
		expiresAt: expiration,
		rules: [
			{
				id: randomUUID(),
				effect: "allow" as const,
				target: "all_customer" as const,
				value: "",
				subdomains: false,
				reviewerIds: [sender],
				expiresAt: expiration,
			},
		],
	};
	let policyId = "",
		policyVersion = 0,
		categoryId = "",
		categoryVersion = 0,
		evidenceDigest = "";
	const setPolicy = async (configuration = config) => {
		const result = await changeLearningPolicy(db, ownerActor, box, {
			operationId: randomUUID(),
			expectedVersion: policyVersion,
			reason: "Synthetic policy decision",
			configuration,
		});
		assert.equal(result.status, 200);
		assert(result.revision);
		policyId = result.revision.id;
		policyVersion = result.revision.version;
	};
	const setCategory = async (category = "customer") => {
		const result = await changeContextCategory(db, ownerActor, box, {
			operationId: randomUUID(),
			contextId: logical,
			expectedVersion: categoryVersion,
			reason: "Synthetic context decision",
			action: "review",
			evidenceDigest,
			category,
			expiresAt: expiration,
		});
		assert.equal(result.status, 200);
		assert(result.decision);
		categoryId = result.decision.id;
		categoryVersion = result.decision.version;
	};
	const prepare = async () => {
		const id = randomUUID();
		assert.equal(
			(
				await createManuallyReviewedIntent(
					db,
					actor,
					session,
					box,
					{ ...content, id },
					fp.digest,
				)
			).status,
			200,
		);
		await db
			.update(outbox)
			.set({ createdAt: sql`clock_timestamp()-interval '20 seconds'` })
			.where(eq(outbox.id, id));
		const prepared = await prepareReviewedSubmission(pool, account, id);
		assert(prepared.status === 200);
		assert.equal(
			(
				await recordSubmissionAcknowledgement(db, {
					...scope,
					attemptId: prepared.attempt.id,
					sender: account.user,
					envelope: fp.envelope,
					raw: prepared.raw,
					accepted: fp.envelope,
					rejected: [],
					observedAt: new Date(),
				})
			).status,
			200,
		);
		return { id, attempt: prepared.attempt };
	};
	const command = (
		intentId: string,
		expectedVersion: number,
		shareWithOwners?: boolean,
	) => ({
		operationId: randomUUID(),
		intentId,
		expectedVersion,
		reason: "Synthetic exact selected sharing",
		action: "assess",
		privacy: "potential_shared_policy",
		shareWithOwners,
		payloadDigest: fp.digest,
		policyId,
		policyVersion,
		categoryDecisionId: categoryId,
		categoryDecisionVersion: categoryVersion,
		contextEvidenceDigest: evidenceDigest,
		expiresAt: new Date(Date.now() + 3600000).toISOString(),
		selection: { start, end, digest: hash(selected) },
	});
	try {
		await db
			.insert(organizations)
			.values({ id: org, name: "Synthetic source privacy" });
		for (const id of [sender, owner]) {
			await db.insert(users).values({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Synthetic",
				passwordHash: "unused",
			});
			await db.insert(organizationMemberships).values({
				organizationId: org,
				userId: id,
				role: id === owner ? "owner" : "member",
			});
		}
		await db.insert(mailboxes).values({
			...scope,
			id: box,
			address: account.user,
			displayName: "Synthetic",
		});
		await db.insert(mailboxMemberships).values([
			{ ...scope, userId: sender, role: "responder" },
			{ ...scope, userId: owner, role: "viewer" },
		]);
		await db
			.insert(mailboxConnections)
			.values({ ...scope, credential: account.credential });
		await db.insert(authSessions).values({
			id: session,
			userId: sender,
			tokenHash: randomUUID(),
			csrfTokenHash: randomUUID(),
			idleExpiresAt: new Date(Date.now() + 3600000),
			absoluteExpiresAt: new Date(Date.now() + 86400000),
		});
		await db.insert(mailFolders).values({
			...scope,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		await db.insert(conversations).values({ ...scope, id: conversation });
		await db.insert(conversationMessages).values({
			...scope,
			id: logical,
			conversationId: conversation,
			contentHash: "a".repeat(64),
			size: 100,
		});
		await db.insert(mailMessages).values({
			...scope,
			id: message,
			path: "INBOX",
			uidValidity: 1,
			uid: 1,
			contentHash: "a".repeat(64),
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: "Synthetic question",
			sender: "customer@example.test",
			receivedAt: new Date(),
			body: "Synthetic question only",
			truncated: false,
			attachmentCount: 0,
			attachments: [],
			replyHeaders: {
				addressesComplete: true,
				from: ["customer@example.test"],
				messageId: "question@example.test",
				replyTo: [],
				to: [account.user],
				cc: [],
				references: [],
				threadEvidence: {
					source: "mime",
					complete: true,
					invalid: false,
					truncated: false,
					messageId: "question@example.test",
					inReplyTo: null,
					references: [],
				},
			},
		});
		await db
			.insert(conversationCopies)
			.values({ ...scope, messageId: message, logicalMessageId: logical });
		const evidence = await readContextEvidence(db, ownerActor, box, logical);
		assert(evidence.evidenceDigest);
		evidenceDigest = evidence.evidenceDigest;
		await setPolicy();
		await setCategory();
		const source = await prepare();
		let version = 0;
		const first = command(source.id, version);
		assert.equal(
			(await changeSourcePrivacy(db, ownerActor, box, first)).status,
			404,
			"owner cannot assess another sender private outbox",
		);
		const concurrent = await Promise.all([
			changeSourcePrivacy(db, actor, box, first),
			changeSourcePrivacy(db, actor, box, first),
		]);
		assert(concurrent.every((r) => r.status === 200));
		assert.equal(concurrent.filter((r) => !r.replayed).length, 1);
		version = 1;
		assert.equal(concurrent[0].assessment?.shareWithOwners, false);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
			"positive assessment alone stays private",
		);
		const share = command(source.id, version, true);
		const shared = await changeSourcePrivacy(db, actor, box, share);
		assert.equal(shared.status, 200);
		assert(shared.assessment);
		version = shared.assessment.version;
		const visible = await readSharedSourceFragment(
			db,
			ownerActor,
			box,
			source.id,
		);
		assert.equal(visible.status, 200);
		assert.equal(visible.fragment, selected);
		assert(!JSON.stringify(visible).includes("Private"));
		assert(!JSON.stringify(visible).includes("hidden@example.test"));
		assert(!("payloadDigest" in visible));
		assert(!("selectionStart" in visible));
		assert.equal(
			(await readSharedSourceFragment(db, actor, box, source.id)).status,
			404,
			"sharing audience is owner plus mailbox read",
		);
		await db
			.delete(mailboxMemberships)
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, owner),
				),
			);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
		);
		await db
			.insert(mailboxMemberships)
			.values({ ...scope, userId: owner, role: "viewer" });
		assert.equal(
			(
				await changeSourcePrivacy(db, actor, box, {
					...command(source.id, version, true),
					selection: { start, end, digest: hash("different") },
				})
			).status,
			409,
		);
		await db
			.update(outbox)
			.set({ body: "Changed after confirmation" })
			.where(eq(outbox.id, source.id));
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(source.id, version, true),
				)
			).status,
			409,
		);
		await db.update(outbox).set({ body }).where(eq(outbox.id, source.id));
		// Reject oversized stored source before copying it into JavaScript.
		await db
			.update(outbox)
			.set({ body: "x".repeat(400001) })
			.where(eq(outbox.id, source.id));
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(source.id, version, true),
				)
			).status,
			409,
		);
		await db.update(outbox).set({ body }).where(eq(outbox.id, source.id));
		// An initial access check cannot survive revocation during the mailbox wait.
		const revokeWhileWaiting = async (
			userId: string,
			run: () => Promise<{ status: number }>,
			roleOnly = false,
		) => {
			const blocker = await pool.connect();
			let pending: Promise<{ status: number }> | undefined;
			try {
				await blocker.query("begin");
				await blocker.query(
					"select id from app.mailboxes where id=$1 for update",
					[box],
				);
				const {
					rows: [{ pid }],
				} = await blocker.query("select pg_backend_pid() pid");
				pending = run();
				let waiting = false;
				const deadline = Date.now() + 2000;
				while (Date.now() < deadline) {
					const {
						rows: [r],
					} = await blocker.query(
						"select exists(select 1 from pg_stat_activity where $1::int=any(pg_blocking_pids(pid))) waiting",
						[pid],
					);
					if (r.waiting) {
						waiting = true;
						break;
					}
					await new Promise((resolve) => setTimeout(resolve, 10));
				}
				assert(waiting, "request actually waits on the held mailbox lock");
				if (roleOnly)
					await blocker.query(
						"update app.organization_memberships set role='member' where organization_id=$1 and user_id=$2",
						[org, userId],
					);
				else {
					await blocker.query(
						"delete from app.mailbox_memberships where mailbox_id=$1 and user_id=$2",
						[box, userId],
					);
				}
				await blocker.query("commit");
				assert.equal((await pending).status, 404);
			} finally {
				await blocker.query("rollback");
				await pending;
				blocker.release();
			}
			if (roleOnly)
				await db
					.update(organizationMemberships)
					.set({ role: "owner" })
					.where(
						and(
							eq(organizationMemberships.organizationId, org),
							eq(organizationMemberships.userId, userId),
						),
					);
			else
				await db.insert(mailboxMemberships).values({
					...scope,
					userId,
					role: userId === owner ? "viewer" : "responder",
				});
		};
		await revokeWhileWaiting(owner, () =>
			readSharedSourceFragment(db, ownerActor, box, source.id),
		);
		await revokeWhileWaiting(sender, () =>
			changeSourcePrivacy(db, actor, box, first),
		);
		await revokeWhileWaiting(
			owner,
			() => readSharedSourceFragment(db, ownerActor, box, source.id),
			true,
		);
		const partial = await prepare();
		await db
			.update(submissionAcknowledgements)
			.set({
				state: "partial",
				accepted: [fp.envelope[0]],
				rejected: fp.envelope.slice(1),
			})
			.where(eq(submissionAcknowledgements.attemptId, partial.attempt.id));
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, command(partial.id, 0, true)))
				.status,
			409,
		);
		await setCategory("legal");
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
		);
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(source.id, version, true),
				)
			).status,
			409,
		);
		await setCategory();
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
			"new category identity requires a new assessment",
		);
		const reassessed = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(source.id, version, true),
		);
		assert.equal(reassessed.status, 200);
		assert(reassessed.assessment);
		version = reassessed.assessment.version;
		await setPolicy();
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
			"policy replacement invalidates old binding",
		);
		const rebound = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(source.id, version, true),
		);
		assert.equal(rebound.status, 200);
		assert(rebound.assessment);
		version = rebound.assessment.version;
		await db
			.update(sourcePrivacyAssessments)
			.set({
				createdAt: new Date(Date.now() - 7200000),
				expiresAt: new Date(Date.now() - 3600000),
			})
			.where(eq(sourcePrivacyAssessments.id, rebound.assessment.id));
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
		);
		const renewed = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(source.id, version, true),
		);
		assert.equal(renewed.status, 200);
		assert(renewed.assessment);
		version = renewed.assessment.version;
		await setPolicy({ ...config, learnerIds: [] });
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, sender),
				),
			);
		await db
			.update(learningPolicyRevisions)
			.set({
				configuration: {
					...config,
					learnerIds: [],
					expiresAt: new Date(Date.now() - 1000).toISOString(),
				},
			})
			.where(eq(learningPolicyRevisions.id, policyId));
		await db.delete(outbox).where(eq(outbox.id, source.id));
		const withdraw = {
			operationId: randomUUID(),
			intentId: source.id,
			expectedVersion: version,
			reason: "Withdraw selected sharing",
			action: "withdraw",
		};
		const withdrawn = await changeSourcePrivacy(db, actor, box, withdraw);
		assert.equal(withdrawn.status, 200);
		assert(withdrawn.assessment);
		version = withdrawn.assessment.version;
		assert.equal(withdrawn.assessment.selectedText, null);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
		);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, first)).status,
			403,
			"positive receipt needs current learning permission",
		);
		await db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, box),
					eq(mailboxMemberships.userId, sender),
				),
			);
		await setPolicy();
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, first)).status,
			200,
		);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, source.id)).status,
			404,
			"old positive receipt cannot revive sharing",
		);
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(source.id, version, true),
				)
			).status,
			409,
			"retained proof cannot reconstruct deleted source",
		);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, withdraw)).status,
			200,
		);
		// Seed only synthetic historical rows to exercise both reserved withdrawal limits.
		const capped = await prepare();
		const initial = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(capped.id, 0, true),
		);
		assert(initial.assessment);
		const capTemplate = initial.assessment;
		await db.insert(sourcePrivacyAssessments).values(
			Array.from({ length: 99 }, (_, i) => ({
				...capTemplate,
				id: randomUUID(),
				version: i + 2,
				requestHash: hash(`cap-${i}`),
			})),
		);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, command(capped.id, 100, true)))
				.status,
			409,
		);
		const terminalCommand = {
			operationId: randomUUID(),
			intentId: capped.id,
			expectedVersion: 100,
			action: "withdraw",
			reason: "Capacity withdrawal",
		};
		const terminal = await changeSourcePrivacy(db, actor, box, terminalCommand);
		assert.equal(terminal.status, 200);
		assert.equal(terminal.assessment?.terminal, true);
		assert.equal(terminal.assessment?.selectedText, null);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, terminalCommand)).status,
			200,
		);
		assert.equal(
			(await changeSourcePrivacy(db, actor, box, command(capped.id, 101, true)))
				.status,
			409,
		);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, capped.id)).status,
			404,
		);
		const globalTarget = await prepare();
		const globalInitial = await changeSourcePrivacy(
			db,
			actor,
			box,
			command(globalTarget.id, 0, true),
		);
		assert(globalInitial.assessment);
		const countRows = await db.execute<{ n: number }>(
			sql`select count(*)::integer n from ${sourcePrivacyAssessments} where mailbox_id=${box}`,
		);
		let remaining = 1000 - countRows.rows[0].n;
		while (remaining > 0) {
			const filler = await prepare();
			const template = {
				...globalInitial.assessment,
				intentId: filler.id,
				attemptId: filler.attempt.id,
			};
			const n = Math.min(100, remaining);
			await db.insert(sourcePrivacyAssessments).values(
				Array.from({ length: n }, (_, i) => ({
					...template,
					id: randomUUID(),
					version: i + 1,
					requestHash: hash(`global-${filler.id}-${i}`),
				})),
			);
			remaining -= n;
		}
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(globalTarget.id, 1, true),
				)
			).status,
			409,
		);
		const globalWithdraw = {
			operationId: randomUUID(),
			intentId: globalTarget.id,
			expectedVersion: 1,
			action: "withdraw",
			reason: "Mailbox capacity withdrawal",
		};
		const globalTerminal = await changeSourcePrivacy(
			db,
			actor,
			box,
			globalWithdraw,
		);
		assert.equal(globalTerminal.status, 200);
		assert.equal(globalTerminal.assessment?.terminal, true);
		assert.equal(
			(await readSharedSourceFragment(db, ownerActor, box, globalTarget.id))
				.status,
			404,
		);
		assert.equal(
			(
				await changeSourcePrivacy(
					db,
					actor,
					box,
					command(globalTarget.id, 2, true),
				)
			).status,
			409,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, org));
		await db.delete(authSessions).where(eq(authSessions.userId, sender));
		for (const id of [sender, owner])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
	}
});
