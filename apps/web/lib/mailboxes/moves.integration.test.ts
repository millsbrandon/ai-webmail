import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	mailMoves,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { POST } from "../../app/api/inbox/route";
import { csrfCookieName, sessionCookieName } from "../auth/csrf";
import { createSession } from "../auth/sessions";
import { queryInbox } from "./inbox";

test("move HTTP controls enforce gates, shared status, actor cancellation and scope", async () => {
	const originalDatabaseUrl = process.env.DATABASE_URL;
	const url = new URL(originalDatabaseUrl ?? "");
	url.pathname = "/webmail_test";
	process.env.DATABASE_URL = url.href;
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
	const previousFlag = process.env.MAIL_MOVES_ENABLED;
	const previousOrigin = process.env.APP_ORIGIN;
	process.env.APP_ORIGIN = "http://localhost:3100";
	process.env.MAIL_MOVES_ENABLED = "false";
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
				status: "active",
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
		await db
			.update(mailboxMemberships)
			.set({ delete: true })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, mailboxId),
					eq(mailboxMemberships.userId, author),
				),
			);
		const sessions = new Map(
			await Promise.all(
				[author, viewer, owner, disabled].map(
					async (id) => [id, await createSession(db, id)] as const,
				),
			),
		);
		await db
			.update(users)
			.set({ status: "disabled" })
			.where(eq(users.id, disabled));
		async function call(body: object, userId = author, csrf = true) {
			const session = sessions.get(userId);
			assert.ok(session);
			return POST(
				new NextRequest("http://localhost:3100/api/inbox", {
					method: "POST",
					headers: {
						origin: "http://localhost:3100",
						"Content-Type": "application/json",
						cookie: `${sessionCookieName}=${session.sessionToken}; ${csrfCookieName}=${session.csrfToken}`,
						...(csrf ? { "x-csrf-token": session.csrfToken } : {}),
					},
					body: JSON.stringify({ organizationId, mailboxId, ...body }),
				}),
			);
		}
		const queued = {
			kind: "queue_move",
			id: randomUUID(),
			messageId: sourceId,
			destination: "Archive",
		};
		assert.equal((await call(queued)).status, 409);
		assert.equal(
			(await call({ kind: "list", starredOnly: "yes" })).status,
			400,
		);
		process.env.MAIL_MOVES_ENABLED = "true";
		assert.equal((await call(queued, author, false)).status, 403);
		assert.equal((await call({ ...queued, messageId: "bad" })).status, 400);
		for (const id of [viewer, owner, disabled])
			assert.ok([401, 404].includes((await call(queued, id)).status));
		assert.equal((await call({ ...queued, mailboxId: otherBox })).status, 404);
		assert.equal((await call(queued)).status, 200);
		assert.equal((await call(queued)).status, 200);
		const status = await call({ kind: "moves", messageId: sourceId }, viewer);
		assert.equal(status.headers.get("cache-control"), "private, no-store");
		const shared = await status.json();
		assert.equal(shared.moves.length, 1);
		assert.equal(shared.moves[0].canCancel, false);
		assert.equal(shared.canMove, false);
		assert.equal(
			(
				await (
					await call({ kind: "moves", messageId: randomUUID() }, viewer)
				).json()
			).moves.length,
			0,
		);
		assert.equal((await call({ kind: "moves" }, owner)).status, 404);
		await db
			.update(mailboxMemberships)
			.set({ delete: true })
			.where(
				and(
					eq(mailboxMemberships.mailboxId, mailboxId),
					eq(mailboxMemberships.userId, viewer),
				),
			);
		assert.equal(
			(await call({ kind: "cancel_move", id: queued.id }, viewer)).status,
			404,
		);
		await db
			.update(mailMoves)
			.set({ state: "unknown" })
			.where(eq(mailMoves.id, queued.id));
		for (const userId of [author, viewer]) {
			const listed = await queryInbox(
				db,
				{ organizationId, userId },
				mailboxId,
				{ kind: "list", query: "", unreadOnly: false, offset: 0 },
			);
			assert.ok(listed && "rows" in listed && listed.rows);
			assert.equal(listed.rows[0].moveState, "unknown");
			const detail = await queryInbox(
				db,
				{ organizationId, userId },
				mailboxId,
				{ kind: "detail", id: sourceId },
			);
			assert.ok(detail && "message" in detail && detail.message);
			assert.equal(detail.message.moveState, "unknown");
			assert.equal(detail.message.path, "INBOX");
		}
		assert.equal(
			(await call({ kind: "cancel_move", id: queued.id })).status,
			409,
		);
		await db
			.update(mailMoves)
			.set({ state: "queued" })
			.where(eq(mailMoves.id, queued.id));
		process.env.MAIL_MOVES_ENABLED = "false";
		assert.equal(
			(await call({ kind: "cancel_move", id: queued.id })).status,
			200,
		);
		assert.equal(
			(await call({ kind: "cancel_move", id: queued.id })).status,
			200,
		);
		assert.equal(
			(await (await call({ kind: "moves", messageId: sourceId })).json())
				.moves[0].state,
			"cancelled",
		);
	} finally {
		if (previousFlag === undefined) delete process.env.MAIL_MOVES_ENABLED;
		else process.env.MAIL_MOVES_ENABLED = previousFlag;
		if (previousOrigin === undefined) delete process.env.APP_ORIGIN;
		else process.env.APP_ORIGIN = previousOrigin;
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		for (const id of [author, viewer, owner, disabled])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
		await globalThis.webmailDatabase?.pool.end();
		globalThis.webmailDatabase = undefined;
		if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
		else process.env.DATABASE_URL = originalDatabaseUrl;
	}
});
