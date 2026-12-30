import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversations,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	readMarks,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("stable conversation links follow aliases, survive copy removal and require explicit authorized message selection", async ({
	page,
}) => {
	test.setTimeout(90000);
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		mailboxId = randomUUID(),
		canonical = randomUUID(),
		alias = randomUUID(),
		foreign = randomUUID();
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Canonical route fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Taylor",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "member" });
		await db.insert(mailboxes).values([
			{
				id: mailboxId,
				organizationId,
				address: "route@example.test",
				displayName: "Route",
			},
			{
				id: foreign,
				organizationId,
				address: "foreign@example.test",
				displayName: "Foreign",
			},
		]);
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, userId, mailboxId, role: "responder" });
		await db.insert(mailFolders).values(
			["INBOX", "Sent"].map((path) => ({
				organizationId,
				mailboxId,
				path,
				uidValidity: 1,
				uidNext: 100,
				revision: 1,
			})),
		);
		await db
			.insert(conversations)
			.values({ id: canonical, organizationId, mailboxId });
		await db.insert(conversations).values({
			id: alias,
			organizationId,
			mailboxId,
			mergedIntoId: canonical,
		});
		const records = Array.from({ length: 52 }, (_, index) => ({
			id: randomUUID(),
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uid: index + 1,
			size: 400,
			flags: [],
			contentHash: createHash("sha256")
				.update(`canonical-${index}`)
				.digest("hex"),
			importReason: "initial_history" as const,
			sender: `${"long".repeat(30)}@example.test`,
			subject: `Message ${index}: ${"Long subject ".repeat(12)}`,
			receivedAt: new Date(Date.UTC(2026, 11, 28, 12, 0, -index)),
			body: `Private synthetic body ${index}`,
			truncated: false,
			attachmentCount: 0,
			attachments: [],
		}));
		await db.insert(mailMessages).values(records);
		const logical = records.map((row) => ({
			id: randomUUID(),
			organizationId,
			mailboxId,
			conversationId: canonical,
			contentHash: row.contentHash,
			size: row.size,
		}));
		await db.insert(conversationMessages).values(logical);
		await db.insert(conversationCopies).values(
			records.map((row, index) => ({
				organizationId,
				mailboxId,
				messageId: row.id,
				logicalMessageId: logical[index].id,
			})),
		);
		const duplicate = randomUUID();
		await db
			.insert(mailMessages)
			.values({ ...records[0], id: duplicate, path: "Sent", uid: 80 });
		await db.insert(conversationCopies).values({
			organizationId,
			mailboxId,
			messageId: duplicate,
			logicalMessageId: logical[0].id,
		});
		const session = await createSession(db, userId);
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
		const stable = `/inbox?mailbox=${mailboxId}&conversation=${canonical}`;
		await page.goto(`/inbox?mailbox=${mailboxId}&conversation=${alias}`);
		await expect(page).toHaveURL(`http://localhost:3100${stable}`);
		await expect(page.locator(".conversation-entry-message")).toHaveCount(50);
		await expect(
			page.getByText("52 messages · Newest first", { exact: true }),
		).toBeVisible();
		await expect(page.locator(".mail-message-body")).toHaveCount(0);
		expect(
			await db.select().from(readMarks).where(eq(readMarks.userId, userId)),
		).toHaveLength(0);
		await page
			.getByRole("button", { name: "More messages", exact: true })
			.click();
		await expect(page.locator(".conversation-entry-message")).toHaveCount(2);
		await page
			.getByRole("button", { name: "Previous messages", exact: true })
			.click();
		await expect(page.locator(".conversation-entry-message")).toHaveCount(50);
		// A changed folder epoch invalidates an old page token. Recover through
		// the real HTTP handler without sending an invalid empty revision.
		await db
			.update(mailFolders)
			.set({ revision: 2 })
			.where(eq(mailFolders.mailboxId, mailboxId));
		const stale = page.waitForResponse(
			(response) =>
				response.url().endsWith("/api/inbox") && response.status() === 409,
		);
		await page
			.getByRole("button", { name: "More messages", exact: true })
			.click();
		await stale;
		await expect(page.locator(".conversation-entry")).toHaveAttribute(
			"aria-busy",
			"false",
		);
		await expect(page.locator(".conversation-entry-message")).toHaveCount(50);
		await expect(
			page.getByRole("button", { name: "Previous messages", exact: true }),
		).toBeDisabled();
		const evidence = resolve("../../docs/evidence/W18-conversation-routes");
		await mkdir(evidence, { recursive: true });
		for (const width of [280, 320, 360, 375, 390, 414, 430, 768, 1440])
			for (const colorScheme of ["light", "dark"] as const) {
				await page.setViewportSize({ width, height: 820 });
				await page.emulateMedia({ colorScheme });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
				).toBe(true);
				expect(
					await page
						.locator(".conversation-entry button")
						.evaluateAll((buttons) =>
							buttons.every(
								(button) => button.getBoundingClientRect().height >= 44,
							),
						),
				).toBe(true);
				if (width === 320) {
					expect(
						(
							await new AxeBuilder({ page })
								.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
								.analyze()
						).violations,
					).toEqual([]);
					await page.screenshot({
						path: resolve(evidence, `conversation-link-320-${colorScheme}.png`),
					});
				}
			}
		await db.delete(mailMessages).where(eq(mailMessages.id, records[0].id));
		await page.reload();
		await expect(page.locator(".conversation-entry-message")).toHaveCount(50);
		await page.locator(".conversation-entry-message").first().click();
		await expect(page).toHaveURL(new RegExp(`message=${duplicate}`));
		await expect(page.locator(".mail-message-body")).toContainText(
			"Private synthetic body 0",
		);
		await page
			.getByRole("link", { name: "Open stable conversation link", exact: true })
			.click();
		await expect(page).toHaveURL(`http://localhost:3100${stable}`);
		await expect(page.locator(".conversation-entry-message")).toHaveCount(50);
		await page
			.getByRole("combobox", { name: "Mailbox", exact: true })
			.selectOption("all");
		await expect(page.locator(".unified-counts")).toHaveText(
			"1 result · 1 unread · 1 mailbox",
		);
		await expect(page.locator(".unified-conversation")).toHaveCount(1);
		await expect(page.locator(".unified-conversation")).toContainText(
			"51 matching messages · 51 folder copies",
		);
		await page.getByLabel("All folders", { exact: true }).check();
		await expect(page.locator(".unified-conversation")).toContainText(
			"52 matching messages · 52 folder copies",
		);
		await page.locator(".unified-conversation").click();
		await expect(page).toHaveURL(`http://localhost:3100${stable}`);
		await page.goto(`/inbox?mailbox=${foreign}&conversation=${canonical}`);
		await expect(
			page.getByRole("heading", { name: "Mailbox unavailable", exact: true }),
		).toBeVisible();
		await expect(page.locator(".conversation-entry-message")).toHaveCount(0);
		await page.goto(`/inbox?mailbox=${mailboxId}&conversation=${randomUUID()}`);
		await expect(
			page.getByText(
				"This conversation is unavailable to your account or has been removed.",
				{ exact: true },
			),
		).toBeVisible();
		await page.goto(stable);
		await expect(page.locator(".conversation-entry-message")).toHaveCount(50);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("heading", { name: "Inbox unavailable", exact: true }),
		).toBeVisible();
		await expect(page.locator(".conversation-entry-message")).toHaveCount(0);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
