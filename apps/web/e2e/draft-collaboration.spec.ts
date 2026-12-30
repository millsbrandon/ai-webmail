import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	drafts,
	mailboxes,
	mailboxMemberships,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";
import { draftOperation } from "../lib/mailboxes/drafts";

test("shared draft comparison preserves local changes, fences newer saves and reflows in both themes", async ({
	page,
}) => {
	test.setTimeout(120000);
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		id = randomUUID();
	const actor = { organizationId, userId };
	const content = {
		format: "mail-v1" as const,
		recipient: "owned@example.test",
		cc: "copy@example.test",
		bcc: "private@example.test",
		subject: "Comparison fixture",
		body: "Saved original",
		attachments: [
			{
				name: `long-attachment-${"a".repeat(120)}.txt`,
				type: "text/plain",
				size: 3,
				data: "YWJj",
			},
		],
	};
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Comparison fixture" });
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
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "fixture@example.test",
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId, role: "responder" });
		await db.insert(drafts).values({
			id,
			organizationId,
			mailboxId,
			authorId: userId,
			editorId: userId,
			content,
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
			].map((c) => ({ ...c, url: "https://localhost:3100/", secure: true })),
		);
		const open = async (target: typeof page) => {
			await target.goto("/inbox");
			await target
				.getByRole("button", { name: "Saved drafts", exact: true })
				.click();
			await target
				.getByRole("button", { name: /Comparison fixture —/ })
				.click();
		};
		let firstLoad = true;
		let releaseInitial!: () => void;
		const initialHeld = new Promise<void>((resolve) => {
			releaseInitial = resolve;
		});
		await page.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind === "draft" && firstLoad) {
				firstLoad = false;
				const response = await route.fetch();
				await initialHeld;
				await route.fulfill({ response });
			} else await route.continue();
		});
		await open(page);
		await expect(page.getByLabel("Message", { exact: true })).toBeEnabled();
		const other = await page.context().newPage();
		await open(other);
		await expect(other.getByLabel("Message", { exact: true })).toBeDisabled();
		await expect(other.getByText(/Editing is paused/)).toBeVisible();
		// Synthetic transport outage: local text must survive and is never persisted.
		await page.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind === "save_draft")
				await route.fulfill({
					status: 503,
					contentType: "application/json",
					body: "{}",
				});
			else await route.continue();
		});
		const localText = `My unsaved reply https://example.test/${"long".repeat(90)}`;
		await page.getByLabel("Message", { exact: true }).fill(localText);
		releaseInitial();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			localText,
		);
		await expect(page.getByText(/Unable to save or submit/)).toBeVisible();
		await page.unroute("**/api/inbox");
		await db
			.update(drafts)
			.set({ leaseExpiresAt: new Date(0) })
			.where(eq(drafts.id, id));
		await other.getByRole("button", { name: "Compare saved version" }).click();
		await other
			.getByRole("button", { name: "Use saved version", exact: true })
			.click();
		await other
			.getByLabel("Message", { exact: true })
			.fill("Other editor's saved reply");
		await other.getByRole("button", { name: "Close composer" }).click();
		await expect(
			other.getByRole("button", { name: "Saved drafts", exact: true }),
		).toBeEnabled();
		await page.getByRole("button", { name: "Compare saved version" }).click();
		const dialog = page.getByRole("dialog", { name: "Compare draft versions" });
		await expect(dialog.getByText(localText, { exact: true })).toBeVisible();
		await expect(
			dialog.getByText("Other editor's saved reply", { exact: true }),
		).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toHaveCount(0);
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			localText,
		);
		await page.getByRole("button", { name: "Compare saved version" }).click();
		const evidence = resolve(
			process.cwd(),
			"../../docs/evidence/W19-draft-collaboration",
		);
		await mkdir(evidence, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate(
				(theme) => (document.documentElement.dataset.theme = theme),
				theme,
			);
			for (const width of [
				280, 320, 360, 375, 390, 414, 430, 768, 1024, 1440,
			]) {
				await page.setViewportSize({ width, height: 820 });
				expect(
					await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
					JSON.stringify({
						width,
						theme,
						overflow: await dialog.evaluate((el) =>
							Array.from(el.querySelectorAll("*"))
								.filter((n) => n.scrollWidth > n.clientWidth + 1)
								.map((n) => ({
									tag: n.tagName,
									cls: n.className,
									width: n.clientWidth,
									scroll: n.scrollWidth,
								})),
						),
					}),
				).toBe(true);

				await expect
					.poll(
						async () =>
							page.evaluate(() => ({
								width: innerWidth,
								scroll: document.documentElement.scrollWidth,
								overflow: Array.from(document.querySelectorAll("body *"))
									.filter(
										(el) =>
											el.getBoundingClientRect().right > innerWidth + 1 &&
											el.getBoundingClientRect().width > 0,
									)
									.slice(0, 12)
									.map((el) => ({
										tag: el.tagName,
										cls: el.className,
										right: el.getBoundingClientRect().right,
									})),
							})),
						{ message: `Page reflow at ${width}px in ${theme}` },
					)
					.toMatchObject({ width, scroll: width });
				if (width === 320) {
					expect(
						(
							await new AxeBuilder({ page })
								.include(".draft-comparison")
								.analyze()
						).violations,
					).toEqual([]);
					await page.screenshot({
						path: resolve(evidence, `comparison-320-${theme}.png`),
						fullPage: true,
					});
				}
			}
		}

		// Check the part below the initial screenshots: decisions remain reachable
		// by keyboard on a short narrow viewport, and replacement happens at 320px.
		await page.setViewportSize({ width: 320, height: 430 });
		for (const theme of ["light", "dark"] as const) {
			await page.evaluate(
				(theme) => (document.documentElement.dataset.theme = theme),
				theme,
			);
			const savedHeading = dialog.getByRole("heading", {
				name: "Saved version 2",
			});
			await savedHeading.scrollIntoViewIfNeeded();
			await expect(savedHeading).toBeInViewport();
			const useSaved = dialog.getByRole("button", {
				name: "Use saved version",
				exact: true,
			});
			await useSaved.focus();
			await expect(useSaved).toBeInViewport();
			await page.keyboard.press("Tab");
			const replace = dialog.getByRole("button", {
				name: "Replace saved version with mine",
			});
			await expect(replace).toBeFocused();
			await expect(replace).toBeInViewport();
			expect(
				(await new AxeBuilder({ page }).include(".draft-comparison").analyze())
					.violations,
			).toEqual([]);
			await page.screenshot({
				path: resolve(evidence, `decisions-320-${theme}.png`),
				fullPage: true,
			});
		}
		// A third revision between reading and choosing must not be overwritten.
		const token = randomUUID();
		expect(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "acquire_draft",
					leaseRevision: (
						await db.select().from(drafts).where(eq(drafts.id, id))
					)[0].leaseRevision,
					id,
					version: 2,
					leaseToken: token,
				})
			).status,
		).toBe(200);
		expect(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "save_draft",
					id,
					version: 2,
					leaseToken: token,
					content: {
						...content,
						body: "Newer third revision",
						attachments: [{ ...content.attachments[0], data: "eHl6" }],
					},
				})
			).status,
		).toBe(200);
		expect(
			(
				await draftOperation(db, actor, mailboxId, {
					kind: "release_draft",
					id,
					version: 3,
					leaseToken: token,
				})
			).status,
		).toBe(200);
		await dialog
			.getByRole("button", { name: "Replace saved version with mine" })
			.click();
		await expect(dialog.getByText(/Conflict: another editor/)).toBeVisible();
		await expect(dialog.getByText(localText, { exact: true })).toBeVisible();
		await dialog.getByRole("button", { name: "Refresh comparison" }).click();
		await expect(
			dialog.getByText("Newer third revision", { exact: true }),
		).toBeVisible();
		await expect(
			dialog.getByText(/Changed \(names, metadata or file contents\)/),
		).toHaveCount(2);
		await dialog
			.getByRole("button", { name: "Replace saved version with mine" })
			.click();
		await expect(dialog).toHaveCount(0);
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			localText,
		);
		await expect(page.getByText("Saved · v4", { exact: true })).toBeVisible();
		const [row] = await db.select().from(drafts).where(eq(drafts.id, id));
		expect(row.content).toEqual({ ...content, body: localText });
		await other.close();
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
