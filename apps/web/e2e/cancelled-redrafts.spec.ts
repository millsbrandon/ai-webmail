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

test("cancelled send restoration survives lost response, retains edits and requires fresh review", async ({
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
		subject: "Cancelled fixture",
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
			.values({ id: organizationId, name: "Cancelled fixture" });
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
		const { format: _, ...payload } = content;
		await db.insert(outbox).values({
			id,
			organizationId,
			mailboxId,
			userId,
			...payload,
			state: "cancelled",
			scheduledAt: new Date(Date.now() + 86400000),
			replyHeaders: {
				inReplyTo: "missing@example.test",
				references: ["missing@example.test"],
			},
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

		await page.goto("/inbox");
		await page.getByRole("button", { name: "Outgoing", exact: true }).click();
		let lost = false;
		const operationIds: string[] = [];
		await page.route("**/api/inbox", async (route) => {
			const request = route.request().postDataJSON();
			if (request?.kind === "redraft_cancelled") {
				operationIds.push(request.operationId);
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
			.getByRole("button", { name: "Create new draft", exact: true })
			.click();
		await expect(
			page.getByText(/Draft restoration could not be confirmed/),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Create new draft", exact: true })
			.click();
		await expect(page.getByText(/without reply threading/)).toBeVisible();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			content.body,
		);
		expect(operationIds.length).toBe(2);
		expect(operationIds[0]).toBe(operationIds[1]);
		await expect(
			page.getByLabel("Schedule this send", { exact: true }),
		).not.toBeChecked();
		await expect(
			page.getByLabel("Cancel if the conversation changes", { exact: true }),
		).toHaveCount(0);
		const restored = await db
			.select()
			.from(drafts)
			.where(eq(drafts.mailboxId, mailboxId));
		expect(restored).toHaveLength(1);
		expect(restored[0].id).not.toBe(id);
		expect(restored[0].content).toEqual(content);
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
			await mkdir(resolve("../../docs/evidence/W23-cancelled-redrafts"), {
				recursive: true,
			});
			await page.screenshot({
				path: resolve(
					`../../docs/evidence/W23-cancelled-redrafts/restored-${theme}.png`,
				),
				fullPage: true,
			});
		}
		await page
			.getByLabel("Message", { exact: true })
			.fill("Edited restored content");
		await page.getByRole("button", { name: "Save draft", exact: true }).click();
		await expect
			.poll(
				async () =>
					(
						(
							await db
								.select()
								.from(drafts)
								.where(eq(drafts.id, restored[0].id))
						)[0].content as typeof content
					).body,
			)
			.toBe("Edited restored content");
		await page
			.getByRole("button", { name: "Close composer", exact: true })
			.click();
		await page.getByRole("button", { name: "Outgoing", exact: true }).click();
		await page
			.getByRole("button", { name: "Create new draft", exact: true })
			.click();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Edited restored content",
		);
		expect(
			await db.select().from(drafts).where(eq(drafts.mailboxId, mailboxId)),
		).toHaveLength(1);
		expect(
			(await db.select().from(outbox).where(eq(outbox.id, id)))[0].state,
		).toBe("cancelled");
		// A completed server operation whose response is late must not replace intervening work.
		await page
			.getByRole("button", { name: "Close composer", exact: true })
			.click();
		await page.getByRole("button", { name: "Outgoing", exact: true }).click();
		let release!: () => void;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		let committed = false;
		await page.unroute("**/api/inbox");
		await page.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind === "redraft_cancelled") {
				const response = await route.fetch();
				expect(response.status()).toBe(200);
				committed = true;
				await held;
				await route.fulfill({ response }).catch(() => {});
			} else await route.continue();
		});
		await page
			.getByRole("button", { name: "Create new draft", exact: true })
			.click();
		await expect.poll(() => committed).toBe(true);
		await page
			.getByRole("button", { name: "Back to inbox", exact: true })
			.click();
		await page.getByRole("button", { name: "Compose", exact: true }).click();
		await page
			.getByLabel("Message", { exact: true })
			.fill("New intervening message");
		release();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"New intervening message",
		);
		await expect(page.getByText(/Existing draft reopened/)).toHaveCount(0);
		await page.unroute("**/api/inbox");
		const revoked = await page.context().newPage();
		await revoked.goto(`/inbox?mailbox=${mailboxId}&view=outgoing`);
		let releaseRevoked!: () => void;
		const heldRevoked = new Promise<void>((resolve) => {
			releaseRevoked = resolve;
		});
		let committedRevoked = false;
		await revoked.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind === "redraft_cancelled") {
				const response = await route.fetch();
				expect(response.status()).toBe(200);
				committedRevoked = true;
				await heldRevoked;
				await route.fulfill({ response }).catch(() => {});
			} else await route.continue();
		});
		await revoked
			.getByRole("button", { name: "Create new draft", exact: true })
			.click();
		await expect.poll(() => committedRevoked).toBe(true);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		await revoked.reload();
		releaseRevoked();
		await expect(
			revoked.getByRole("heading", { name: "No mailboxes assigned" }),
		).toBeVisible();
		await expect(revoked.getByLabel("Message", { exact: true })).toHaveCount(0);
		await revoked.close();
	} finally {
		await page.close();
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
