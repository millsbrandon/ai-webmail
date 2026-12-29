import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	auditEvents,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	messageActivity,
	messageAssignments,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { and, eq } from "drizzle-orm";
import { queryInbox } from "./inbox";
import { internalActivity } from "./internal-activity";

test("internal notes and assignments enforce capabilities, idempotency, versions, retention and isolation from sending", async () => {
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
		const read = () =>
			internalActivity(db, actor, mailboxId, sourceId, { kind: "activity" });
		const initial = await read();
		assert.equal(initial.status, 200);
		assert.ok(initial.data.candidates);
		assert.deepEqual(
			new Set(initial.data.candidates.map((c) => c.id)),
			new Set([author, viewer]),
		);
		assert.equal(
			(
				await internalActivity(
					db,
					{ ...actor, userId: owner },
					mailboxId,
					sourceId,
					{ kind: "activity" },
				)
			).status,
			404,
		);
		assert.equal(
			(
				await internalActivity(db, actor, otherBox, sourceId, {
					kind: "activity",
				})
			).status,
			404,
		);
		const note = {
			kind: "add_note" as const,
			operationId: randomUUID(),
			body: "Internal only <script>not executable</script>",
		};
		assert.equal(
			(
				await internalActivity(
					db,
					{ ...actor, userId: viewer },
					mailboxId,
					sourceId,
					note,
				)
			).status,
			404,
		);
		for (const body of [" ", "x".repeat(4001), "bad\0note"])
			assert.equal(
				(
					await internalActivity(db, actor, mailboxId, sourceId, {
						...note,
						body,
					})
				).status,
				400,
			);
		const attempts = await Promise.all([
			internalActivity(db, actor, mailboxId, sourceId, note),
			internalActivity(db, actor, mailboxId, sourceId, note),
		]);
		assert.ok(attempts.every((r) => [200, 409].includes(r.status)));
		assert.equal(
			(await internalActivity(db, actor, mailboxId, sourceId, note)).status,
			200,
		);
		assert.equal(
			(
				await internalActivity(db, actor, mailboxId, sourceId, {
					...note,
					body: "Different text",
				})
			).status,
			409,
		);
		assert.equal(
			(
				await db
					.select()
					.from(messageActivity)
					.where(eq(messageActivity.id, note.operationId))
			).length,
			1,
		);
		const viewerRead = await internalActivity(
			db,
			{ ...actor, userId: viewer },
			mailboxId,
			sourceId,
			{ kind: "activity" },
		);
		assert.equal(viewerRead.status, 200);
		assert.equal(viewerRead.data.canNote, false);
		assert.equal(viewerRead.data.entries?.[0].body, note.body);
		const assignment = {
			kind: "assign_message" as const,
			operationId: randomUUID(),
			assigneeId: viewer,
			version: 0,
		};
		assert.equal(
			(
				await internalActivity(db, actor, mailboxId, sourceId, {
					...assignment,
					assigneeId: disabled,
				})
			).status,
			422,
		);
		assert.equal(
			(
				await internalActivity(db, actor, mailboxId, sourceId, {
					...assignment,
					assigneeId: owner,
				})
			).status,
			422,
		);
		assert.equal(
			(await internalActivity(db, actor, mailboxId, sourceId, assignment))
				.status,
			200,
		);
		assert.equal(
			(await internalActivity(db, actor, mailboxId, sourceId, assignment))
				.status,
			200,
		);
		assert.equal(
			(
				await internalActivity(db, actor, mailboxId, sourceId, {
					...assignment,
					operationId: randomUUID(),
					assigneeId: null,
				})
			).status,
			409,
		);
		assert.equal((await read()).data.assignment?.version, 1);
		const assignedList = async (userId: string, options = {}) => {
			const result = await queryInbox(
				db,
				{ organizationId, userId },
				mailboxId,
				{
					kind: "list",
					query: "",
					unreadOnly: false,
					offset: 0,
					assignedToMe: true,
					...options,
				},
			);
			assert.ok(result && "rows" in result && result.rows && result.counts);
			return { rows: result.rows, counts: result.counts };
		};
		assert.equal((await assignedList(author)).counts.total, 0);
		assert.equal((await assignedList(viewer)).counts.total, 1);
		assert.equal((await assignedList(viewer)).rows[0].id, sourceId);
		assert.equal(
			(await assignedList(viewer, { query: "absent" })).counts.total,
			0,
		);
		assert.equal(
			(await assignedList(viewer, { path: "Sent" })).counts.total,
			0,
		);
		assert.equal(
			(await assignedList(viewer, { unreadOnly: true })).counts.unread,
			1,
		);
		assert.equal(
			await queryInbox(db, { organizationId, userId: viewer }, otherBox, {
				kind: "list",
				query: "",
				unreadOnly: false,
				offset: 0,
				assignedToMe: true,
			}),
			null,
		);

		await db
			.delete(mailboxMemberships)
			.where(
				and(
					eq(mailboxMemberships.mailboxId, mailboxId),
					eq(mailboxMemberships.userId, viewer),
				),
			);
		assert.equal((await read()).data.assigneeAvailable, false);
		assert.equal(
			await queryInbox(db, { organizationId, userId: viewer }, mailboxId, {
				kind: "list",
				query: "",
				unreadOnly: false,
				offset: 0,
				assignedToMe: true,
			}),
			null,
		);

		assert.equal(
			(
				await internalActivity(
					db,
					{ ...actor, userId: viewer },
					mailboxId,
					sourceId,
					{ kind: "activity" },
				)
			).status,
			404,
		);
		assert.equal(
			(
				await internalActivity(db, actor, mailboxId, sourceId, {
					...assignment,
					operationId: randomUUID(),
					version: 1,
					assigneeId: null,
				})
			).status,
			200,
		);
		const events = await db
			.select()
			.from(auditEvents)
			.where(eq(auditEvents.organizationId, organizationId));
		assert.equal(events.length, 3);
		assert.ok(
			events.every((e) => !JSON.stringify(e).includes("Internal only")),
		);
		const at = new Date();
		await db.insert(messageActivity).values(
			Array.from({ length: 55 }, (_, i) => ({
				id: randomUUID(),
				organizationId,
				mailboxId,
				messageId: sourceId,
				kind: "note" as const,
				authorId: author,
				authorName: "Alex Author",
				body: `Page fixture ${i}`,
				createdAt: at,
			})),
		);
		const page = await read();
		assert.equal(page.data.entries?.length, 50);
		assert.ok(page.data.nextCursor);
		const older = await internalActivity(db, actor, mailboxId, sourceId, {
			kind: "activity",
			before: page.data.nextCursor,
		});
		assert.equal(older.status, 200);
		assert.equal(older.data.entries?.length, 8);
		assert.equal(
			new Set(
				[...(page.data.entries ?? []), ...(older.data.entries ?? [])].map(
					(e) => e.id,
				),
			).size,
			58,
		);
		await db.delete(mailMessages).where(eq(mailMessages.id, sourceId));
		const retained = await read();
		assert.equal(retained.status, 200);
		assert.equal(retained.data.sourceMissing, true);
		assert.equal(
			(
				await internalActivity(db, actor, mailboxId, sourceId, {
					...note,
					operationId: randomUUID(),
					body: "Retained follow-up",
				})
			).status,
			200,
		);
		assert.equal(
			(
				await internalActivity(db, actor, mailboxId, randomUUID(), {
					...note,
					operationId: randomUUID(),
				})
			).status,
			422,
		);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.mailboxId, mailboxId)))
				.length,
			0,
		);
		assert.equal(
			(
				await db
					.select()
					.from(messageAssignments)
					.where(eq(messageAssignments.mailboxId, mailboxId))
			).length,
			1,
		);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, author));
		assert.equal((await read()).status, 404);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, author));
		await db.delete(users).where(eq(users.id, viewer));
		await db.delete(users).where(eq(users.id, owner));
		await db.delete(users).where(eq(users.id, disabled));
		await pool.end();
	}
});
