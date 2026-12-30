import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	conversationCopies,
	conversationMessages,
	conversations,
	conversationWork,
	conversationWorkOperations,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("manual work views preserve uncertain changes and show scoped lifecycle reasons", async ({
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
		const records = Array.from({ length: 2 }, (_, index) => ({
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

		let currentCanonical = canonical;
		let stable = `/inbox?mailbox=${mailboxId}&conversation=${canonical}`;
		const openWork = async () => {
			await page.goto(stable);
			await page.getByText(/^Staff work state/).click();
			await expect(
				page.getByLabel("Manual work state", { exact: true }),
			).toBeVisible();
		};
		await openWork();
		await expect(
			page.getByText(/Sync is incomplete or ambiguous/),
		).toBeVisible();
		let lost = false;
		let failConversation = false;
		const requestedGroups: string[] = [];
		const operationIds: string[] = [];
		await page.route("**/api/inbox", async (route) => {
			const request = route.request().postDataJSON();
			if (request?.kind === "conversation" && failConversation) {
				failConversation = false;
				await route.fulfill({
					status: 503,
					contentType: "application/json",
					body: "{}",
				});
				return;
			}
			if (request?.kind === "set_conversation_work") {
				operationIds.push(request.operationId);
				requestedGroups.push(request.conversationId);
				if (!lost) {
					lost = true;
					const response = await route.fetch();
					expect(response.status()).toBe(200);
					await route.fulfill({
						status: 503,
						contentType: "application/json",
						body: "{}",
					});
					return;
				}
			}
			await route.continue();
		});
		await page
			.getByRole("button", { name: "Apply work state", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Retry work change" }),
		).toBeVisible();
		await expect(
			page.getByLabel("Manual work state", { exact: true }),
		).toBeDisabled();
		await page
			.getByRole("button", { name: "Back to inbox", exact: true })
			.click();
		await expect(
			page.getByText(/Finish or close your current edit/),
		).toBeVisible();
		failConversation = true;
		await page
			.getByRole("button", { name: "Refresh conversation", exact: true })
			.click();
		await expect(
			page.getByText(/Conversation unavailable. Reconnect/),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Retry work change" }),
		).toBeVisible();
		const merged = randomUUID();
		await db.transaction(async (tx) => {
			await tx
				.insert(conversations)
				.values({ id: merged, organizationId, mailboxId });
			await tx
				.update(conversationMessages)
				.set({ conversationId: merged })
				.where(eq(conversationMessages.conversationId, canonical));
			await tx
				.update(conversations)
				.set({
					mergedIntoId: merged,
					revision: sql`${conversations.revision}+1`,
				})
				.where(eq(conversations.id, canonical));
		});
		await page
			.getByRole("button", { name: "Refresh conversation", exact: true })
			.click();
		await expect(page).toHaveURL(`http://localhost:3100${stable}`);
		await page
			.getByRole("button", { name: "Refresh work state", exact: true })
			.click();
		await page.getByRole("button", { name: "Retry work change" }).click();
		currentCanonical = merged;
		stable = `/inbox?mailbox=${mailboxId}&conversation=${merged}`;
		await expect(page).toHaveURL(`http://localhost:3100${stable}`);
		await openWork();
		await expect(page.getByText(/2 marked Needs reply/)).toBeVisible();
		expect(requestedGroups).toEqual([canonical, canonical]);
		expect(operationIds).toHaveLength(2);
		expect(operationIds[0]).toBe(operationIds[1]);
		expect(
			await db
				.select()
				.from(conversationWorkOperations)
				.where(eq(conversationWorkOperations.mailboxId, mailboxId)),
		).toHaveLength(1);
		await page
			.getByRole("button", { name: "Back to inbox", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Needs reply", exact: true })
			.click();
		await expect(page.getByLabel("Work view", { exact: true })).toHaveValue(
			"needs_reply",
		);
		await expect(page.locator(".unified-counts")).toContainText("1 result");
		await expect(page.locator(".unified-conversation")).toHaveCount(1);
		await expect(page.locator(".unified-conversation")).toContainText(
			"Manually marked Needs reply",
		);
		await page.reload();
		await expect(page.getByLabel("Work view", { exact: true })).toHaveValue(
			"needs_reply",
		);
		await page.getByLabel("Work view", { exact: true }).selectOption("waiting");
		await expect(page.locator(".unified-counts")).toContainText("0 results");
		await openWork();
		await page
			.getByLabel("Manual work state", { exact: true })
			.selectOption("waiting");
		await db
			.update(conversationWork)
			.set({ state: "clear", version: sql`${conversationWork.version}+1` })
			.where(eq(conversationWork.mailboxId, mailboxId));
		await page
			.getByRole("button", { name: "Apply work state", exact: true })
			.click();
		await expect(
			page.getByText(/Conversation or work state changed/),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Refresh work state", exact: true })
			.click();
		await expect(
			page.getByLabel("Manual work state", { exact: true }),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Apply work state", exact: true })
			.click();
		await expect(page.getByText(/2 marked Waiting/)).toBeVisible();
		// A selected operation must be reconfirmed if new members arrive before submission.
		await page
			.getByLabel("Manual work state", { exact: true })
			.selectOption("clear");
		const extraId = randomUUID(),
			extraLogical = {
				...logical[0],
				id: randomUUID(),
				conversationId: currentCanonical,
				contentHash: "f".repeat(64),
			};
		await db.insert(mailMessages).values({
			...records[0],
			id: extraId,
			uid: 99,
			contentHash: extraLogical.contentHash,
		});
		await db.insert(conversationMessages).values(extraLogical);
		await db.insert(conversationCopies).values({
			organizationId,
			mailboxId,
			messageId: extraId,
			logicalMessageId: extraLogical.id,
		});
		logical.push(extraLogical);
		await page
			.getByRole("button", { name: "Refresh work state", exact: true })
			.click();
		await expect(
			page.getByText(/Conversation changed since this selection/),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Apply work state", exact: true }),
		).toBeDisabled();
		await page
			.getByRole("button", { name: "Use current conversation", exact: true })
			.click();
		// Manual clear does not cancel a separately armed follow-up.
		await db.insert(outbox).values({
			id: randomUUID(),
			organizationId,
			mailboxId,
			userId,
			recipient: "owned@example.test",
			subject: "Never submitted",
			body: "Synthetic",
			state: "waiting",
			scheduledAt: new Date(Date.now() + 86400000),
			followupCondition: {
				reviewRevision: "a".repeat(64),
				conversationId: currentCanonical,
				conversationRevision: 1,
				sourceLogicalId: logical[0].id,
				logicalIds: logical.map((m) => m.id),
			},
		});
		await page
			.getByLabel("Manual work state", { exact: true })
			.selectOption("clear");
		await page
			.getByRole("button", { name: "Apply work state", exact: true })
			.click();
		await expect(page.getByText(/3 cleared/)).toBeVisible();
		await expect(
			page.getByText(/1 of your armed conditional follow-ups/),
		).toBeVisible();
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
			for (const viewport of [
				{ width: 568, height: 320 },
				{ width: 844, height: 390 },
				{ width: 320, height: 430 },
			]) {
				await page.setViewportSize(viewport);
				await page.evaluate(() => {
					document.documentElement.style.fontSize = "200%";
					document.documentElement.style.setProperty(
						"--mail-safe-left",
						"20px",
					);
					document.documentElement.style.setProperty(
						"--mail-safe-right",
						"20px",
					);
				});
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
				).toBe(true);
			}
			await page.evaluate(() => {
				document.documentElement.style.fontSize = "";
				document.documentElement.style.removeProperty("--mail-safe-left");
				document.documentElement.style.removeProperty("--mail-safe-right");
			});
			await page.setViewportSize({ width: 320, height: 844 });
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await mkdir(resolve("../../docs/evidence/W23-work-views"), {
				recursive: true,
			});
			await page.screenshot({
				path: resolve(`../../docs/evidence/W23-work-views/work-${theme}.png`),
				fullPage: true,
			});
			await page
				.getByRole("button", { name: "Apply work state", exact: true })
				.scrollIntoViewIfNeeded();
			await page.screenshot({
				path: resolve(
					`../../docs/evidence/W23-work-views/controls-${theme}.png`,
				),
				fullPage: true,
			});
			await page.getByText(/^Staff work state/).scrollIntoViewIfNeeded();
		}
		await page.goto(
			`/inbox?mailbox=${mailboxId}&view=conversations&all=1&work=waiting`,
		);
		await expect(page.locator(".unified-counts")).toContainText("1 result");
		await expect(page.locator(".unified-conversation")).toContainText(
			"1 of your armed follow-ups",
		);
		await expect(page.locator(".unified-conversation")).not.toContainText(
			"Manually marked Waiting",
		);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		await page.reload();
		await expect(
			page.getByRole("heading", { name: "No mailboxes assigned" }),
		).toBeVisible();
		await expect(page.locator(".unified-conversation")).toHaveCount(0);
	} finally {
		await page.close();
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
