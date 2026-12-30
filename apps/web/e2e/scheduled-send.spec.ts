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
	outbox,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("scheduled manual send shows exact timezone, survives a lost response and cancels before submission", async ({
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
	const content = {
		format: "mail-v1" as const,
		recipient: "owned@example.test",
		cc: "copy@example.test",
		bcc: "private@example.test",
		subject: "Scheduling fixture",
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
			.values({ id: organizationId, name: "Scheduling fixture" });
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
				.getByRole("button", { name: /Scheduling fixture —/ })
				.click();
		};

		await open(page);
		await expect(page.getByLabel("Message", { exact: true })).toBeEnabled();
		await page.getByLabel("Schedule this send", { exact: true }).check();
		const future = new Date(Date.now() + 86400000);
		future.setSeconds(0, 0);
		const local = await page.evaluate((iso) => {
			const d = new Date(iso);
			const pad = (n: number) => String(n).padStart(2, "0");
			return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
		}, future.toISOString());
		await page.getByLabel("Send date and time", { exact: true }).fill(local);
		await expect(page.getByText(/Scheduled for/)).toContainText(
			future.toISOString(),
		);
		for (const theme of ["light", "dark"]) {
			await page.evaluate(
				(value) => (document.documentElement.dataset.theme = value),
				theme,
			);
			for (const width of [280, 320, 360, 375, 390, 414, 430, 768, 1440]) {
				await page.setViewportSize({ width, height: 844 });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
				).toBe(true);
			}
			await page.setViewportSize({ width: 320, height: 844 });
			const audit = await new AxeBuilder({ page }).analyze();
			expect(audit.violations).toEqual([]);
			await mkdir(resolve("../../docs/evidence/W23-scheduled-send"), {
				recursive: true,
			});
			await page
				.getByRole("button", { name: "Schedule send", exact: true })
				.scrollIntoViewIfNeeded();
			await page.screenshot({
				path: resolve(
					`../../docs/evidence/W23-scheduled-send/composer-${theme}.png`,
				),
				fullPage: true,
			});
		}
		let lost = false;
		await page.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind === "send_draft" && !lost) {
				lost = true;
				const response = await route.fetch();
				expect(response.status()).toBe(200);
				await route.fulfill({
					status: 503,
					contentType: "application/json",
					body: "{}",
				});
			} else await route.continue();
		});
		await page
			.getByRole("button", { name: "Schedule send", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Retry send confirmation" }),
		).toBeEnabled();
		await expect(
			page.getByLabel("Send date and time", { exact: true }),
		).toBeDisabled();
		const rows = await db.select().from(outbox).where(eq(outbox.id, id));
		expect(rows).toHaveLength(1);
		expect(rows[0].scheduledAt?.toISOString()).toBe(future.toISOString());
		expect(rows[0].attachments).toEqual(content.attachments);
		await page.getByRole("button", { name: "Retry send confirmation" }).click();
		await expect(
			page.getByText("Scheduled for delivery", { exact: true }),
		).toBeVisible();
		await db.insert(outbox).values(
			Array.from({ length: 51 }, (_, i) => ({
				id: randomUUID(),
				organizationId,
				mailboxId,
				userId,
				recipient: "owned@example.test",
				subject: `Newer cancelled ${i}`,
				body: "Fixture",
				state: "cancelled",
			})),
		);
		await page
			.getByRole("button", { name: "Close composer", exact: true })
			.click();
		await page.getByRole("button", { name: "Outgoing", exact: true }).click();
		await page
			.getByRole("button", { name: "Older outgoing", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Newer outgoing", exact: true }),
		).toBeEnabled();
		await expect(
			page.getByRole("button", { name: "Cancel scheduled send" }),
		).toBeVisible();
		await expect(page.getByText(/Scheduled:/)).toContainText(
			future.toISOString(),
		);
		await page.getByRole("button", { name: "Cancel scheduled send" }).click();
		await expect(page.getByText(/Send cancelled. No message/)).toBeVisible();
		expect(
			(await db.select().from(outbox).where(eq(outbox.id, id)))[0].state,
		).toBe("cancelled");
	} finally {
		await page.close();
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
