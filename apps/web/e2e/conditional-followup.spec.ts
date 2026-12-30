import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	drafts,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { reconcileConversations } from "@ai-webmail/domain/conversation-store";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("conditional follow-up holds on missing sync, retries once and shows observed cancellation", async ({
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
	const sourceId = randomUUID();
	const scope = { organizationId, mailboxId };
	const revisions = [{ path: "INBOX", revision: 1 }];
	const content = {
		replyToMessageId: sourceId,
		format: "mail-v1" as const,
		recipient: "owned@example.test",
		cc: "copy@example.test",
		bcc: "private@example.test",
		subject: "Follow-up fixture",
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
			.values({ id: organizationId, name: "Follow-up fixture" });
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
		await db.insert(mailFolders).values({
			...scope,
			path: "INBOX",
			revision: 1,
			uidValidity: 1,
			uidNext: 10,
		});
		await db
			.insert(mailboxConnections)
			.values({ ...scope, credential: "synthetic-unused" });
		const message = (
			id: string,
			uid: number,
		): typeof mailMessages.$inferInsert => ({
			...scope,
			id,
			path: "INBOX",
			uidValidity: 1,
			uid,
			size: 100,
			flags: [],
			importReason: "initial_history",
			subject: "Synthetic follow-up",
			sender: "sender@example.test",
			receivedAt: new Date(),
			body: "Fixture",
			truncated: false,
			attachmentCount: 0,
			contentHash: createHash("sha256").update(String(uid)).digest("hex"),
			replyHeaders: {
				messageId: `${uid}@example.test`,
				addressesComplete: true,
				from: ["sender@example.test"],
				to: ["fixture@example.test"],
				cc: [],
				replyTo: [],
				references: [],
				threadEvidence: {
					source: "mime",
					complete: true,
					invalid: false,
					truncated: false,
					messageId: `${uid}@example.test`,
					inReplyTo: uid === 1 ? null : "1@example.test",
					references: [],
				},
			},
		});
		await db.insert(mailMessages).values(message(sourceId, 1));
		const cycle = async () => {
			const start = new Date();
			const result = await reconcileConversations(
				db,
				scope,
				"fixture@example.test",
				revisions,
			);
			await db
				.update(mailboxConnections)
				.set({
					lastAttemptAt: start,
					lastSuccessAt: new Date(),
					conversationPollStartedAt: start,
					conversationPollRevision: result.revision,
					conversationPollCredentialHash: createHash("sha256")
						.update("synthetic-unused")
						.digest("hex"),
				})
				.where(eq(mailboxConnections.mailboxId, mailboxId));
		};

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
			await target.getByRole("button", { name: /Follow-up fixture —/ }).click();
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

		await expect(
			page.getByLabel("Cancel if the conversation changes", { exact: true }),
		).not.toBeChecked();
		await page
			.getByLabel("Cancel if the conversation changes", { exact: true })
			.check();
		await expect(
			page.getByText(/needs a fresh, complete conversation sync/),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Schedule follow-up", exact: true }),
		).toBeDisabled();
		await cycle();
		await page
			.getByRole("button", { name: "Refresh follow-up check", exact: true })
			.click();
		await expect(page.getByText(/Conversation checked/)).toBeVisible();
		const conversionId = randomUUID();
		await db.insert(drafts).values({
			id: conversionId,
			...scope,
			authorId: userId,
			editorId: userId,
			content: { ...content, subject: "Conversion fixture" },
		});
		const conversion = await page.context().newPage();
		await conversion.goto("/inbox");
		await conversion
			.getByRole("button", { name: "Saved drafts", exact: true })
			.click();
		await conversion
			.getByRole("button", { name: /Conversion fixture —/ })
			.click();
		await expect(
			conversion.getByLabel("Message", { exact: true }),
		).toBeEnabled();
		await conversion.getByLabel("Schedule this send", { exact: true }).check();
		await conversion
			.getByLabel("Send date and time", { exact: true })
			.fill(local);
		await conversion
			.getByLabel("Cancel if the conversation changes", { exact: true })
			.check();
		await expect(conversion.getByText(/Conversation checked/)).toBeVisible();
		await conversion
			.getByRole("button", { name: "Use as a new message", exact: true })
			.click();
		await expect(
			conversion.getByRole("button", { name: "Schedule send", exact: true }),
		).toBeEnabled();
		await expect(
			conversion.getByLabel("Cancel if the conversation changes", {
				exact: true,
			}),
		).toHaveCount(0);
		await expect(conversion.getByLabel("Message", { exact: true })).toHaveValue(
			content.body,
		);
		await expect(
			conversion.getByLabel("Send date and time", { exact: true }),
		).toHaveValue(local);
		await conversion
			.getByRole("button", { name: "Save draft", exact: true })
			.click();
		await expect
			.poll(
				async () =>
					(
						(
							await db.select().from(drafts).where(eq(drafts.id, conversionId))
						)[0].content as typeof content
					).replyToMessageId,
			)
			.toBeUndefined();
		await conversion.close();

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
				document.documentElement.style.removeProperty("--mail-safe-left");
				document.documentElement.style.removeProperty("--mail-safe-right");
				document.documentElement.style.fontSize = "200%";
			});
			await page.setViewportSize({ width: 320, height: 844 });
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
			await page.evaluate(() => (document.documentElement.style.fontSize = ""));

			await page.setViewportSize({ width: 320, height: 844 });
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await page
				.getByRole("button", { name: "Schedule follow-up", exact: true })
				.scrollIntoViewIfNeeded();
			await mkdir(resolve("../../docs/evidence/W23-conditional-followup"), {
				recursive: true,
			});
			await page.screenshot({
				path: resolve(
					`../../docs/evidence/W23-conditional-followup/composer-${theme}.png`,
				),
				fullPage: true,
			});
		}
		let lost = false;
		let lostCancellation = false;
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
			} else if (
				route.request().postDataJSON()?.kind === "cancel" &&
				!lostCancellation
			) {
				lostCancellation = true;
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
			.getByRole("button", { name: "Schedule follow-up", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Retry send confirmation" }),
		).toBeEnabled();
		await expect(
			page.getByLabel("Cancel if the conversation changes", { exact: true }),
		).toBeDisabled();
		expect(
			(await db.select().from(outbox).where(eq(outbox.id, id)))[0].state,
		).toBe("waiting");
		await page.getByRole("button", { name: "Retry send confirmation" }).click();
		await expect(
			page.getByText("Follow-up waiting", { exact: true }),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Close composer", exact: true })
			.click();
		await page.getByRole("button", { name: "Outgoing", exact: true }).click();
		await expect(
			page.getByRole("button", { name: "Cancel follow-up", exact: true }),
		).toBeVisible();
		await db.insert(mailMessages).values(message(randomUUID(), 2));
		await cycle();
		await page.reload();
		await expect(
			page.getByText(
				/Conditional follow-up: Cancelled because the conversation changed/,
			),
		).toBeVisible();
		expect(
			(await db.select().from(outbox).where(eq(outbox.id, id)))[0].state,
		).toBe("cancelled");
		await expect(
			page.getByRole("button", { name: "Cancel follow-up", exact: true }),
		).toHaveCount(0);
		const cancelledId = randomUUID();
		const baseline = (
			await db.select().from(outbox).where(eq(outbox.id, id))
		)[0];
		await db.insert(outbox).values({
			id: cancelledId,
			...scope,
			userId,
			recipient: "owned@example.test",
			subject: "Held cancellation fixture",
			body: "Synthetic",
			state: "waiting",
			scheduledAt: new Date(future),
			followupCondition: baseline.followupCondition,
			followupReason: "evidence_unavailable",
		});
		await page.reload();
		const held = page.locator("article").filter({
			has: page.getByRole("heading", {
				name: "Held cancellation fixture",
				exact: true,
			}),
		});
		await expect(
			held.getByText(/Waiting for a complete, verified mailbox sync/),
		).toBeVisible();
		await held
			.getByRole("button", { name: "Cancel follow-up", exact: true })
			.click();
		await expect(
			page.getByText(/Cancellation could not be confirmed/),
		).toBeVisible();
		await held
			.getByRole("button", { name: "Cancel follow-up", exact: true })
			.click();
		await expect(held.getByText(/cancelled before submission/)).toBeVisible();
		await expect(held.getByText(/Waiting for a complete/)).toHaveCount(0);
		expect(
			(await db.select().from(outbox).where(eq(outbox.id, cancelledId)))[0]
				.followupReason,
		).toBeNull();
	} finally {
		await page.close();
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
