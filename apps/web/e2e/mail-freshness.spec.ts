import { randomUUID } from "node:crypto";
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
import { expect, test } from "@playwright/test";
import { and, eq, inArray } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("warm detail navigation revalidates, ignores late responses, reconciles provider changes and clears revoked content", async ({
	page,
}) => {
	test.setTimeout(60000);
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		replacementUserId = randomUUID(),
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

		await page.clock.install();
		await page.setViewportSize({ width: 1100, height: 900 });
		await page.goto("/inbox");
		const first = page.getByRole("button", { name: new RegExp(subjects[0]) });
		const second = page.getByRole("button", { name: new RegExp(subjects[1]) });
		await first.click();
		await expect(page.locator(".mail-message-body")).toContainText(
			"Hello Taylor",
		);
		const [message] = await db
			.select()
			.from(mailMessages)
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 1)),
			);
		await page.getByRole("button", { name: "Back to inbox" }).click();

		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		let completed = () => {};
		const completion = new Promise<void>((resolve) => {
			completed = resolve;
		});
		let captured = () => {};
		const capture = new Promise<void>((resolve) => {
			captured = resolve;
		});
		await page.route("**/api/inbox", async (route) => {
			const payload =
				route.request().method() === "POST"
					? route.request().postDataJSON()
					: null;
			if (payload?.kind === "detail" && payload.id === message.id) {
				const response = await route.fetch();
				captured();
				await held;
				try {
					await route.fulfill({ response });
				} finally {
					completed();
				}
			} else await route.continue();
		});
		await first.click();
		await capture;
		// The cached body appears before this deliberately held server response.
		await expect(page.locator(".mail-message-body")).toContainText(
			"Hello Taylor",
		);
		await expect(
			page.getByText("Showing saved view. Checking for updates…"),
		).toBeVisible();
		await second.click();
		await expect(
			page.getByRole("heading", { name: subjects[1], exact: true }),
		).toBeVisible();
		release();
		await completion;
		await page.unroute("**/api/inbox");
		await expect(
			page.getByRole("heading", { name: subjects[1], exact: true }),
		).toBeVisible();

		await first.click();
		await expect(
			page.getByRole("button", { name: "Mark read", exact: true }),
		).toBeVisible();
		await db
			.update(mailMessages)
			.set({ body: "Externally updated content", flags: ["\\seen"] })
			.where(eq(mailMessages.id, message.id));
		await page.clock.fastForward(16000);
		await expect(page.locator(".mail-message-body")).toHaveText(
			"Externally updated content",
		);
		await expect(
			page.getByRole("button", { name: "Mark unread", exact: true }),
		).toBeVisible();
		await expect(
			page.getByText("6 messages · 2 unread", { exact: true }),
		).toBeVisible();

		await page.context().setOffline(true);
		await page.clock.fastForward(16000);
		await expect(
			page.getByText(
				"Message updates unavailable. Reconnect to check the latest version.",
			),
		).toBeVisible();
		await expect(page.locator(".mail-message-body")).toHaveText(
			"Externally updated content",
		);
		await db
			.update(mailMessages)
			.set({ body: "Reconnected latest content" })
			.where(eq(mailMessages.id, message.id));
		await page.context().setOffline(false);
		await page.evaluate(() => window.dispatchEvent(new Event("online")));
		await expect(page.locator(".mail-message-body")).toHaveText(
			"Reconnected latest content",
		);

		let finishMark = () => {},
			markStored = () => {};
		const markGate = new Promise<void>((resolve) => {
			finishMark = resolve;
		});
		const storedMark = new Promise<void>((resolve) => {
			markStored = resolve;
		});
		let denyDetail = false;
		await page.route("**/api/inbox", async (route) => {
			const payload =
				route.request().method() === "POST"
					? route.request().postDataJSON()
					: null;
			if (payload?.kind === "mark") {
				const response = await route.fetch();
				markStored();
				await markGate;
				await route.fulfill({ response });
			} else if (payload?.kind === "detail" && denyDetail) {
				await route.fulfill({
					status: 503,
					contentType: "application/json",
					body: "{}",
				});
			} else await route.continue();
		});
		await page
			.getByRole("button", { name: "Mark unread", exact: true })
			.click();
		await storedMark;
		await db
			.update(mailMessages)
			.set({ body: "Newest content while mark is pending" })
			.where(eq(mailMessages.id, message.id));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(page.locator(".mail-message-body")).toHaveText(
			"Newest content while mark is pending",
		);
		denyDetail = true;
		finishMark();
		await expect(
			page.getByText(
				"Message updates unavailable. Reconnect to check the latest version.",
			),
		).toBeVisible();
		await expect(page.locator(".mail-message-body")).toHaveText(
			"Newest content while mark is pending",
		);
		await page.unroute("**/api/inbox");

		await db.delete(mailMessages).where(eq(mailMessages.id, message.id));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(page.locator(".mail-message-body")).toHaveCount(0);
		await expect(
			page.getByText("5 messages · 2 unread", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByRole("heading", { name: "Inbox unavailable" }),
		).toHaveCount(0);
		await second.click();
		await expect(page.locator(".mail-message-body")).toContainText(
			"Hello Taylor",
		);

		await db.insert(users).values({
			id: replacementUserId,
			userHandle: randomUUID(),
			email: `${replacementUserId}@example.test`,
			displayName: "Replacement user",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId: replacementUserId, role: "member" });
		await db.insert(mailboxMemberships).values({
			organizationId,
			userId: replacementUserId,
			mailboxId,
			role: "responder",
		});
		const replacement = await createSession(db, replacementUserId);
		await page.context().addCookies(
			[
				{
					name: sessionCookieName,
					value: replacement.sessionToken,
					httpOnly: true,
				},
				{ name: csrfCookieName, value: replacement.csrfToken, httpOnly: false },
			].map((cookie) => ({
				...cookie,
				url: "https://localhost:3100/",
				secure: true,
			})),
		);
		await db
			.update(mailMessages)
			.set({ body: "Replacement session content" })
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 2)),
			);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(page.locator(".mail-message-body")).toHaveCount(0);
		await second.click();
		await expect(page.locator(".mail-message-body")).toHaveText(
			"Replacement session content",
		);

		const separateMailboxId = randomUUID();
		await db.insert(mailboxes).values({
			id: separateMailboxId,
			organizationId,
			address: "separate@example.test",
			displayName: "Separate mailbox",
		});
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		await db.insert(mailboxMemberships).values({
			userId,
			organizationId,
			mailboxId: separateMailboxId,
			role: "viewer",
		});
		const separateSession = await createSession(db, userId);
		await page.context().addCookies(
			[
				{
					name: sessionCookieName,
					value: separateSession.sessionToken,
					httpOnly: true,
				},
				{
					name: csrfCookieName,
					value: separateSession.csrfToken,
					httpOnly: false,
				},
			].map((cookie) => ({
				...cookie,
				url: "https://localhost:3100/",
				secure: true,
			})),
		);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("heading", { name: "Mailbox unavailable", exact: true }),
		).toBeVisible();
		await expect(page.locator(".mail-message-body")).toHaveCount(0);
		await page
			.getByRole("button", { name: "Open an available mailbox", exact: true })
			.click();
		await expect(
			page.getByRole("combobox", { name: "Mailbox", exact: true }),
		).toHaveValue(separateMailboxId);
		await expect(page.getByText("No matching messages.")).toBeVisible();
		await expect(page.locator(".mail-message-body")).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Compose", exact: true }),
		).toHaveCount(0);

		// Removing authorization clears the reader and its component-owned cache.
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("heading", { name: "Inbox unavailable" }),
		).toBeVisible();
		await expect(page.locator(".mail-message-body")).toHaveCount(0);
		expect(
			await page.evaluate(() => ({
				local: localStorage.length,
				session: sessionStorage.length,
			})),
		).toEqual({ local: 0, session: 0 });
	} finally {
		await page.context().setOffline(false);
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db
			.delete(users)
			.where(inArray(users.id, [userId, replacementUserId]));
		await pool.end();
	}
});
