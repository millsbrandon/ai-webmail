import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	mailboxes,
	mailboxLabels,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	mailMoves,
	messageActivity,
	messageLabels,
	moveRecoveries,
	organizationMemberships,
	organizations,
	outbox,
	readMarks,
	users,
} from "@ai-webmail/db/schema";
import { and, eq } from "drizzle-orm";
import { recoveryOperation } from "../../web/lib/mailboxes/move-recovery";
import type { Inspection, MoveInspector } from "./inspect-move";
import type { PollAccount } from "./live-poll";
import { moveNext } from "./move-queue";
import { recoverMove } from "./recover-move";

test("owner recovery verifies provider evidence, rechecks grants and preserves original metadata", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		otherBox = randomUUID(),
		sourceId = randomUUID();
	const author = randomUUID(),
		viewer = randomUUID(),
		owner = randomUUID(),
		disabled = randomUUID();
	const actor = { organizationId, userId: author };
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Internal fixture" });
		await db.insert(users).values(
			[author, viewer, owner, disabled].map((id, i) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: [
					"Alex Author",
					"Vera Viewer",
					"Olivia Owner",
					"Inactive Member",
				][i],
				passwordHash: "unused",
				status: id === disabled ? "disabled" : "active",
			})),
		);
		await db.insert(organizationMemberships).values(
			[author, viewer, owner, disabled].map((userId) => ({
				organizationId,
				userId,
				role: userId === owner ? ("owner" as const) : ("member" as const),
			})),
		);
		await db.insert(mailboxes).values(
			[mailboxId, otherBox].map((id) => ({
				id,
				organizationId,
				address: `${id}@example.test`,
				displayName: "Fixture",
			})),
		);
		await db.insert(mailboxMemberships).values([
			{ ...actor, mailboxId, role: "responder" },
			{ organizationId, userId: viewer, mailboxId, role: "viewer" },
			{ organizationId, userId: disabled, mailboxId, role: "responder" },
		]);
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		await db.insert(mailMessages).values({
			id: sourceId,
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uid: 1,
			size: 100,
			contentHash: "a".repeat(64),
			flags: [],
			importReason: "initial_history",
			subject: "Public fixture",
			sender: "sender@example.test",
			receivedAt: new Date(),
			body: "External body",
			truncated: false,
			attachmentCount: 0,
			attachments: [],
		});

		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "Archive",
			uidValidity: 2,
			uidNext: 1,
			revision: 1,
		});
		const raw = Buffer.from(
			"Subject: Synthetic recovery\r\n\r\nOwned fixture bytes",
		);
		const hash = createHash("sha256").update(raw).digest("hex");
		await db
			.update(mailMessages)
			.set({ contentHash: hash, size: raw.length })
			.where(eq(mailMessages.id, sourceId));
		const moveId = randomUUID();
		await db.insert(mailMoves).values({
			id: moveId,
			organizationId,
			mailboxId,
			actorId: author,
			messageId: sourceId,
			source: "INBOX",
			destination: "Archive",
			uid: 1,
			uidValidity: 1,
			state: "unknown",
			destinationUidValidity: 2,
			destinationStartUidNext: 9,
			sourceContentHash: hash,
			sourceSize: raw.length,
		});
		await assert.rejects(
			async () => {
				await db.insert(moveRecoveries).values({
					id: randomUUID(),
					organizationId,
					mailboxId,
					moveId,
					actorId: owner,
					mode: "destination",
					candidateId: randomUUID(),
					candidateUid: null,
				});
			},
			(error: unknown) =>
				error instanceof Error &&
				typeof error.cause === "object" &&
				error.cause !== null &&
				"code" in error.cause &&
				error.cause.code === "23514",
		);

		const ownerActor = { organizationId, userId: owner };
		const request = {
			kind: "recover_move" as const,
			id: randomUUID(),
			moveId,
			mode: "source" as const,
		};
		assert.equal(
			(await recoveryOperation(db, ownerActor, mailboxId, request)).status,
			404,
		);
		await db
			.update(mailboxMemberships)
			.set({ delete: true })
			.where(eq(mailboxMemberships.userId, author));
		assert.equal(
			(await recoveryOperation(db, actor, mailboxId, request)).status,
			404,
		);
		await db
			.insert(mailboxMemberships)
			.values({ ...ownerActor, mailboxId, role: "responder", delete: true });
		assert.equal(
			(await recoveryOperation(db, ownerActor, otherBox, request)).status,
			404,
		);
		assert.equal(
			(await recoveryOperation(db, ownerActor, mailboxId, request)).status,
			200,
		);
		assert.equal(
			(await recoveryOperation(db, ownerActor, mailboxId, request)).status,
			200,
		);
		assert.equal(
			(
				await recoveryOperation(db, ownerActor, mailboxId, {
					...request,
					id: randomUUID(),
				})
			).status,
			409,
		);
		const account: PollAccount = {
			organizationId,
			mailboxId,
			user: `${mailboxId}@example.test`,
			pass: "unused",
		};
		let current = "",
			sourcePresent = true,
			targetPresent = true,
			reads = 0;
		const client: MoveInspector = {
			async mailboxOpen(path) {
				current = path;
				return {
					path,
					readOnly: true,
					uidValidity: path === "INBOX" ? 1n : 2n,
					uidNext: path === "INBOX" ? 2 : 10,
				};
			},
			async fetchOne(id, query) {
				reads++;
				const expected = current === "INBOX" ? 1 : 9;
				if (
					Number(id) !== expected ||
					!(current === "INBOX" ? sourcePresent : targetPresent)
				)
					return false;
				return {
					uid: expected,
					size: raw.length,
					...(query.source ? { source: raw } : {}),
				};
			},
			async fetchAll() {
				return targetPresent ? [{ uid: 9, size: raw.length }] : [];
			},
		};
		const connect = async (
			_account: PollAccount,
			operation: (client: MoveInspector) => Promise<Inspection>,
		) => operation(client);
		await recoverMove({ db, pool }, account, connect);
		assert.equal(
			(
				await db
					.select()
					.from(moveRecoveries)
					.where(eq(moveRecoveries.id, request.id))
			)[0].state,
			"blocked",
		);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, moveId)))[0]
				.state,
			"unknown",
		);
		targetPresent = false;
		const second = { ...request, id: randomUUID() };
		assert.equal(
			(await recoveryOperation(db, ownerActor, mailboxId, second)).status,
			200,
		);
		await recoverMove({ db, pool }, account, connect);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, moveId)))[0]
				.state,
			"failed",
		);
		assert.equal(
			(
				await db
					.select()
					.from(moveRecoveries)
					.where(eq(moveRecoveries.id, second.id))
			)[0].state,
			"resolved",
		);
		// An owner-selected destination is byte-verified evidence, never a guessed UIDPLUS result.
		await db
			.update(mailMoves)
			.set({ state: "unknown" })
			.where(eq(mailMoves.id, moveId));
		const [original] = await db
			.select()
			.from(mailMessages)
			.where(eq(mailMessages.id, sourceId));
		const copyId = randomUUID();
		await db.insert(mailMessages).values({
			...original,
			id: copyId,
			path: "Archive",
			uid: 9,
			uidValidity: 2,
		});
		const options = await recoveryOperation(db, ownerActor, mailboxId, {
			kind: "move_candidates",
			moveId,
		});
		assert.ok("candidates" in options.data && options.data.candidates);
		assert.equal(options.data.candidates[0].id, copyId);
		const selected = {
			...request,
			id: randomUUID(),
			mode: "destination" as const,
			candidateId: copyId,
		};
		assert.equal(
			(
				await recoveryOperation(db, ownerActor, mailboxId, {
					...selected,
					candidateId: sourceId,
				})
			).status,
			422,
		);
		assert.equal(
			(await recoveryOperation(db, ownerActor, mailboxId, selected)).status,
			200,
		);
		sourcePresent = false;
		targetPresent = true;
		await recoverMove({ db, pool }, account, async (acc, operation) => {
			const result = await connect(acc, operation);
			await db
				.update(mailboxMemberships)
				.set({ delete: false })
				.where(eq(mailboxMemberships.userId, owner));
			return result;
		});
		assert.equal(
			(
				await db
					.select()
					.from(moveRecoveries)
					.where(eq(moveRecoveries.id, selected.id))
			)[0].state,
			"blocked",
		);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, moveId)))[0]
				.state,
			"unknown",
		);
		await db
			.update(mailboxMemberships)
			.set({ delete: true })
			.where(eq(mailboxMemberships.userId, owner));
		const final = { ...selected, id: randomUUID() };
		assert.equal(
			(await recoveryOperation(db, ownerActor, mailboxId, final)).status,
			200,
		);
		await db
			.update(moveRecoveries)
			.set({ state: "checking" })
			.where(eq(moveRecoveries.id, final.id));
		await recoverMove({ db, pool }, account, connect);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, moveId)))[0]
				.state,
			"reconcile",
		);
		// Provider identity changes after inspection cannot overwrite a different local epoch.
		await db
			.update(mailFolders)
			.set({ uidValidity: 3 })
			.where(
				and(
					eq(mailFolders.mailboxId, mailboxId),
					eq(mailFolders.path, "Archive"),
				),
			);
		await db
			.update(mailMoves)
			.set({ updatedAt: new Date(Date.now() - 20000) })
			.where(eq(mailMoves.id, moveId));
		await moveNext({ db, pool }, account, async () => {
			throw Error("Unexpected mutation");
		});
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, moveId)))[0]
				.state,
			"reconcile",
		);
		assert.equal(
			(
				await db
					.select()
					.from(mailMessages)
					.where(eq(mailMessages.id, sourceId))
			)[0].path,
			"INBOX",
		);
		await db
			.update(mailFolders)
			.set({ uidValidity: 2 })
			.where(
				and(
					eq(mailFolders.mailboxId, mailboxId),
					eq(mailFolders.path, "Archive"),
				),
			);
		const labelId = randomUUID();
		await db.insert(mailboxLabels).values({
			id: labelId,
			organizationId,
			mailboxId,
			name: "Keep",
			nameKey: "keep",
		});
		await db
			.insert(messageLabels)
			.values({ organizationId, mailboxId, messageId: sourceId, labelId });
		await db.insert(messageActivity).values({
			id: randomUUID(),
			organizationId,
			mailboxId,
			messageId: sourceId,
			kind: "note",
			authorId: author,
			authorName: "Author",
			body: "Retained history",
		});
		await db
			.insert(readMarks)
			.values({ messageId: sourceId, userId: viewer, unread: false });
		await db
			.update(mailMoves)
			.set({ updatedAt: new Date(Date.now() - 20000) })
			.where(eq(mailMoves.id, moveId));
		// A concurrent metadata writer holds the same parent SHARE lock used by app services.
		const writer = await pool.connect();
		let running: Promise<void> | undefined;
		try {
			await writer.query("begin");
			await writer.query(
				"select id from app.mail_messages where id=$1 for share",
				[copyId],
			);
			await writer.query(
				"insert into app.read_marks(message_id,user_id,unread) values($1,$2,true)",
				[copyId, viewer],
			);
			running = moveNext({ db, pool }, account, async () => {
				throw Error("Unexpected mutation");
			});
			let waiting = false;
			for (let attempt = 0; attempt < 100; attempt++) {
				const result = await pool.query(
					"select 1 from pg_stat_activity where datname=current_database() and application_name='ai-webmail' and wait_event_type='Lock' and query like '%for update%'",
				);
				if (result.rowCount) {
					waiting = true;
					break;
				}
				await setTimeout(10);
			}
			assert.equal(waiting, true);
			await writer.query("commit");
			await running;
			assert.equal(
				(await db.select().from(mailMoves).where(eq(mailMoves.id, moveId)))[0]
					.state,
				"reconcile",
			);
			assert.equal(
				(
					await db
						.select()
						.from(readMarks)
						.where(eq(readMarks.messageId, copyId))
				).length,
				1,
			);
		} finally {
			await writer.query("rollback");
			writer.release();
			await running;
		}
		// Remove only synthetic fixture metadata to exercise untouched duplicate consolidation.
		await db.delete(readMarks).where(eq(readMarks.messageId, copyId));
		await db
			.update(mailMoves)
			.set({ updatedAt: new Date(Date.now() - 20000) })
			.where(eq(mailMoves.id, moveId));
		let providerMoves = 0;
		await moveNext({ db, pool }, account, async () => {
			providerMoves++;
			throw Error("No provider mutation allowed");
		});
		assert.equal(providerMoves, 0);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, moveId)))[0]
				.state,
			"moved",
		);
		assert.equal(
			(
				await db
					.select()
					.from(mailMessages)
					.where(eq(mailMessages.id, sourceId))
			)[0].path,
			"Archive",
		);
		assert.equal(
			(await db.select().from(mailMessages).where(eq(mailMessages.id, copyId)))
				.length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(messageLabels)
					.where(eq(messageLabels.messageId, sourceId))
			).length,
			1,
		);
		assert.equal(
			(
				await db
					.select()
					.from(messageActivity)
					.where(eq(messageActivity.messageId, sourceId))
			).length,
			1,
		);
		assert.equal(
			(
				await db
					.select()
					.from(readMarks)
					.where(eq(readMarks.messageId, sourceId))
			).length,
			1,
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.mailboxId, mailboxId)))
				.length,
			0,
		);
		assert.ok(reads > 0);
		assert.equal(
			(
				await db
					.select()
					.from(auditEvents)
					.where(
						and(
							eq(auditEvents.organizationId, organizationId),
							eq(auditEvents.action, "message.move_recovered"),
						),
					)
			).length,
			2,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		for (const id of [author, viewer, owner, disabled])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
	}
});
