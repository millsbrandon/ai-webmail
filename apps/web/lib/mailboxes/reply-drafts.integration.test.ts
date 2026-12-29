import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { eq } from "drizzle-orm";
import { draftOperation, type MailDraft } from "./drafts";
import { replySeed } from "./reply-drafts";
import { outgoing } from "./send";

test("reply and forward seeds enforce source scope, retain reviewed context and attachments, and enqueue once", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		mailboxId = randomUUID(),
		otherBox = randomUUID(),
		sourceId = randomUUID();
	const actor = { organizationId, userId };
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Reply fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Reply author",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ ...actor, role: "member" });
		await db.insert(mailboxes).values(
			[mailboxId, otherBox].map((id) => ({
				id,
				organizationId,
				address: `${id}@example.test`,
				displayName: "Fixture",
			})),
		);
		await db
			.insert(mailboxMemberships)
			.values({ ...actor, mailboxId, role: "responder" });
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		const attachment = {
			name: "hello.txt",
			type: "text/plain",
			size: 5,
			data: "aGVsbG8=",
		};
		await db.insert(mailMessages).values({
			id: sourceId,
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uid: 1,
			messageId: "case@example.test",
			contentHash: "a".repeat(64),
			size: 200,
			flags: [],
			importReason: "initial_history",
			subject: "Question",
			sender: "sender@example.test",
			receivedAt: new Date(),
			body: "Original text",
			truncated: false,
			attachmentCount: 1,
			attachments: [attachment],
			replyHeaders: {
				messageId: "Case@Example.test",
				replyTo: ["reply@example.test"],
				to: [
					`${mailboxId}@example.test`,
					"peer@example.test",
					"reply@example.test",
				],
				cc: ["copy@example.test", "peer@example.test"],
				references: ["Earlier@Example.test"],
			},
		});
		const seed = await replySeed(db, actor, mailboxId, sourceId, "reply", true);
		assert.equal(seed.status, 200);
		assert("content" in seed.data && seed.data.content);
		const content = seed.data.content as MailDraft;
		assert.equal(content.recipient, "reply@example.test");
		assert.equal(content.subject, "Re: Question");
		assert.match(content.body, /Original text/);
		assert.deepEqual(content.attachments, []);
		assert.equal(content.replyToMessageId, sourceId);
		assert.equal(
			(await replySeed(db, actor, otherBox, sourceId, "reply", true)).status,
			404,
		);
		assert.equal(
			(
				await replySeed(
					db,
					{ ...actor, userId: randomUUID() },
					mailboxId,
					sourceId,
					"reply",
					true,
				)
			).status,
			404,
		);
		const all = await replySeed(
			db,
			actor,
			mailboxId,
			sourceId,
			"reply_all",
			false,
		);
		assert("content" in all.data && all.data.content);
		assert.equal(
			all.data.content.recipient,
			"reply@example.test, peer@example.test",
		);
		assert.equal(all.data.content.cc, "copy@example.test");
		assert.equal(all.data.content.bcc, undefined);
		content.cc = "reviewed-copy@example.test";
		content.bcc = "reviewed-hidden@example.test";
		const forwarded = await replySeed(
			db,
			actor,
			mailboxId,
			sourceId,
			"forward",
			true,
		);
		assert("content" in forwarded.data && forwarded.data.content);
		assert.deepEqual(forwarded.data.content.attachments, [attachment]);
		assert.equal(forwarded.data.content.recipient, "");
		assert.equal(forwarded.data.content.replyToMessageId, undefined);
		const textOnly = await replySeed(
			db,
			actor,
			mailboxId,
			sourceId,
			"forward",
			false,
		);
		assert("content" in textOnly.data && textOnly.data.content);
		assert.deepEqual(textOnly.data.content.attachments, []);
		const unfinishedId = randomUUID();
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id: unfinishedId,
					version: 0,
					content: { ...content, cc: "unfinished@" },
				})
			).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id: unfinishedId,
					version: 1,
				})
			).status,
			400,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "discard_draft",
					id: unfinishedId,
					version: 1,
				})
			).status,
			200,
		);
		const id = randomUUID();
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id,
					version: 0,
					content,
				})
			).status,
			200,
		);
		const reopened = await draftOperation(db, actor, mailboxId, {
			kind: "draft",
			id,
		});
		assert("content" in reopened.data);
		assert.deepEqual(reopened.data.content, content);
		for (let attempt = 0; attempt < 2; attempt++)
			assert.equal(
				(
					await draftOperation(db, actor, mailboxId, {
						kind: "send_draft",
						id,
						version: 1,
					})
				).status,
				200,
			);
		const queued = await db
			.select()
			.from(outbox)
			.where(eq(outbox.mailboxId, mailboxId));
		assert.equal(queued.length, 1);
		assert.deepEqual(queued[0].replyHeaders, {
			inReplyTo: "Case@Example.test",
			references: ["Earlier@Example.test", "Case@Example.test"],
		});
		assert.equal(queued[0].recipient, "reply@example.test");
		assert.equal(queued[0].cc, content.cc);
		assert.equal(queued[0].bcc, content.bcc);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id: randomUUID(),
					version: 0,
					content: { ...content, replyToMessageId: randomUUID() },
				})
			).status,
			422,
		);
		await db
			.update(outbox)
			.set({
				state: "partially_sent",
				deliveryResult: {
					accepted: ["reply@example.test"],
					rejected: ["reviewed-hidden@example.test"],
					sentCopySaved: false,
				},
			})
			.where(eq(outbox.id, id));
		const delivery = await outgoing(db, actor, mailboxId);
		assert.equal(delivery?.rows?.[0].state, "partially_sent");
		assert.deepEqual(delivery?.rows?.[0].deliveryResult?.rejected, [
			"reviewed-hidden@example.test",
		]);
		assert.equal(
			await outgoing(db, { ...actor, userId: randomUUID() }, mailboxId),
			null,
		);
		const [original] = await db
			.select({ headers: mailMessages.replyHeaders })
			.from(mailMessages)
			.where(eq(mailMessages.id, sourceId));
		assert.ok(original.headers);
		await db
			.update(mailMessages)
			.set({
				replyHeaders: {
					...original.headers,
					addressesComplete: false,
					to: Array.from({ length: 50 }, (_, i) =>
						i === 0 ? `${mailboxId}@example.test` : `person${i}@example.test`,
					),
				},
			})
			.where(eq(mailMessages.id, sourceId));
		const bounded = await replySeed(
			db,
			actor,
			mailboxId,
			sourceId,
			"reply_all",
			false,
		);
		assert("content" in bounded.data && bounded.data.content);
		assert.equal(bounded.data.content.recipient, "");
		assert.equal(bounded.data.content.cc, undefined);
		assert.match(bounded.data.notice ?? "", /50-recipient limit/);
		await db
			.update(mailMessages)
			.set({ replyHeaders: original.headers })
			.where(eq(mailMessages.id, sourceId));
		await db
			.update(mailMessages)
			.set({
				attachments: Array.from({ length: 21 }, () => attachment),
				attachmentCount: 21,
			})
			.where(eq(mailMessages.id, sourceId));
		assert.equal(
			(await replySeed(db, actor, mailboxId, sourceId, "forward", true)).status,
			422,
		);
		assert.equal(
			(await replySeed(db, actor, mailboxId, sourceId, "forward", false))
				.status,
			200,
		);
		const removable = randomUUID(),
			convertible = randomUUID();
		for (const draftId of [removable, convertible])
			assert.equal(
				(
					await draftOperation(db, actor, mailboxId, {
						kind: "save_draft",
						id: draftId,
						version: 0,
						content,
					})
				).status,
				200,
			);
		await db.delete(mailMessages).where(eq(mailMessages.id, sourceId));
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "discard_draft",
					id: removable,
					version: 1,
				})
			).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "send_draft",
					id: convertible,
					version: 1,
				})
			).status,
			422,
		);
		const { replyToMessageId: _source, ...newMessage } = content;
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id: convertible,
					version: 1,
					content: newMessage,
				})
			).status,
			200,
		);
		assert.equal(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "discard_draft",
					id: convertible,
					version: 2,
				})
			).status,
			200,
		);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		assert.equal(
			(await replySeed(db, actor, mailboxId, sourceId, "reply", false)).status,
			404,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
