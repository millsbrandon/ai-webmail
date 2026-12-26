import { randomUUID } from "node:crypto";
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
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("owner dashboard, attachment download, compose and undo work on mobile", async ({
	page,
	request,
}) => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		mailboxId = randomUUID(),
		messageId = randomUUID();
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Owner browser fixture" });
		await db.insert(users).values({
			id: userId,
			email: `${userId}@example.test`,
			displayName: "Owner fixture",
			passwordHash: "unused",
			userHandle: randomUUID(),
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "owner" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "mail@example.test",
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId, role: "manager" });
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		await db.insert(mailMessages).values({
			id: messageId,
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uid: 1,
			size: 100,
			flags: [],
			contentHash: "1".repeat(64),
			importReason: "initial_history",
			sender: "sender@example.test",
			subject: "Download fixture",
			body: "File attached",
			receivedAt: new Date(),
			truncated: false,
			attachmentCount: 1,
			attachments: [
				{
					name: "fixture.txt",
					size: 5,
					type: "text/plain",
					data: "aGVsbG8=",
				},
			],
		});
		const session = await createSession(db, userId);
		expect((await request.get("/api/owner")).status()).toBe(401);
		expect(
			(
				await request.post("/api/owner", {
					headers: { Cookie: `${sessionCookieName}=${session.sessionToken}` },
					data: { organizationId, kind: "overview" },
				})
			).status(),
		).toBe(403);
		await page.context().addCookies(
			[
				{
					name: sessionCookieName,
					value: session.sessionToken,
					httpOnly: true,
				},
				{ name: csrfCookieName, value: session.csrfToken, httpOnly: false },
			].map((c) => ({ ...c, url: "https://localhost:3100/", secure: true })),
		);
		await page.goto("/settings/owner");
		await expect(
			page.getByRole("heading", { name: "Team and mailbox access" }),
		).toBeVisible();
		await expect(page.getByText("Connection not configured.")).toBeVisible();
		await expect(
			page.getByLabel(`${userId}@example.test access to mail@example.test`),
		).toHaveValue("manager");
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/inbox");
		await page.getByRole("button", { name: /Download fixture/ }).click();
		const download = page.waitForEvent("download");
		await page.getByRole("button", { name: "fixture.txt (5 bytes)" }).click();
		expect((await download).suggestedFilename()).toBe("fixture.txt");
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await page.getByRole("button", { name: "Compose", exact: true }).click();
		await page.getByLabel("To", { exact: true }).fill("recipient@example.test");
		await page
			.getByLabel("Subject", { exact: true })
			.fill("Browser send fixture");
		await page.getByLabel("Message", { exact: true }).fill("Synthetic body");
		await page.getByLabel(/Attachments \(up to/).setInputFiles({
			name: "upload.txt",
			mimeType: "text/plain",
			buffer: Buffer.from("hello"),
		});
		await expect(page.getByText("upload.txt (5 bytes)")).toBeVisible();
		await page.getByRole("button", { name: "Send", exact: true }).click();
		await expect(page.getByText("Queued for delivery")).toBeVisible();
		await page.getByRole("button", { name: "Close composer" }).click();
		await page.getByRole("button", { name: "Outgoing", exact: true }).click();
		await expect(
			page.getByRole("heading", { name: "Browser send fixture" }),
		).toBeVisible();
		await page.getByRole("button", { name: "Undo send" }).click();
		await expect(page.getByText("cancelled", { exact: true })).toBeVisible();
		const [sent] = await db
			.select()
			.from(outbox)
			.where(eq(outbox.mailboxId, mailboxId));
		expect(sent.attachments[0]?.data).toBe("aGVsbG8=");
		expect(sent.state).toBe("cancelled");
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
