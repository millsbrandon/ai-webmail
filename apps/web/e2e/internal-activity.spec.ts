import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	messageActivity,
	messageAssignments,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("internal activity preserves unsaved input, confirms retries and stays separate from outgoing mail", async ({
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
		const assignedFilter = page.getByRole("button", {
			name: "Assigned to me",
			exact: true,
		});
		await assignedFilter.click();
		await expect(
			page.getByText("No matching messages.", { exact: true }),
		).toBeVisible();
		await assignedFilter.click();

		await page.getByRole("button", { name: /Photos from Saturday/ }).click();
		await page
			.getByRole("button", { name: "Internal activity", exact: true })
			.click();
		const note = page.getByLabel("Internal note", { exact: true });
		const text = "Private internal note <script>not executable</script>";
		await note.fill(text);
		await expect(
			page.getByRole("button", { name: "Back to inbox" }),
		).toBeDisabled();
		await expect(
			page.getByRole("button", { name: "Reply", exact: true }),
		).toBeDisabled();
		await expect(
			page.getByRole("combobox", { name: "Mailbox" }),
		).toBeDisabled();
		await page.route("**/api/inbox", async (route) => {
			const kind = route.request().postDataJSON()?.kind;
			if (kind === "mark" || kind === "attachment")
				return route.fulfill({
					status: 503,
					contentType: "application/json",
					body: "{}",
				});
			return route.continue();
		});
		await page.getByRole("button", { name: /Mark (read|unread)/ }).click();
		await expect(
			page.getByText(
				"Read status update unavailable. Your internal changes are preserved.",
				{ exact: true },
			),
		).toBeVisible();
		await expect(note).toHaveValue(text);
		await page
			.getByRole("button", {
				name: /Event-photos-with-a-long-descriptive-filename.txt \(5 bytes\)/,
			})
			.click();
		await expect(
			page.getByText(
				"Attachment download unavailable. Your internal changes are preserved.",
				{ exact: true },
			),
		).toBeVisible();
		await expect(note).toHaveValue(text);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText(
				"Attachment download unavailable. Your internal changes are preserved.",
				{ exact: true },
			),
		).toBeVisible();
		await page.unroute("**/api/inbox");
		let lost = false;
		await page.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind !== "add_note" || lost)
				return route.continue();
			lost = true;
			await route.fetch();
			await route.abort("failed");
		});
		await page
			.getByRole("button", { name: "Save internal note", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Retry note confirmation" }),
		).toBeVisible();
		await expect(note).toBeDisabled();
		await expect(
			page.getByRole("button", { name: "Cancel note" }),
		).toBeDisabled();
		await page.getByRole("button", { name: "Retry note confirmation" }).click();
		await expect(note).toHaveValue("");
		await expect(page.getByText(text, { exact: true })).toBeVisible();
		await expect(page.locator(".internal-history script")).toHaveCount(0);
		await page.unroute("**/api/inbox");
		const saved = await db
			.select()
			.from(messageActivity)
			.where(eq(messageActivity.mailboxId, mailboxId));
		expect(saved.length).toBe(1);
		await page
			.getByLabel("Assign message", { exact: true })
			.selectOption(userId);
		await page
			.getByRole("button", { name: "Save assignment", exact: true })
			.click();
		await expect(
			page.getByText("Assigned to: Taylor Morgan", { exact: true }),
		).toBeVisible();

		await page.getByRole("button", { name: "Back to inbox" }).click();
		await assignedFilter.click();
		await expect(page.locator(".mail-thread-link")).toHaveCount(1);
		await expect(
			page.getByText("1 results · 0 unread", { exact: true }),
		).toBeVisible();

		const filterEvidence = resolve("../../docs/evidence/W20-assigned");
		await mkdir(filterEvidence, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme });
			await page.evaluate(async () => {
				await Promise.all(
					document
						.getAnimations()
						.map((animation) => animation.finished.catch(() => {})),
				);
			});
			await page.screenshot({
				path: resolve(filterEvidence, `assigned-320-${theme}.png`),
			});
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
		}
		for (const width of [280, 320, 390]) {
			await page.setViewportSize({ width, height: 820 });
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
		}
		await db
			.update(messageAssignments)
			.set({ assigneeId: null, assigneeName: null, version: 2 })
			.where(eq(messageAssignments.mailboxId, mailboxId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(page.locator(".mail-thread-link")).toHaveCount(0);
		await db
			.update(messageAssignments)
			.set({ assigneeId: userId, assigneeName: "Taylor Morgan", version: 3 })
			.where(eq(messageAssignments.mailboxId, mailboxId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(page.locator(".mail-thread-link")).toHaveCount(1);
		await page.setViewportSize({ width: 320, height: 820 });
		await page.getByRole("button", { name: /Photos from Saturday/ }).click();
		await page
			.getByRole("button", { name: "Internal activity", exact: true })
			.click();
		const evidence = resolve("../../docs/evidence/W20-activity");
		await mkdir(evidence, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme });
			await page.evaluate(async () => {
				await Promise.all(
					document
						.getAnimations()
						.map((animation) => animation.finished.catch(() => {})),
				);
			});
			await page.locator(".internal-activity").scrollIntoViewIfNeeded();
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
				path: resolve(evidence, `internal-320-${theme}.png`),
			});
		}
		await page.getByRole("button", { name: "Reply", exact: true }).click();
		await expect(page.getByLabel("Message", { exact: true })).not.toHaveValue(
			/Private internal note/,
		);
		page.once("dialog", (dialog) => dialog.accept());
		await page
			.getByRole("button", { name: "Discard draft", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Internal activity", exact: true })
			.click();
		await note.fill("Keep this note while provider copy disappears");
		const [source] = await db
			.select({ id: mailMessages.id })
			.from(mailMessages)
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 4)),
			);
		await db.delete(mailMessages).where(eq(mailMessages.id, source.id));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText(
				"The message is unavailable. Your internal changes are preserved.",
				{ exact: true },
			),
		).toBeVisible();
		await expect(note).toHaveValue(
			"Keep this note while provider copy disappears",
		);
		await page
			.getByRole("button", { name: "Save internal note", exact: true })
			.click();
		await expect(page.locator(".internal-activity")).toHaveCount(0);
		const retained = await db
			.select()
			.from(messageActivity)
			.where(eq(messageActivity.messageId, source.id));
		expect(
			retained.some(
				(row) => row.body === "Keep this note while provider copy disappears",
			),
		).toBe(true);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
