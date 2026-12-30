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

test("synced stars refresh filtered counts and reader without changing personal unread markers", async ({
	page,
}) => {
	test.setTimeout(60000);
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		mailboxId = randomUUID();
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
				replyHeaders: {
					messageId: `Case${i}@Example.test`,
					replyTo: ["reply@example.test"],
					to: ["team@example.test", "peer@example.test"],
					cc: ["copy@example.test", "peer@example.test"],
					references: ["Earlier@Example.test"],
				},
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

		const [source] = await db
			.select()
			.from(mailMessages)
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 4)),
			);
		await db
			.update(mailMessages)
			.set({ flags: ["\\seen", "\\flagged"] })
			.where(eq(mailMessages.id, source.id));
		await page.setViewportSize({ width: 320, height: 820 });
		await page.goto("/inbox");
		await page.getByRole("button", { name: "Starred", exact: true }).click();
		await expect(page.locator(".mail-thread-link")).toHaveCount(1);
		await expect(page.locator(".mail-result-count")).toContainText(
			"1 results · 0 unread",
		);
		const evidence = resolve("../../docs/evidence/W18-provider-flags");
		await mkdir(evidence, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme });
			await page.evaluate(async () => {
				await Promise.all(
					document.getAnimations().map((a) => a.finished.catch(() => {})),
				);
			});
			for (const width of [280, 320, 360, 375, 390, 414, 430, 768, 1280]) {
				await page.setViewportSize({ width, height: 820 });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
				).toBe(true);
			}
			await page.setViewportSize({ width: 320, height: 820 });
			await page.screenshot({
				path: resolve(evidence, `starred-320-${theme}.png`),
			});
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
		}
		await page.getByRole("button", { name: /Photos from Saturday/ }).click();
		await expect(
			page.getByText("Starred in your mail provider", { exact: true }),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Mark unread", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Mark read", exact: true }),
		).toBeVisible();
		await db
			.update(mailMessages)
			.set({ flags: ["\\seen"] })
			.where(eq(mailMessages.id, source.id));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText("Starred in your mail provider", { exact: true }),
		).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Mark read", exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await expect(
			page.getByText("No matching messages.", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Starred", exact: true }).click();
		await expect(page.locator(".mail-thread-link")).toHaveCount(6);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.mailboxId, mailboxId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(page.locator(".mail-thread-link")).toHaveCount(0);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
