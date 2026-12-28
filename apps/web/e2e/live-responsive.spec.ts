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
import { expect, type Page, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

async function contained(page: Page) {
	await page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
			),
	);
	const result = await page.evaluate(() => ({
		width: innerWidth,
		page: document.documentElement.scrollWidth,
		controls: [...document.querySelectorAll("button,input,select,textarea,a")]
			.filter((element) => {
				const r = element.getBoundingClientRect();
				const style = getComputedStyle(element);
				return (
					r.width > 0 &&
					r.height > 0 &&
					style.visibility !== "hidden" &&
					!element.classList.contains("mail-skip")
				);
			})
			.filter((element) => {
				const r = element.getBoundingClientRect();
				return r.left < -1 || r.right > innerWidth + 1;
			})
			.map(
				(element) =>
					element.getAttribute("aria-label") ||
					element.textContent?.slice(0, 80),
			),
	}));
	expect(result.page, JSON.stringify(result)).toBeLessThanOrEqual(result.width);
	expect(result.controls).toEqual([]);
}

test("live mail reflows across narrow widths, both themes, long content, composer and keyboard-sized viewports", async ({
	page,
}) => {
	test.setTimeout(120000);
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		mailboxId = randomUUID();
	const screenshotDir = resolve("../../docs/evidence/W33/screenshots");
	await mkdir(screenshotDir, { recursive: true });
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Responsive fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Taylor Morgan",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "member" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "team@example.test",
			displayName: "Team",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, userId, mailboxId, role: "responder" });
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 7,
			revision: 1,
		});
		const subjects = [
			"Weekend plans and your reservation",
			"Your membership is ready",
			"A quick question about the event",
			"Photos from Saturday",
			"Updated opening hours",
			`Long subject ${"unbroken".repeat(40)}`,
		];
		await db.insert(mailMessages).values(
			subjects.map((subject, i) => ({
				id: randomUUID(),
				organizationId,
				mailboxId,
				path: "INBOX",
				uidValidity: 1,
				uid: i + 1,
				size: 400,
				flags: i % 2 ? ["\\seen"] : [],
				contentHash: "a".repeat(64),
				importReason: "initial_history",
				sender: [
					"alex@example.test",
					"membership@example.test",
					"riley@example.test",
					"photos@example.test",
					"team@example.test",
					`${"long".repeat(50)}@example.test`,
				][i],
				subject,
				receivedAt: new Date(Date.UTC(2026, 11, 28, 12 - i)),
				body:
					"Hello Taylor,\n\nYour plans are confirmed. We look forward to seeing you.\n\n" +
					"https://example.test/" +
					"long-path".repeat(80) +
					"\n<table width=4000><tr><td>Wide HTML stays inert.</td></tr></table>",
				truncated: false,
				attachmentCount: i === 3 ? 1 : 0,
				attachments:
					i === 3
						? [
								{
									name: "Event-photos-with-a-long-descriptive-filename.txt",
									type: "text/plain",
									size: 5,
									data: "aGVsbG8=",
								},
							]
						: [],
			})),
		);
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
		await page.goto("/inbox");
		await expect(page.getByText(subjects[0], { exact: true })).toBeVisible();
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
			for (const width of [
				280, 320, 360, 375, 390, 414, 430, 768, 1024, 1440,
			]) {
				await page.setViewportSize({ width, height: 900 });
				await contained(page);
				if ([280, 390, 1440].includes(width))
					await page.screenshot({
						path: resolve(screenshotDir, `inbox-${width}-${theme}.png`),
					});
			}
			await page.setViewportSize({ width: 844, height: 390 });
			await page.locator(".stored-inbox").evaluate((root) => {
				root.style.setProperty("--mail-safe-left", "44px");
				root.style.setProperty("--mail-safe-right", "44px");
			});
			await contained(page);
			const safePane = await page.locator(".stored-grid").boundingBox();
			if (!safePane) throw Error("Mail pane missing");
			expect(safePane.x).toBeGreaterThanOrEqual(44);
			expect(safePane.x + safePane.width).toBeLessThanOrEqual(800);
			await page.locator(".stored-inbox").evaluate((root) => {
				root.style.removeProperty("--mail-safe-left");
				root.style.removeProperty("--mail-safe-right");
			});
			await page.setViewportSize({ width: 320, height: 780 });
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
			await page.getByRole("button", { name: new RegExp(subjects[0]) }).click();
			await expect(page.locator(".mail-message-body")).toContainText(
				"Wide HTML stays inert.",
			);
			await expect(page.locator(".mail-message-body table")).toHaveCount(0);
			await contained(page);
			await page.screenshot({
				path: resolve(screenshotDir, `reader-320-${theme}.png`),
			});
			await page.getByRole("button", { name: "Back to inbox" }).click();
			for (const name of ["Saved drafts", "Outgoing"]) {
				const trigger = page.getByRole("button", { name, exact: true });
				await trigger.focus();
				await page.keyboard.press("Enter");
				await expect(
					page.getByRole("heading", {
						name: name === "Outgoing" ? "Outgoing messages" : name,
						exact: true,
					}),
				).toBeFocused();
				await page.keyboard.press("Tab");
				await expect(
					page.getByRole("button", { name: "Back to inbox" }),
				).toBeFocused();
				await page.keyboard.press("Enter");
				await expect(trigger).toBeFocused();
			}
			await expect(
				page.getByRole("button", {
					name: /Photos from Saturday.*1 attachment/,
				}),
			).toBeVisible();
			await page.getByRole("button", { name: "Compose", exact: true }).focus();
			await page.keyboard.press("Enter");
			await expect(
				page.getByRole("heading", { name: "New message" }),
			).toBeFocused();
			await page.keyboard.press("Tab");
			await expect(page.getByLabel("To", { exact: true })).toBeFocused();
			for (const width of [280, 320, 390, 768, 1440]) {
				await page.setViewportSize({ width, height: 700 });
				await contained(page);
			}
			await page.setViewportSize({ width: 320, height: 360 });
			await page.getByLabel("Message", { exact: true }).focus();
			await contained(page);
			for (const control of [
				page.getByLabel("Message", { exact: true }),
				page.getByRole("button", { name: "Send", exact: true }),
				page.getByRole("button", { name: "Close composer" }),
			]) {
				await control.scrollIntoViewIfNeeded();
				expect(
					await control.evaluate((element) => {
						const r = element.getBoundingClientRect();
						return (
							document.elementFromPoint(
								r.x + r.width / 2,
								r.y + r.height / 2,
							) === element
						);
					}),
				).toBe(true);
			}
			await page
				.getByRole("button", { name: "Close composer" })
				.scrollIntoViewIfNeeded();
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
			await page.setViewportSize({ width: 390, height: 844 });
			await contained(page);
			await page.locator(".live-composer form").evaluate((form) => {
				form.scrollTop = 0;
			});
			await expect(page.getByLabel("To", { exact: true })).toBeInViewport();
			const pane = await page.locator(".live-composer").boundingBox();
			if (!pane) throw Error("Composer pane missing");
			expect(pane.y + pane.height).toBeGreaterThanOrEqual(843);
			const recipientUnobscured = await page
				.getByLabel("To", { exact: true })
				.evaluate((input) => {
					const r = input.getBoundingClientRect();
					return (
						document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) ===
						input
					);
				});
			expect(recipientUnobscured).toBe(true);
			await page.screenshot({
				path: resolve(screenshotDir, `composer-390-${theme}.png`),
			});
			await page.getByRole("button", { name: "Close composer" }).click();
			await expect(
				page.getByRole("button", { name: "Compose", exact: true }),
			).toBeFocused();
		}
		await page.setViewportSize({ width: 640, height: 900 });
		await page.evaluate(() => {
			document.body.style.zoom = "2";
		});
		await contained(page);
		await page.evaluate(() => {
			document.body.style.zoom = "";
		});
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
