import { randomUUID } from "node:crypto";
import { createDatabase } from "@ai-webmail/db/client";
import {
	authSessions,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { hashPassword } from "../lib/auth/password";

test("expired inbox links resume after real sign-in and recheck grants without external redirects", async ({
	page,
}) => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		mailboxId = randomUUID(),
		messageId = randomUUID();
	const email = `${userId}@example.test`,
		password = "Test8!ok";
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Return fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email,
			displayName: "Return fixture",
			passwordHash: await hashPassword(password),
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "member" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "return@example.test",
			displayName: "Return",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, userId, mailboxId, role: "viewer" });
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
			importReason: "initial_history",
			sender: "sender@example.test",
			subject: "Return fixture message",
			receivedAt: new Date(),
			body: "Private synthetic return body",
			truncated: false,
			attachmentCount: 0,
			attachments: [],
		});
		const target = `/inbox?mailbox=${mailboxId}&unread=1&message=${messageId}`;
		const login = async () => {
			await page.getByLabel("Email", { exact: true }).fill(email);
			await page.getByLabel("Password", { exact: true }).fill(password);
			await page.getByRole("button", { name: "Sign in", exact: true }).click();
			await expect(
				page.getByRole("link", { name: "Open inbox", exact: true }),
			).toBeVisible();
		};
		await page.goto(target);
		await expect(
			page.getByRole("heading", { name: "Inbox unavailable", exact: true }),
		).toBeVisible();
		await page
			.getByRole("link", { name: "Sign in again", exact: true })
			.click();
		expect(new URL(page.url()).searchParams.get("returnTo")).toBe(target);
		await login();
		await expect(
			page.getByRole("link", { name: "Open inbox", exact: true }),
		).toHaveAttribute("href", target);
		await page.getByRole("link", { name: "Open inbox", exact: true }).click();
		await expect(page).toHaveURL(`http://localhost:3100${target}`);
		await expect(page.locator(".mail-message-body")).toContainText(
			"Private synthetic return body",
		);
		await db
			.update(authSessions)
			.set({ revokedAt: new Date() })
			.where(eq(authSessions.userId, userId));
		await page.reload();
		await expect(page.locator(".mail-message-body")).toHaveCount(0);
		await page
			.getByRole("link", { name: "Sign in again", exact: true })
			.click();
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		await login();
		await page.getByRole("link", { name: "Open inbox", exact: true }).click();
		await expect(
			page.getByRole("heading", { name: "No mailboxes assigned", exact: true }),
		).toBeVisible();
		await expect(page.locator(".mail-message-body")).toHaveCount(0);
		await page.goto("/login?returnTo=https%3A%2F%2Fexample.test%2Fsteal");
		await login();
		await expect(
			page.getByRole("link", { name: "Open inbox", exact: true }),
		).toHaveAttribute("href", "/inbox");
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
