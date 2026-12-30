import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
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
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("authorized inbox URLs survive reload/history and preserve open edits", async ({
	page,
}) => {
	test.setTimeout(90000);
	page.setDefaultTimeout(10000);
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		a = `00000000-0000-4000-8000-${randomUUID().slice(-12)}`,
		b = `10000000-0000-4000-8000-${randomUUID().slice(-12)}`,
		foreign = randomUUID(),
		archiveId = randomUUID();
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Route fixture" });
		await db.insert(users).values({
			id: userId,
			email: `${userId}@example.test`,
			userHandle: randomUUID(),
			displayName: "Route reader",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "owner" });
		await db.insert(mailboxes).values(
			[a, b, foreign].map((id, index) => ({
				id,
				organizationId,
				address: `route${index}@example.test`,
				displayName: `Route ${index}`,
			})),
		);
		await db.insert(mailboxMemberships).values([
			{ organizationId, userId, mailboxId: a, role: "manager" },
			{ organizationId, userId, mailboxId: b, role: "viewer" },
		]);
		await db.insert(mailFolders).values(
			[
				{ mailboxId: a, path: "INBOX" },
				{ mailboxId: a, path: "Archive/Events" },
				{ mailboxId: b, path: "INBOX" },
			].map((row) => ({
				...row,
				organizationId,
				uidValidity: 1,
				uidNext: 100,
				revision: 1,
			})),
		);
		const message = (
			index: number,
			mailboxId = a,
			path = "INBOX",
			id = randomUUID(),
		): typeof mailMessages.$inferInsert => ({
			id,
			organizationId,
			mailboxId,
			path,
			uidValidity: 1,
			uid: index + 1,
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: `Route message ${index}`,
			sender: "sender@example.test",
			receivedAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
			body: `Route body ${index}`,
			truncated: false,
			attachmentCount: 0,
			attachments: [],
		});
		await db
			.insert(mailMessages)
			.values([
				...Array.from({ length: 52 }, (_, index) => message(index)),
				message(60, a, "Archive/Events", archiveId),
				message(70, b),
			]);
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
		await page.setViewportSize({ width: 1280, height: 900 });
		const archiveUrl = `/inbox?mailbox=${a}&folder=Archive%2FEvents&message=${archiveId}`;
		await page.goto(archiveUrl);
		await expect(
			page.getByRole("heading", { name: "Route message 60", exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("combobox", { name: "Folder", exact: true }),
		).toHaveValue("Archive/Events");
		await page.reload();
		await expect(
			page.getByText("Route body 60", { exact: true }),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Back to inbox", exact: true })
			.click();
		await expect(page).not.toHaveURL(/message=/);
		await page.goBack();
		await expect(
			page.getByText("Route body 60", { exact: true }),
		).toBeVisible();
		await page.goForward();
		await expect(
			page.getByRole("heading", { name: "Select a message", exact: true }),
		).toBeVisible();
		await page
			.getByRole("combobox", { name: "Folder", exact: true })
			.selectOption("INBOX");
		await expect(page.locator(".mail-thread-link")).toHaveCount(50);
		await page.getByRole("button", { name: "Next", exact: true }).click();
		await expect(page).toHaveURL(/offset=50/);
		await expect(page.locator(".mail-thread-link")).toHaveCount(2);
		await page.reload();
		await expect(page.locator(".mail-thread-link")).toHaveCount(2);
		await page.getByRole("button", { name: "Previous", exact: true }).click();
		await expect(page.locator(".mail-thread-link")).toHaveCount(50);
		await page
			.getByRole("searchbox", { name: "Search inbox" })
			.fill("Route message 51");
		await expect(page).toHaveURL(/q=Route\+message\+51/);
		await expect(page.locator(".mail-thread-link")).toHaveCount(1);
		await page.getByRole("button", { name: "Unread", exact: true }).click();
		await expect(page).toHaveURL(/unread=1/);
		await page.reload();
		await expect(
			page.getByRole("searchbox", { name: "Search inbox" }),
		).toHaveValue("Route message 51");
		await expect(
			page.getByRole("button", { name: "Unread", exact: true }),
		).toHaveAttribute("aria-pressed", "true");
		await page.locator(".mail-thread-link").click();
		await expect(
			page.getByText("Route body 51", { exact: true }),
		).toBeVisible();
		const reviewedUrl = page.url();
		await page.getByRole("button", { name: "Compose", exact: true }).click();
		await page
			.getByLabel("Message", { exact: true })
			.fill("Keep this unsent route fixture.");
		await page.evaluate(() => window.history.back());
		await expect(
			page.getByText(/Finish or close your current edit/),
		).toBeVisible();
		await expect(page).toHaveURL(reviewedUrl);
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Keep this unsent route fixture.",
		);
		await page
			.getByRole("button", { name: "Close composer", exact: true })
			.click();
		await expect(
			page.getByRole("combobox", { name: "Mailbox", exact: true }),
		).toBeEnabled();
		await page.goBack();
		await expect(page).not.toHaveURL(/message=/);
		await page
			.getByRole("combobox", { name: "Mailbox", exact: true })
			.selectOption(b);
		await expect(
			page.getByRole("searchbox", { name: "Search inbox" }),
		).toHaveValue("");
		await expect(page.locator(".mail-thread-link")).toHaveCount(1);
		await expect(page).toHaveURL(new RegExp(`mailbox=${b}`));
		await page.goto(`/inbox?mailbox=${foreign}`);
		await expect(
			page.getByRole("heading", { name: "Mailbox unavailable", exact: true }),
		).toBeVisible();
		await expect(page.locator(".mail-thread-link")).toHaveCount(0);
		await page.goto("/inbox?mailbox=malformed");
		await expect(
			page.getByRole("heading", { name: "Invalid inbox link", exact: true }),
		).toBeVisible();
		await page.goto("/settings/owner");
		await expect(
			page.getByRole("heading", {
				name: "Team and mailbox access",
				exact: true,
			}),
		).toBeVisible();
		await page.getByRole("link", { name: "← Inbox", exact: true }).click();
		await expect(
			page.getByRole("combobox", { name: "Mailbox", exact: true }),
		).toHaveValue(a);
		const fromOwnerUrl = page.url();
		await page.getByRole("button", { name: "Compose", exact: true }).click();
		await page
			.getByLabel("Message", { exact: true })
			.fill("Preserve across owner-route history.");
		await expect(
			page.getByRole("combobox", { name: "Mailbox", exact: true }),
		).toBeDisabled();
		await page.evaluate(() => window.history.back());
		await expect(
			page.getByText(/Finish or close your current edit/),
		).toBeVisible();
		await expect(page).toHaveURL(fromOwnerUrl);
		await page.evaluate(() => {
			window.history.back();
			window.history.back();
		});
		await expect(page).toHaveURL(fromOwnerUrl);
		for (const directions of [
			[-1, -1, -1],
			[-1, 1],
		]) {
			await page.evaluate(async (steps) => {
				for (const step of steps) {
					window.history.go(step);
					await new Promise((resolve) => setTimeout(resolve, 10));
				}
			}, directions);
			await expect(page).toHaveURL(fromOwnerUrl);
			await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
				"Preserve across owner-route history.",
			);
		}
		await expect(
			page.getByRole("link", { name: "Owner settings", exact: true }),
		).toHaveAttribute("aria-disabled", "true");
		await page
			.getByRole("link", { name: "Owner settings", exact: true })
			.dispatchEvent("click");
		await expect(page).toHaveURL(fromOwnerUrl);
		const evidence = resolve("../../docs/evidence/W18-inbox-routes");
		await mkdir(evidence, { recursive: true });
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			await page.setViewportSize({ width: 320, height: 820 });
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
			await page.screenshot({
				path: resolve(evidence, `history-320-${colorScheme}.png`),
			});
		}
		await page.setViewportSize({ width: 1280, height: 900 });
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Preserve across owner-route history.",
		);
		// Simulate a browser refusing compensating traversal. Preserve the target
		// and block new navigation even if the editor closes during recovery.
		await page.evaluate(() => {
			const go = window.history.go;
			window.history.go = () => {};
			window.addEventListener(
				"test-restore-history",
				() => {
					window.history.go = go;
					go.call(window.history, 1);
				},
				{ once: true },
			);
			window.history.back();
		});
		await expect(
			page.getByText(/browser history could not return automatically/),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Close composer", exact: true })
			.click();
		await page
			.getByRole("link", { name: "Owner settings", exact: true })
			.dispatchEvent("click");
		await expect(
			page.getByRole("heading", {
				name: "Team and mailbox access",
				exact: true,
			}),
		).toHaveCount(0);
		await page.evaluate(() =>
			window.dispatchEvent(new Event("test-restore-history")),
		);
		await expect(page).toHaveURL(fromOwnerUrl);
		await expect(
			page.getByRole("combobox", { name: "Mailbox", exact: true }),
		).toBeEnabled();
		await page.goBack();
		await expect(page).toHaveURL(/\/settings\/owner$/);
		await expect(
			page.getByRole("heading", {
				name: "Team and mailbox access",
				exact: true,
			}),
		).toBeVisible();
		await page.goForward();
		await expect(
			page.getByRole("combobox", { name: "Mailbox", exact: true }),
		).toHaveValue(a);
		await page
			.getByRole("combobox", { name: "Mailbox", exact: true })
			.selectOption("all");
		await expect(
			page.getByRole("heading", { name: "All mailboxes", exact: true }),
		).toBeVisible();
		await expect(page.locator(".unified-counts")).toHaveText(
			"53 results · 53 unread · 2 mailboxes",
		);
		await expect(page.locator(".unified-conversation")).toHaveCount(50);
		await page
			.getByRole("button", { name: "More results", exact: true })
			.click();
		await expect(page.locator(".unified-conversation")).toHaveCount(3);
		await page.reload();
		await expect(page.locator(".unified-conversation")).toHaveCount(3);
		await page.getByLabel("All folders", { exact: true }).check();
		await expect(page.locator(".unified-counts")).toHaveText(
			"54 results · 54 unread · 2 mailboxes",
		);
		await page
			.getByLabel("Search conversations", { exact: true })
			.fill("Route message 60");
		await expect(page.locator(".unified-conversation")).toHaveCount(1);
		const unifiedUrl = page.url();
		await page.locator(".unified-conversation").click();
		await expect(page.locator(".mail-message-body")).toContainText(
			"Route body 60",
		);
		await page.goBack();
		await expect(page).toHaveURL(unifiedUrl);
		await expect(page.locator(".unified-conversation")).toHaveCount(1);
		await page.getByLabel("Search conversations", { exact: true }).fill("");
		await expect(page.locator(".unified-counts")).toHaveText(
			"54 results · 54 unread · 2 mailboxes",
		);
		await page.getByLabel("Starred", { exact: true }).check();
		await expect(
			page.getByText("No matching conversations.", { exact: true }),
		).toBeVisible();
		await page.getByLabel("Starred", { exact: true }).uncheck();
		await expect(page.locator(".unified-conversation")).toHaveCount(50);
		const unifiedEvidence = resolve("../../docs/evidence/W18-unified-inbox");
		await mkdir(unifiedEvidence, { recursive: true });
		for (const width of [280, 320, 360, 375, 390, 414, 430, 768, 1440])
			for (const colorScheme of ["light", "dark"] as const) {
				await page.setViewportSize({ width, height: 820 });
				await page.emulateMedia({ colorScheme });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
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
						path: resolve(unifiedEvidence, `unified-320-${colorScheme}.png`),
					});
				}
			}
		for (const viewport of [
			{ width: 568, height: 320 },
			{ width: 844, height: 390 },
			{ width: 320, height: 430 },
		]) {
			await page.setViewportSize(viewport);
			await page.evaluate(() =>
				document.documentElement.style.setProperty("--mail-safe-left", "20px"),
			);
			await page.evaluate(() =>
				document.documentElement.style.setProperty("--mail-safe-right", "20px"),
			);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
			expect(
				await page
					.locator(".unified-inbox button,.unified-inbox input")
					.evaluateAll((controls) =>
						controls.every((control) => {
							const rect = control.getBoundingClientRect();
							return rect.left >= 0 && rect.right <= innerWidth;
						}),
					),
			).toBe(true);
		}
		await page.evaluate(() => {
			document.documentElement.style.removeProperty("--mail-safe-left");
			document.documentElement.style.removeProperty("--mail-safe-right");
			document.documentElement.style.fontSize = "200%";
		});
		await page.setViewportSize({ width: 320, height: 820 });
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
		await page.evaluate(() => (document.documentElement.style.fontSize = ""));
		await page.goto(`/inbox?mailbox=${b}`);
		await expect(page.locator(".mail-thread-link")).toHaveCount(1);
		await db
			.delete(mailboxMemberships)
			.where(
				and(
					eq(mailboxMemberships.userId, userId),
					eq(mailboxMemberships.mailboxId, b),
				),
			);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("heading", { name: "Inbox unavailable", exact: true }),
		).toBeVisible();
		await expect(page.locator(".mail-thread-link")).toHaveCount(0);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
