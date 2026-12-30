import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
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
	organizationMemberships,
	organizations,
	outbox,
	readMarks,
	users,
} from "@ai-webmail/db/schema";
import { importInbox } from "@ai-webmail/domain/inbox-import";
import { and, eq } from "drizzle-orm";
import type { ImapFlow } from "imapflow";
import { moveOperation } from "../../web/lib/mailboxes/moves";
import type { PollAccount } from "./live-poll";
import type { MoveClient } from "./move-message";
import { moveNext } from "./move-queue";
import { syncFolders } from "./sync-folders";

test("durable moves preserve local metadata, recheck rights and never replay uncertain submissions", async () => {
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
		const request = {
			kind: "queue_move" as const,
			id: randomUUID(),
			messageId: sourceId,
			destination: "Archive",
		};
		assert.equal(
			(await moveOperation(db, actor, mailboxId, request)).status,
			404,
		);
		await db
			.update(mailboxMemberships)
			.set({ delete: true })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, mailboxId),
					eq(mailboxMemberships.userId, author),
				),
			);
		assert.equal(
			(await moveOperation(db, actor, mailboxId, request)).status,
			200,
		);
		assert.equal(
			(await moveOperation(db, actor, mailboxId, request)).status,
			200,
		);
		assert.equal(
			(
				await moveOperation(db, actor, mailboxId, {
					...request,
					id: randomUUID(),
				})
			).status,
			409,
		);
		assert.equal(
			(
				await moveOperation(db, { organizationId, userId: owner }, mailboxId, {
					kind: "moves",
				})
			).status,
			404,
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
		await db
			.insert(readMarks)
			.values({ messageId: sourceId, userId: viewer, unread: false });
		await db.insert(messageActivity).values({
			id: randomUUID(),
			organizationId,
			mailboxId,
			messageId: sourceId,
			authorId: author,
			authorName: "Author",
			kind: "note",
			body: "Preserve internal note",
		});
		const account: PollAccount = {
			organizationId,
			mailboxId,
			user: `${mailboxId}@example.test`,
			pass: "unused",
		};
		let moves = 0;
		let currentUid = 1;
		let fail = false;
		const client: MoveClient = {
			capabilities: new Map([
				["MOVE", true],
				["UIDPLUS", true],
			]),
			async list() {
				return [
					{ path: "INBOX", listed: true, flags: new Set<string>() },
					{ path: "Archive", listed: true, flags: new Set<string>() },
				];
			},
			async mailboxOpen(path, options) {
				return {
					path,
					uidValidity: path === "INBOX" ? 1n : 2n,
					readOnly: options.readOnly,
					uidNext: 1,
				};
			},
			async fetchOne() {
				return { uid: currentUid };
			},
			async messageMove(uid, destination) {
				moves++;
				if (fail) throw Error("Lost after provider acceptance");
				return {
					path: destination === "Archive" ? "INBOX" : "Archive",
					destination,
					uidValidity: destination === "Archive" ? 2n : 1n,
					uidMap: new Map([[Number(uid), 9]]),
				};
			},
		};
		const connect = async (
			_account: typeof account,
			operation: (c: MoveClient) => Promise<void>,
		) => operation(client);

		const [original] = await db
			.select()
			.from(mailMessages)
			.where(eq(mailMessages.id, sourceId));
		const conflictingId = randomUUID();
		await db.insert(mailMessages).values({
			...original,
			id: conflictingId,
			path: "Archive",
			uidValidity: 2,
			uid: 9,
		});
		await db
			.insert(readMarks)
			.values({ messageId: conflictingId, userId: viewer, unread: true });
		await moveNext({ db, pool }, account, connect);
		const [confirmed] = await db
			.select()
			.from(mailMoves)
			.where(eq(mailMoves.id, request.id));
		assert.equal(confirmed.state, "reconcile");
		assert.equal(confirmed.destinationUid, 9);
		assert.equal(confirmed.destinationUidValidity, 2);
		assert.equal(moves, 1);
		await db.delete(mailMessages).where(eq(mailMessages.id, conflictingId));
		await db
			.update(mailMoves)
			.set({ updatedAt: new Date(Date.now() - 20000) })
			.where(eq(mailMoves.id, request.id));
		await moveNext({ db, pool }, account, connect);

		const [moved] = await db
			.select()
			.from(mailMoves)
			.where(eq(mailMoves.id, request.id));
		assert.equal(moved.state, "moved");
		assert.equal(
			(
				await db
					.select()
					.from(auditEvents)
					.where(
						and(
							eq(auditEvents.organizationId, organizationId),
							eq(auditEvents.action, "message.moved"),
						),
					)
			).length,
			1,
		);
		assert.equal(moves, 1);
		const [source] = await db
			.select()
			.from(mailMessages)
			.where(eq(mailMessages.id, sourceId));
		assert.equal(source.path, "Archive");
		assert.equal(source.uid, 9);
		assert.equal(source.uidValidity, 2);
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
					.from(readMarks)
					.where(eq(readMarks.messageId, sourceId))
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
			(await moveOperation(db, actor, mailboxId, request)).status,
			200,
		);
		await moveNext({ db, pool }, account, connect);
		assert.equal(moves, 1);
		currentUid = 9;
		const back = { ...request, id: randomUUID(), destination: "INBOX" };
		assert.equal((await moveOperation(db, actor, mailboxId, back)).status, 200);
		await db
			.update(mailboxMemberships)
			.set({ delete: false })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, mailboxId),
					eq(mailboxMemberships.userId, author),
				),
			);
		await moveNext({ db, pool }, account, connect);
		assert.equal(moves, 1);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, back.id)))[0]
				.state,
			"cancelled",
		);
		await db
			.update(mailboxMemberships)
			.set({ delete: true })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, mailboxId),
					eq(mailboxMemberships.userId, author),
				),
			);
		const cancel = { ...back, id: randomUUID() };
		await moveOperation(db, actor, mailboxId, cancel);
		assert.equal(
			(
				await moveOperation(db, actor, mailboxId, {
					kind: "cancel_move",
					id: cancel.id,
				})
			).status,
			200,
		);
		await moveNext({ db, pool }, account, connect);
		assert.equal(moves, 1);
		const unknown = { ...back, id: randomUUID() };
		await moveOperation(db, actor, mailboxId, unknown);
		fail = true;
		await moveNext({ db, pool }, account, connect);
		assert.equal(moves, 2);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, unknown.id)))[0]
				.state,
			"unknown",
		);
		await moveNext({ db, pool }, account, connect);
		assert.equal(moves, 2);
		assert.equal(
			(await moveOperation(db, actor, mailboxId, { ...back, id: randomUUID() }))
				.status,
			409,
		);

		const result = await importInbox(
			db,
			account,
			account.user,
			async () => ({
				inventory: {
					complete: true,
					path: "Archive",
					uidValidity: 2,
					uidNext: 10,
					messages: [],
				},
				content: new Map(),
			}),
			"Archive",
		);
		assert.equal(result.removed, 0);
		await importInbox(db, account, account.user, async () => ({
			inventory: {
				complete: true,
				path: "INBOX",
				uidValidity: 1,
				uidNext: 11,
				messages: [
					{ uid: 10, size: 100, flags: [], messageId: null, contentHash: null },
				],
			},
			content: new Map([
				[
					10,
					{
						sender: "sender@example.test",
						subject: "Public fixture",
						receivedAt: new Date(),
						body: "External body",
						truncated: false,
						attachmentCount: 0,
						attachments: [],
					},
				],
			]),
		}));
		assert.equal(
			(
				await db
					.select()
					.from(mailMessages)
					.where(eq(mailMessages.id, sourceId))
			).length,
			1,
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
					.from(readMarks)
					.where(eq(readMarks.messageId, sourceId))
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

		await importInbox(
			db,
			account,
			account.user,
			async () => ({
				inventory: {
					path: "Archive",
					uidValidity: 3,
					uidNext: 1,
					complete: true,
					messages: [],
				},
				content: new Map(),
			}),
			"Archive",
		);
		await importInbox(
			db,
			account,
			account.user,
			async (previous) => {
				assert.equal(previous?.messages.length, 0);
				return {
					inventory: {
						path: "Archive",
						uidValidity: 3,
						uidNext: 1,
						complete: true,
						messages: [],
					},
					content: new Map(),
				};
			},
			"Archive",
		);
		const absentFolderClient = {
			list: async () => [{ path: "INBOX", listed: true, flags: new Set() }],
			mailboxOpen: async () => ({
				exists: 0,
				uidValidity: 1n,
				uidNext: 11,
				readOnly: true,
			}),
		} as unknown as ImapFlow;
		await syncFolders(db, account, account.user, absentFolderClient);
		assert.equal(
			(
				await db
					.select()
					.from(mailFolders)
					.where(
						and(
							eq(mailFolders.mailboxId, mailboxId),
							eq(mailFolders.path, "Archive"),
						),
					)
			).length,
			1,
		);
		assert.equal(
			(
				await db
					.select()
					.from(mailMessages)
					.where(eq(mailMessages.id, sourceId))
			).length,
			1,
		);
		// Recovery of an interrupted submitting row never invokes the provider again.
		await db
			.update(mailMoves)
			.set({ state: "submitting" })
			.where(eq(mailMoves.id, unknown.id));
		await moveNext({ db, pool }, account, connect);
		assert.equal(moves, 2);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, unknown.id)))[0]
				.state,
			"unknown",
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.mailboxId, mailboxId)))
				.length,
			0,
		);
		// One stubborn local conflict cannot starve a different queued move.
		const newerId = randomUUID();
		await db.insert(mailMessages).values({
			...original,
			id: newerId,
			path: "INBOX",
			uid: 2,
			uidValidity: 1,
		});
		const blockingCopy = randomUUID();
		await db.insert(mailMessages).values({
			...original,
			id: blockingCopy,
			path: "INBOX",
			uid: 9,
			uidValidity: 1,
		});
		await db
			.insert(readMarks)
			.values({ messageId: blockingCopy, userId: viewer, unread: true });
		await db
			.update(mailMoves)
			.set({
				state: "reconcile",
				destinationUid: 9,
				destinationUidValidity: 1,
				updatedAt: new Date(Date.now() - 20000),
			})
			.where(eq(mailMoves.id, unknown.id));
		const nextRequest = { ...request, id: randomUUID(), messageId: newerId };
		assert.equal(
			(await moveOperation(db, actor, mailboxId, nextRequest)).status,
			200,
		);
		currentUid = 2;
		fail = false;
		client.mailboxOpen = async (path, options) => ({
			path,
			uidValidity: path === "INBOX" ? 1n : 3n,
			readOnly: options.readOnly,
			uidNext: 1,
		});
		client.messageMove = async () => {
			moves++;
			return {
				path: "INBOX",
				destination: "Archive",
				uidValidity: 3n,
				uidMap: new Map([[2, 12]]),
			};
		};
		await moveNext({ db, pool }, account, connect);
		assert.equal(
			(await db.select().from(mailMoves).where(eq(mailMoves.id, unknown.id)))[0]
				.state,
			"reconcile",
		);
		assert.equal(
			(
				await db
					.select()
					.from(mailMoves)
					.where(eq(mailMoves.id, nextRequest.id))
			)[0].state,
			"moved",
		);
		assert.equal(moves, 3);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		for (const id of [author, viewer, owner, disabled])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
	}
});
