import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxLabels,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	messageLabels,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("shared labels create, retry, apply, filter, rename and delete without altering mail", async ({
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

		await page.setViewportSize({ width: 320, height: 820 });
		await page.goto("/inbox");
		await page.getByRole("button", { name: /Photos from Saturday/ }).click();
		await page.getByRole("button", { name: "Labels", exact: true }).click();
		const name = page.getByLabel("Label name", { exact: true });
		await name.fill("Priority");
		await expect(
			page.getByRole("button", { name: "Back to inbox" }),
		).toBeDisabled();
		let lost = false;
		await page.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind === "create_label" && !lost) {
				lost = true;
				await route.fetch();
				await route.abort("failed");
			} else await route.continue();
		});
		await page
			.getByRole("button", { name: "Create label", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Retry label confirmation" }),
		).toBeVisible();
		await expect(name).toBeDisabled();
		await page
			.getByRole("button", { name: "Retry label confirmation" })
			.click();
		await expect(name).toHaveValue("");
		await page.unroute("**/api/inbox");
		const [label] = await db
			.select()
			.from(mailboxLabels)
			.where(eq(mailboxLabels.mailboxId, mailboxId));
		expect(label.name).toBe("Priority");
		await page.getByRole("checkbox", { name: "Priority", exact: true }).click();
		await expect(
			page.getByRole("checkbox", { name: "Priority", exact: true }),
		).toBeChecked();
		await expect(
			page.getByRole("checkbox", { name: "Priority", exact: true }),
		).toBeEnabled();
		await page
			.getByLabel("Manage label", { exact: true })
			.selectOption(label.id);
		await name.fill("Priority follow-up");
		await db
			.update(mailboxLabels)
			.set({ name: "External rename", nameKey: "external rename", version: 2 })
			.where(eq(mailboxLabels.id, label.id));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("checkbox", { name: "External rename", exact: true }),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Rename label", exact: true })
			.click();
		await expect(
			page.getByText("Label changed. Reload before editing.", { exact: true }),
		).toBeVisible();
		await expect(name).toHaveValue("Priority follow-up");
		await page.getByRole("button", { name: "Cancel label edit" }).click();
		await page
			.getByLabel("Manage label", { exact: true })
			.selectOption(label.id);
		await name.fill("Priority follow-up");

		await page
			.getByRole("button", { name: "Rename label", exact: true })
			.click();
		await expect(
			page.getByRole("checkbox", { name: "Priority follow-up", exact: true }),
		).toBeChecked();

		const removedId = randomUUID();
		await db.insert(mailboxLabels).values({
			id: removedId,
			organizationId,
			mailboxId,
			name: "Temporary label",
			nameKey: "temporary label",
		});
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("checkbox", { name: "Temporary label", exact: true }),
		).toBeVisible();
		await page
			.getByLabel("Manage label", { exact: true })
			.selectOption(removedId);
		await name.fill("Must not create");
		await db.delete(mailboxLabels).where(eq(mailboxLabels.id, removedId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("checkbox", { name: "Temporary label", exact: true }),
		).toHaveCount(0);
		await page
			.getByRole("button", { name: "Rename label", exact: true })
			.click();
		await expect(
			page.getByText("Label unavailable. Reload labels.", { exact: true }),
		).toBeVisible();
		expect(
			(
				await db
					.select()
					.from(mailboxLabels)
					.where(eq(mailboxLabels.mailboxId, mailboxId))
			).length,
		).toBe(1);
		await page.getByRole("button", { name: "Cancel label edit" }).click();
		const evidence = resolve("../../docs/evidence/W18-labels");
		await mkdir(evidence, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme });
			await page.evaluate(async () => {
				await Promise.all(
					document.getAnimations().map((a) => a.finished.catch(() => {})),
				);
			});
			await page.locator(".message-labels").scrollIntoViewIfNeeded();
			await page.screenshot({
				path: resolve(evidence, `labels-320-${theme}.png`),
			});
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
		}
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await page
			.getByLabel("Filter by label", { exact: true })
			.selectOption(label.id);
		await expect(page.locator(".mail-thread-link")).toHaveCount(1);
		for (const width of [280, 320, 390]) {
			await expect(page.getByLabel("Filter by label")).toHaveCSS(
				"height",
				"44px",
			);
			await page.setViewportSize({ width, height: 820 });
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
		}
		await page.getByRole("button", { name: /Photos from Saturday/ }).click();
		await page.getByRole("button", { name: "Labels", exact: true }).click();
		await page
			.getByLabel("Manage label", { exact: true })
			.selectOption(label.id);
		page.once("dialog", (dialog) => dialog.accept());
		await page
			.getByRole("button", { name: "Delete label", exact: true })
			.click();
		await expect(
			page.getByText("No labels yet.", { exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await expect(
			page.getByText("No matching messages.", { exact: true }),
		).toBeVisible();
		await expect(page.getByLabel("Filter by label")).toHaveValue(label.id);
		await page.getByLabel("Filter by label").selectOption("");
		await expect(page.locator(".mail-thread-link")).toHaveCount(6);
		expect(
			(
				await db
					.select()
					.from(messageLabels)
					.where(eq(messageLabels.mailboxId, mailboxId))
			).length,
		).toBe(0);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
