import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createDatabase } from "@ai-webmail/db/client";
import {
	invitations,
	mailboxConnections,
	mailboxes,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { openCredential } from "@ai-webmail/domain/credentials";
import { eq } from "drizzle-orm";
import { acceptInvitation } from "./auth/invitations";
import { verifyPassword } from "./auth/password";
import { createSession } from "./auth/sessions";
import { outgoing, queueSend, validAttachments } from "./mailboxes/send";
import { ownerCatalog, ownerOperation } from "./owner";

test("owner isolation, invitations, grants, encrypted setup, resets and idempotent attachment sends", async () => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		other = randomUUID(),
		owner = randomUUID(),
		member = randomUUID(),
		box = randomUUID();
	process.env.MAIL_CREDENTIAL_KEY = randomBytes(32).toString("hex");
	try {
		await db.insert(organizations).values([
			{ id: organizationId, name: "Owner fixture" },
			{ id: other, name: "Other fixture" },
		]);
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
			id: box,
			organizationId,
			address: "test@example.test",
			displayName: "Test",
		});
		const session = await createSession(db, owner),
			memberSession = await createSession(db, member);
		assert.equal(
			(await ownerCatalog(db, memberSession.sessionToken)).length,
			0,
		);
		await assert.rejects(
			ownerOperation(db, memberSession.sessionToken, organizationId, {
				kind: "overview",
			}),
			/Owner access/,
		);
		await assert.rejects(
			ownerOperation(db, session.sessionToken, other, { kind: "overview" }),
			/Owner access/,
		);
		await ownerOperation(db, session.sessionToken, organizationId, {
			kind: "access",
			mailboxId: box,
			userId: member,
			role: "responder",
		});
		const actor = { organizationId, userId: member },
			id = randomUUID();
		const attachment = {
			name: "hello.txt",
			type: "text/plain",
			size: 5,
			data: "aGVsbG8=",
		};
		const payload = {
			id,
			recipient: "test@example.test",
			subject: "Test",
			body: "Fixture",
			attachments: [attachment],
		};
		const results = await Promise.all([
			queueSend(db, actor, box, payload),
			queueSend(db, actor, box, payload),
		]);
		assert.ok(results.every((r) => r?.state === "queued"));
		assert.equal(
			(await db.select().from(outbox).where(eq(outbox.id, id))).length,
			1,
		);
		assert.equal(
			await queueSend(db, actor, box, { ...payload, subject: "Changed" }),
			null,
		);
		assert.equal(validAttachments([{ ...attachment, size: 6 }]), false);
		assert.equal(validAttachments([{ ...attachment, name: "../file" }]), false);
		assert.equal(
			validAttachments([{ ...attachment, data: "!!!!!!!=" }]),
			false,
		);
		assert.equal(
			await queueSend(db, { organizationId: other, userId: member }, box, {
				...payload,
				id: randomUUID(),
			}),
			null,
		);
		assert.equal((await outgoing(db, actor, box, id))?.cancelled, true);
		await ownerOperation(db, session.sessionToken, organizationId, {
			kind: "access",
			mailboxId: box,
			userId: member,
			role: "none",
		});
		assert.equal(
			await queueSend(db, actor, box, { ...payload, id: randomUUID() }),
			null,
		);
		await ownerOperation(db, session.sessionToken, organizationId, {
			kind: "configure",
			address: "test@example.test",
			password: "provider-fixture",
		});
		const [connection] = await db
			.select()
			.from(mailboxConnections)
			.where(eq(mailboxConnections.mailboxId, box));
		assert.ok(
			connection && !connection.credential.includes("provider-fixture"),
		);
		assert.equal(
			openCredential(connection.credential, box),
			"provider-fixture",
		);
		assert.throws(() => openCredential(connection.credential, randomUUID()));
		const overview = await ownerOperation(
			db,
			session.sessionToken,
			organizationId,
			{ kind: "overview" },
		);
		assert.ok(!JSON.stringify(overview).includes(connection.credential));
		await ownerOperation(db, session.sessionToken, organizationId, {
			kind: "password",
			userId: member,
			password: "Example9!",
		});
		const [updated] = await db.select().from(users).where(eq(users.id, member));
		assert.equal(await verifyPassword("Example9!", updated.passwordHash), true);
		await assert.rejects(
			ownerCatalog(db, memberSession.sessionToken),
			/Sign in/,
		);
		await assert.rejects(
			ownerOperation(db, session.sessionToken, organizationId, {
				kind: "password",
				userId: owner,
				password: "Example9!",
			}),
			/personal recovery/,
		);
		const invite = await ownerOperation(
			db,
			session.sessionToken,
			organizationId,
			{ kind: "invite", email: `invite-${organizationId}@example.test` },
		);
		assert.ok("invitationPath" in invite && invite.invitationPath);
		const token = invite.invitationPath.split("/").pop() ?? "";
		assert.equal(
			await acceptInvitation(
				db,
				token,
				`invite-${organizationId}@example.test`,
				"Invited",
				"Example9!",
			),
			true,
		);
		assert.equal(
			await acceptInvitation(
				db,
				token,
				`invite-${organizationId}@example.test`,
				"Invited",
				"Example9!",
			),
			false,
		);
		const [invited] = await db
			.select()
			.from(users)
			.where(eq(users.email, `invite-${organizationId}@example.test`));
		assert.equal(
			(
				await db
					.select()
					.from(organizationMemberships)
					.where(eq(organizationMemberships.userId, invited.id))
			)[0]?.organizationId,
			organizationId,
		);
		await db.delete(users).where(eq(users.id, invited.id));
	} finally {
		await db
			.delete(invitations)
			.where(eq(invitations.organizationId, organizationId));
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(organizations).where(eq(organizations.id, other));
		await db.delete(users).where(eq(users.id, owner));
		await db.delete(users).where(eq(users.id, member));
		await pool.end();
		delete process.env.MAIL_CREDENTIAL_KEY;
	}
});
