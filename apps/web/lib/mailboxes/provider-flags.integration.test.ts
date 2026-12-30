import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxLabels,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	messageAssignments,
	messageLabels,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { and, eq } from "drizzle-orm";
import { queryInbox } from "./inbox";

test("provider stars combine scoped filters and preserve independent personal read state", async () => {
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

		await db.insert(mailFolders).values({
			organizationId,
			mailboxId: otherBox,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		const query = {
			kind: "list" as const,
			query: "",
			unreadOnly: false,
			offset: 0,
		};
		async function list(
			userId = author,
			extra: Partial<typeof query> & {
				starredOnly?: boolean;
				labelId?: string;
				assignedToMe?: boolean;
			} = {},
		) {
			const result = await queryInbox(
				db,
				{ organizationId, userId },
				mailboxId,
				{ ...query, ...extra },
			);
			assert.ok(result && "rows" in result && result.rows);
			return result;
		}
		await db
			.update(mailMessages)
			.set({ flags: ["\\seen", "\\flagged"] })
			.where(eq(mailMessages.id, sourceId));
		const [source] = await db
			.select()
			.from(mailMessages)
			.where(eq(mailMessages.id, sourceId));
		await db
			.insert(mailMessages)
			.values({ ...source, id: randomUUID(), uid: 2, flags: [] });
		await db
			.insert(mailMessages)
			.values({ ...source, id: randomUUID(), mailboxId: otherBox });
		assert.equal((await list(author, { starredOnly: true })).counts.total, 1);
		assert.equal((await list(author, { starredOnly: true })).counts.unread, 0);
		assert.equal(
			(await list(author, { starredOnly: true })).rows[0].starred,
			true,
		);
		assert.equal(
			(await list(author, { starredOnly: true, unreadOnly: true })).rows.length,
			0,
		);
		assert.equal(
			(await list(author, { starredOnly: true, query: "absent-term" })).counts
				.total,
			0,
		);
		const labelId = randomUUID();
		await db.insert(mailboxLabels).values({
			id: labelId,
			organizationId,
			mailboxId,
			name: "Priority",
			nameKey: "priority",
		});
		await db
			.insert(messageLabels)
			.values({ organizationId, mailboxId, messageId: sourceId, labelId });
		await db.insert(messageAssignments).values({
			organizationId,
			mailboxId,
			messageId: sourceId,
			assigneeId: author,
			assigneeName: "Author",
			version: 1,
		});
		assert.equal(
			(await list(author, { starredOnly: true, labelId, assignedToMe: true }))
				.counts.total,
			1,
		);
		assert.equal(
			(await list(viewer, { starredOnly: true, labelId, assignedToMe: true }))
				.counts.total,
			0,
		);
		await queryInbox(db, { organizationId, userId: viewer }, mailboxId, {
			kind: "mark",
			id: sourceId,
			unread: true,
		});
		assert.equal(
			(await list(viewer, { starredOnly: true, unreadOnly: true })).counts
				.total,
			1,
		);
		assert.equal(
			(await list(author, { starredOnly: true, unreadOnly: true })).counts
				.total,
			0,
		);
		await db
			.update(mailMessages)
			.set({ flags: ["\\flagged"] })
			.where(eq(mailMessages.id, sourceId));
		assert.equal(
			(await list(author, { starredOnly: true, unreadOnly: true })).counts
				.total,
			1,
		);
		await queryInbox(db, actor, mailboxId, {
			kind: "mark",
			id: sourceId,
			unread: false,
		});
		await db
			.update(mailMessages)
			.set({ flags: ["\\seen"] })
			.where(eq(mailMessages.id, sourceId));
		assert.equal((await list(author, { starredOnly: true })).counts.total, 0);
		assert.equal((await list(author)).counts.total, 2);
		for (const [userId, unread] of [
			[author, false],
			[viewer, true],
		] as const) {
			const detail = await queryInbox(
				db,
				{ organizationId, userId },
				mailboxId,
				{ kind: "detail", id: sourceId },
			);
			assert.ok(detail && "message" in detail && detail.message);
			assert.equal(detail.message.starred, false);
			assert.equal(detail.message.unread, unread);
		}
		assert.equal(
			await queryInbox(db, actor, otherBox, { ...query, starredOnly: true }),
			null,
		);
		assert.equal(
			await queryInbox(db, { organizationId, userId: owner }, mailboxId, {
				...query,
				starredOnly: true,
			}),
			null,
		);
		await db
			.delete(mailboxMemberships)
			.where(
				and(
					eq(mailboxMemberships.mailboxId, mailboxId),
					eq(mailboxMemberships.userId, author),
				),
			);
		assert.equal(
			await queryInbox(db, actor, mailboxId, { ...query, starredOnly: true }),
			null,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		for (const id of [author, viewer, owner, disabled])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
	}
});
