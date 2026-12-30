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
	messageLabels,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { and, eq } from "drizzle-orm";
import { queryInbox } from "./inbox";
import { labelOperation, normalizeLabel } from "./labels";

test("labels enforce scope, normalization, limits, versions and idempotent message membership", async () => {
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

		const invoke = (
			op:
				| Exclude<Parameters<typeof labelOperation>[3], { operationId: string }>
				| Omit<
						Extract<
							Parameters<typeof labelOperation>[3],
							{ kind: "create_label" }
						>,
						"operationId"
				  >
				| Omit<
						Extract<
							Parameters<typeof labelOperation>[3],
							{ kind: "rename_label" }
						>,
						"operationId"
				  >
				| Omit<
						Extract<
							Parameters<typeof labelOperation>[3],
							{ kind: "delete_label" }
						>,
						"operationId"
				  >
				| Omit<
						Extract<
							Parameters<typeof labelOperation>[3],
							{ kind: "set_label" }
						>,
						"operationId"
				  >,
			userId = author,
			box = mailboxId,
		) =>
			labelOperation(
				db,
				{ organizationId, userId },
				box,
				op.kind === "labels" ? op : { ...op, operationId: randomUUID() },
			);
		const first = randomUUID(),
			second = randomUUID();
		for (const name of ["", "x".repeat(65), "bad\nname", "bad\u202ename"]) {
			assert.equal(
				(await invoke({ kind: "create_label", id: randomUUID(), name })).status,
				400,
			);
		}
		assert.deepEqual(normalizeLabel("  Urgent   Items  "), {
			name: "Urgent Items",
			nameKey: "urgent items",
		});
		assert.equal(
			(
				await invoke(
					{ kind: "create_label", id: first, name: "Urgent" },
					viewer,
				)
			).status,
			404,
		);
		assert.equal((await invoke({ kind: "labels" }, owner)).status, 404);
		const created = await Promise.all([
			invoke({ kind: "create_label", id: first, name: "Urgent" }),
			invoke({ kind: "create_label", id: second, name: "urgent" }),
		]);
		assert.deepEqual(created.map((r) => r.status).sort(), [200, 409]);
		const labels = await db
			.select()
			.from(mailboxLabels)
			.where(eq(mailboxLabels.mailboxId, mailboxId));
		const id = labels[0].id;
		assert.equal(
			(await invoke({ kind: "create_label", id, name: "Urgent" })).status,
			200,
		);
		assert.equal(
			(await invoke({ kind: "create_label", id, name: "Different" })).status,
			409,
		);
		assert.equal(
			(await invoke({ kind: "rename_label", id, name: "Priority", version: 0 }))
				.status,
			400,
		);
		assert.equal(
			(await invoke({ kind: "rename_label", id, name: "Priority", version: 1 }))
				.status,
			200,
		);
		assert.equal(
			(await invoke({ kind: "rename_label", id, name: "Stale", version: 1 }))
				.status,
			409,
		);
		assert.equal(
			(
				await invoke({
					kind: "set_label",
					id,
					messageId: randomUUID(),
					applied: true,
				})
			).status,
			422,
		);
		assert.equal(
			(
				await invoke(
					{ kind: "set_label", id, messageId: sourceId, applied: true },
					viewer,
				)
			).status,
			404,
		);
		assert.equal(
			(
				await invoke(
					{ kind: "set_label", id, messageId: sourceId, applied: true },
					author,
					otherBox,
				)
			).status,
			404,
		);
		for (let i = 0; i < 2; i++)
			assert.equal(
				(
					await invoke({
						kind: "set_label",
						id,
						messageId: sourceId,
						applied: true,
					})
				).status,
				200,
			);
		const listed = await invoke(
			{ kind: "labels", messageId: sourceId },
			viewer,
		);
		assert.ok(listed.data.applied);
		assert.deepEqual(listed.data.applied, [id]);
		assert.equal(listed.data.canManage, false);
		assert.equal(
			(
				await db
					.select()
					.from(messageLabels)
					.where(eq(messageLabels.messageId, sourceId))
			).length,
			1,
		);

		const filtered = await queryInbox(db, actor, mailboxId, {
			kind: "list",
			query: "",
			unreadOnly: false,
			offset: 0,
			labelId: id,
		});
		assert.ok(
			filtered && "rows" in filtered && filtered.rows && filtered.counts,
		);
		assert.equal(filtered.counts.total, 1);
		assert.equal(filtered.rows[0].id, sourceId);
		const unmatched = await queryInbox(db, actor, mailboxId, {
			kind: "list",
			query: "not found",
			unreadOnly: false,
			offset: 0,
			labelId: id,
		});
		assert.ok(unmatched && "counts" in unmatched && unmatched.counts);
		assert.equal(unmatched.counts.total, 0);
		const audits = await db
			.select()
			.from(auditEvents)
			.where(eq(auditEvents.organizationId, organizationId));
		assert.equal(
			audits.filter((r) => r.action === "message.labels_changed").length,
			1,
		);
		assert.ok(audits.every((r) => !JSON.stringify(r).includes("Priority")));

		const removal = {
			kind: "set_label" as const,
			id,
			messageId: sourceId,
			applied: false,
			operationId: randomUUID(),
		};
		assert.equal(
			(await labelOperation(db, actor, mailboxId, removal)).status,
			200,
		);
		await invoke({ kind: "set_label", id, messageId: sourceId, applied: true });
		assert.equal(
			(await labelOperation(db, actor, mailboxId, removal)).status,
			200,
		);
		assert.deepEqual(
			(await invoke({ kind: "labels", messageId: sourceId })).data.applied,
			[id],
		);
		assert.equal(
			(
				await labelOperation(db, actor, mailboxId, {
					...removal,
					applied: true,
				})
			).status,
			409,
		);
		await assert.rejects(
			db.insert(messageLabels).values({
				organizationId,
				mailboxId: otherBox,
				messageId: sourceId,
				labelId: id,
			}),
		);
		for (let i = 0; i < 2; i++)
			assert.equal(
				(
					await invoke({
						kind: "set_label",
						id,
						messageId: sourceId,
						applied: false,
					})
				).status,
				200,
			);
		const empty = await invoke({ kind: "labels", messageId: sourceId });
		assert.deepEqual(empty.data.applied, []);
		await invoke({ kind: "set_label", id, messageId: sourceId, applied: true });
		assert.equal(
			(await invoke({ kind: "delete_label", id, version: 1 })).status,
			409,
		);
		assert.equal(
			(await invoke({ kind: "delete_label", id, version: 2 })).status,
			200,
		);
		assert.equal(
			(
				await db
					.select()
					.from(messageLabels)
					.where(eq(messageLabels.messageId, sourceId))
			).length,
			0,
		);
		await db.insert(mailboxLabels).values(
			Array.from({ length: 99 }, (_, i) => ({
				id: randomUUID(),
				organizationId,
				mailboxId,
				name: `Fixture ${i}`,
				nameKey: `fixture ${i}`,
			})),
		);
		const capped = await Promise.all([
			invoke({ kind: "create_label", id: randomUUID(), name: "Hundred" }),
			invoke({ kind: "create_label", id: randomUUID(), name: "Hundred one" }),
		]);
		assert.deepEqual(capped.map((r) => r.status).sort(), [200, 422]);
		await db
			.delete(mailboxMemberships)
			.where(
				and(
					eq(mailboxMemberships.mailboxId, mailboxId),
					eq(mailboxMemberships.userId, author),
				),
			);
		assert.equal((await invoke({ kind: "labels" })).status, 404);
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.mailboxId, mailboxId)))
				.length,
			0,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		for (const id of [author, viewer, owner, disabled])
			await db.delete(users).where(eq(users.id, id));
		await pool.end();
	}
});
