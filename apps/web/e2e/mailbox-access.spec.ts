import { randomUUID } from "node:crypto";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { expect, test } from "@playwright/test";
import { and, eq, inArray } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("HTTP mailbox routes enforce session, tenant, capability, and revocation boundaries", async ({
	request,
	page,
}) => {
	if (!process.env.DATABASE_URL) {
		throw new Error("DATABASE_URL must be configured for end-to-end tests.");
	}
	const url = new URL(process.env.DATABASE_URL);
	url.pathname = "/webmail_test";
	const database = createDatabase(url.toString());
	const organizationId = randomUUID();
	const otherOrganizationId = randomUUID();
	const userId = randomUUID();
	const infoId = randomUUID();
	const managerId = randomUUID();
	const prefix = `/api/organizations/${organizationId}/mailboxes`;
	try {
		await database.db.insert(organizations).values([
			{ id: organizationId, name: "Synthetic HTTP organization" },
			{ id: otherOrganizationId, name: "Synthetic HTTP isolated organization" },
		]);
		await database.db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `w11-http-${userId}@example.test`,
			displayName: "Synthetic HTTP member",
			passwordHash: "synthetic-no-password-login",
		});
		await database.db.insert(organizationMemberships).values({
			organizationId,
			userId,
			role: "member",
		});
		await database.db.insert(mailboxes).values([
			{
				id: infoId,
				organizationId,
				address: "info@example.test",
				displayName: "Synthetic Info",
			},
			{
				id: managerId,
				organizationId,
				address: "manager@example.test",
				displayName: "Synthetic Manager",
			},
		]);
		await database.db.insert(mailboxMemberships).values({
			organizationId,
			userId,
			mailboxId: infoId,
			role: "viewer",
		});
		const session = await createSession(database.db, userId);
		const headers = { Cookie: `${sessionCookieName}=${session.sessionToken}` };

		expect((await request.get(prefix)).status()).toBe(401);
		const list = await request.get(prefix, { headers });
		expect(list.status()).toBe(200);
		expect(list.headers()["cache-control"]).toBe("no-store");
		expect(await list.json()).toEqual({
			mailboxes: [
				{
					id: infoId,
					organizationId,
					address: "info@example.test",
					displayName: "Synthetic Info",
					capabilities: ["read"],
				},
			],
		});
		const own = await request.get(`${prefix}/${infoId}`, { headers });
		expect(own.status()).toBe(200);
		expect(own.headers()["cache-control"]).toBe("no-store");
		for (const id of [managerId, randomUUID(), "not-a-uuid"]) {
			const denied = await request.get(`${prefix}/${id}`, { headers });
			expect(denied.status()).toBe(404);
			expect(await denied.json()).toEqual({ error: "Mailbox not found." });
		}
		const crossed = await request.get(
			`/api/organizations/${otherOrganizationId}/mailboxes/${infoId}`,
			{ headers },
		);
		expect(crossed.status()).toBe(404);
		expect(
			await (
				await request.get(
					`/api/organizations/${otherOrganizationId}/mailboxes`,
					{ headers },
				)
			).json(),
		).toEqual({ mailboxes: [] });

		const draftPath = `/drafts/${organizationId}/${infoId}/${randomUUID()}`;
		await page.context().addCookies(
			[
				{
					name: sessionCookieName,
					value: session.sessionToken,
					httpOnly: true,
				},
				{ name: csrfCookieName, value: session.csrfToken, httpOnly: false },
			].map((cookie) => ({
				...cookie,
				url: "https://localhost:3100/",
				secure: true,
			})),
		);
		const messageId = randomUUID();
		const privateId = randomUUID();
		for (const [boxId, id, subject] of [
			[infoId, messageId, "Package status"],
			[managerId, privateId, "Confidential message"],
		]) {
			await database.db.insert(mailFolders).values({
				organizationId,
				mailboxId: boxId,
				uidValidity: 1,
				uidNext: 2,
				revision: 1,
				path: "INBOX",
			});
			await database.db.insert(mailMessages).values({
				organizationId,
				mailboxId: boxId,
				id,
				subject,
				path: "INBOX",
				uidValidity: 1,
				uid: 1,
				size: 200,
				flags: [],
				contentHash: "1".repeat(64),
				importReason: "initial_history",
				sender: "sender@example.invalid",
				receivedAt: new Date(),
				body: "Body only <img src=x> reference",
				attachmentCount: 0,
				truncated: false,
			});
		}
		const sentId = randomUUID();
		await database.db.insert(mailFolders).values({
			organizationId,
			mailboxId: infoId,
			path: "INBOX.Sent",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		await database.db.insert(mailMessages).values({
			organizationId,
			mailboxId: infoId,
			id: sentId,
			path: "INBOX.Sent",
			uidValidity: 1,
			uid: 1,
			size: 20,
			flags: ["\\seen"],
			contentHash: "2".repeat(64),
			importReason: "initial_history",
			subject: "Sent fixture",
			sender: "info@example.test",
			receivedAt: new Date(),
			body: "Sent body",
			attachmentCount: 0,
			truncated: false,
		});
		const inboxRequest = (data: object) =>
			request.post("/api/inbox", {
				headers: {
					Cookie: `${headers.Cookie}; ${csrfCookieName}=${session.csrfToken}`,
					Origin: "http://localhost:3100",
					"X-CSRF-Token": session.csrfToken,
				},
				data: { organizationId, mailboxId: infoId, ...data },
			});
		expect(
			(await (await inboxRequest({ kind: "folders" })).json()).folders.map(
				(f: { path: string }) => f.path,
			),
		).toEqual(["INBOX", "INBOX.Sent"]);
		const sentList = await (
			await inboxRequest({ kind: "list", path: "INBOX.Sent" })
		).json();
		expect(sentList.rows.map((row: { id: string }) => row.id)).toEqual([
			sentId,
		]);
		expect(
			(await inboxRequest({ kind: "list", path: "bad\nfolder" })).status(),
		).toBe(400);
		const listed = await inboxRequest({ kind: "list", query: "reference" });
		expect(listed.status()).toBe(200);
		const json = await listed.json();
		expect(json.counts).toEqual({ total: 1, unread: 1 });
		expect(json.rows[0]).not.toHaveProperty("body");
		const literal = await inboxRequest({ kind: "list", query: "%" });
		expect(literal.status()).toBe(200);
		expect((await literal.json()).counts.total).toBe(0);
		for (const denied of [
			{ kind: "list", mailboxId: managerId },
			{ kind: "folders", mailboxId: managerId },
			{ kind: "list", path: "INBOX.Sent", mailboxId: managerId },
			{ kind: "detail", id: privateId },
			{ kind: "mark", id: privateId, unread: false },
			{ kind: "detail", id: messageId, organizationId: otherOrganizationId },
		])
			expect((await inboxRequest(denied)).status()).toBe(404);
		await page.setViewportSize({ width: 320, height: 800 });
		await page.goto("/inbox");
		await expect(page.getByText("Package status")).toBeVisible();
		await page
			.getByRole("combobox", { name: "Folder", exact: true })
			.selectOption("INBOX.Sent");
		await expect(page.getByText("Sent fixture", { exact: true })).toBeVisible();
		await expect(page.getByText("Package status", { exact: true })).toHaveCount(
			0,
		);
		await page.getByText("Sent fixture", { exact: true }).click();
		await expect(page.getByText("Sent body", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await page
			.getByRole("combobox", { name: "Folder", exact: true })
			.selectOption("INBOX");
		await expect(page.getByText("Package status")).toBeVisible();

		await expect(page.getByText("Confidential message")).toHaveCount(0);
		await expect(page.getByText(/Body only/)).toHaveCount(0);
		await page.getByRole("searchbox").fill("word ".repeat(21));
		await expect(page.getByText("Use up to 20 search terms.")).toBeVisible();
		await page.getByRole("searchbox").fill("unrelated");
		await expect(page.getByText("No matching messages.")).toBeVisible();
		await page.getByRole("searchbox").fill("REFERENCE");
		await page.getByText("Package status").click();
		await expect(
			page.getByText("Body only <img src=x> reference"),
		).toBeVisible();
		await expect(page.locator(".mail-message-body img")).toHaveCount(0);
		await page.getByRole("button", { name: "Mark read" }).click();
		await expect(
			page.getByRole("button", { name: "Mark unread" }),
		).toBeVisible();
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await expect(page.getByText(/0 unread/)).toBeVisible();
		await page.reload();
		await expect(page.getByText(/0 unread/)).toBeVisible();
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(320);
		await page.setViewportSize({ width: 1280, height: 900 });
		await page.goto(draftPath);
		await expect(page.getByText(/Unable to open this draft/)).toBeVisible();
		await database.db
			.update(mailboxMemberships)
			.set({ role: "responder" })
			.where(eq(mailboxMemberships.userId, userId));
		await page.reload();
		await page.getByLabel("Subject").fill("Shared draft");
		await expect(page.getByText("Saved · v1")).toBeVisible();
		const other = await page.context().newPage();
		await other.goto(draftPath);
		await expect(other.getByLabel("Subject")).toHaveValue("Shared draft");
		await page
			.getByRole("textbox", { name: "Message", exact: true })
			.fill("First update");
		await expect(page.getByText("Saved · v2")).toBeVisible();
		await other
			.getByRole("textbox", { name: "Message", exact: true })
			.fill("Stale edit");
		await expect(other.getByText(/Conflict —/)).toBeVisible();
		await expect(
			other.getByRole("textbox", { name: "Message", exact: true }),
		).toHaveValue("Stale edit");
		await other.close();
		await page.reload();
		await expect(
			page.getByRole("textbox", { name: "Message", exact: true }),
		).toHaveValue("First update");
		await page.context().setOffline(true);
		await page.getByLabel("Subject").fill("Offline edit");
		await expect(page.getByText(/Offline or unavailable/)).toBeVisible();
		await page.context().setOffline(false);
		await page.getByRole("button", { name: "Save draft" }).click();
		await expect(page.getByText("Saved · v3")).toBeVisible();
		await page.reload();
		await expect(page.getByLabel("Subject")).toHaveValue("Offline edit");
		await database.db
			.delete(mailboxMemberships)
			.where(
				and(
					eq(mailboxMemberships.organizationId, organizationId),
					eq(mailboxMemberships.mailboxId, infoId),
					eq(mailboxMemberships.userId, userId),
				),
			);
		expect(
			(await request.get(`${prefix}/${infoId}`, { headers })).status(),
		).toBe(404);
		expect(
			(await inboxRequest({ kind: "detail", id: messageId })).status(),
		).toBe(404);
		expect(await (await request.get(prefix, { headers })).json()).toEqual({
			mailboxes: [],
		});
	} finally {
		await database.db
			.delete(organizations)
			.where(inArray(organizations.id, [organizationId, otherOrganizationId]));
		await database.db.delete(users).where(eq(users.id, userId));
		await database.pool.end();
	}
});
