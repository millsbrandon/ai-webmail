import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorHeads as heads,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { eq, inArray } from "drizzle-orm";
import { createSession } from "../auth/sessions";
import { ownerOperation } from "../owner";

test("owner draft configuration requires explicit compose access, server activation, known folder and an idle mailbox", async () => {
	const { db, pool } = createDatabase(process.env.DATABASE_URL ?? "");
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		owner = randomUUID(),
		member = randomUUID();
	const originalFlag = process.env.MAIL_DRAFTS_ENABLED;
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Draft configuration fixture" });
		await db.insert(users).values(
			[owner, member].map((id) => ({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Fixture",
				passwordHash: "unused",
			})),
		);
		await db.insert(organizationMemberships).values([
			{ organizationId, userId: owner, role: "owner" },
			{ organizationId, userId: member, role: "member" },
		]);
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: `${mailboxId}@example.test`,
			displayName: "Fixture",
		});
		await db
			.insert(mailboxConnections)
			.values({ organizationId, mailboxId, credential: "synthetic-unused" });
		await db.insert(mailFolders).values(
			["INBOX", "Drafts", "Other Drafts"].map((path) => ({
				organizationId,
				mailboxId,
				path,
				uidValidity: 8,
				uidNext: 10,
				revision: 1,
			})),
		);
		const session = await createSession(db, owner),
			other = await createSession(db, member);
		const settings = {
			kind: "draft_sync_config",
			mailboxId,
			enabled: true,
			path: "Drafts",
		};
		await assert.rejects(
			ownerOperation(db, other.sessionToken, organizationId, settings),
			/Owner access/,
		);
		await assert.rejects(
			ownerOperation(db, session.sessionToken, organizationId, settings),
			/Mailbox unavailable/,
		);
		const hidden = await ownerOperation(
			db,
			session.sessionToken,
			organizationId,
			{ kind: "overview" },
		);
		assert.ok("draftFolders" in hidden);
		assert.deepEqual(hidden.draftFolders, []);
		assert.deepEqual(hidden.draftMirrors, []);
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId: owner, role: "manager" });
		process.env.MAIL_DRAFTS_ENABLED = "false";
		await assert.rejects(
			ownerOperation(db, session.sessionToken, organizationId, settings),
			/not enabled/,
		);
		process.env.MAIL_DRAFTS_ENABLED = "true";
		for (const path of [null, "INBOX", "Missing", "Drafts\r\nInjected"])
			await assert.rejects(
				ownerOperation(db, session.sessionToken, organizationId, {
					...settings,
					path,
				}),
			);
		const lock = await pool.connect();
		try {
			await lock.query("select pg_advisory_lock(hashtextextended($1,0))", [
				`mail-poll:${mailboxId}`,
			]);
			await assert.rejects(
				ownerOperation(db, session.sessionToken, organizationId, settings),
				/operation is running/,
			);
		} finally {
			await lock.query("select pg_advisory_unlock(hashtextextended($1,0))", [
				`mail-poll:${mailboxId}`,
			]);
			lock.release();
		}
		await ownerOperation(db, session.sessionToken, organizationId, settings);
		let [connection] = await db
			.select()
			.from(mailboxConnections)
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		assert.equal(connection.draftMirrorEnabled, true);
		assert.equal(connection.draftMirrorPath, "Drafts");
		const draftId = randomUUID();
		await db.insert(heads).values({
			organizationId,
			mailboxId,
			draftId,
			path: "Drafts",
			desiredVersion: 1,
			desiredActorId: owner,
		});
		await assert.rejects(
			ownerOperation(db, session.sessionToken, organizationId, {
				...settings,
				path: "Other Drafts",
			}),
			/resolve their cleanup/,
		);
		await ownerOperation(db, session.sessionToken, organizationId, {
			...settings,
			enabled: false,
			path: null,
		});
		[connection] = await db
			.select()
			.from(mailboxConnections)
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		assert.equal(connection.draftMirrorEnabled, false);
		assert.equal(connection.draftMirrorPath, "Drafts");
		await db
			.update(heads)
			.set({ desiredState: "removed" })
			.where(eq(heads.draftId, draftId));
		await ownerOperation(db, session.sessionToken, organizationId, {
			...settings,
			path: "Other Drafts",
		});
		const visible = await ownerOperation(
			db,
			session.sessionToken,
			organizationId,
			{ kind: "overview" },
		);
		assert.ok("draftFolders" in visible && visible.draftFolders);
		assert.deepEqual(
			visible.draftFolders.map((row) => row.path),
			["Drafts", "Other Drafts"],
		);
		assert.ok(!JSON.stringify(visible).includes("synthetic-unused"));
		await db
			.update(mailboxes)
			.set({ status: "disabled" })
			.where(eq(mailboxes.id, mailboxId));
		const disabled = await ownerOperation(
			db,
			session.sessionToken,
			organizationId,
			{ kind: "overview" },
		);
		assert.ok("draftFolders" in disabled);
		assert.deepEqual(disabled.draftFolders, []);
		assert.deepEqual(disabled.draftMirrors, []);
		await assert.rejects(
			ownerOperation(db, session.sessionToken, organizationId, settings),
			/Mailbox unavailable/,
		);
	} finally {
		if (originalFlag === undefined) delete process.env.MAIL_DRAFTS_ENABLED;
		else process.env.MAIL_DRAFTS_ENABLED = originalFlag;
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(inArray(users.id, [owner, member]));
		await pool.end();
	}
});
