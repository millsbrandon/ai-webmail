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
	outbox,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("reply and forward preserve reviewed drafts, threading and explicit attachments on mobile", async ({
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
		const photo = () =>
			page.getByRole("button", { name: /Photos from Saturday/ });
		await photo().click();
		let releaseSeed!: () => void;
		let seedRequested!: () => void;
		const seedHeld = new Promise<void>((resolve) => {
			releaseSeed = resolve;
		});
		const seedStarted = new Promise<void>((resolve) => {
			seedRequested = resolve;
		});
		await page.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind !== "reply_seed")
				return route.continue();
			const response = await route.fetch();
			seedRequested();
			await seedHeld;
			await route.fulfill({ response }).catch(() => {});
		});
		await page.getByRole("button", { name: "Reply", exact: true }).click();
		await seedStarted;
		await page.getByRole("button", { name: "Back to inbox" }).click();
		releaseSeed();
		await expect(photo()).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Compose", exact: true }),
		).toBeEnabled();
		await page.unroute("**/api/inbox");
		await page.waitForTimeout(1200);
		await expect(
			page.getByRole("button", { name: "Close composer" }),
		).toHaveCount(0);
		await photo().click();
		await page.getByRole("button", { name: "Reply all", exact: true }).click();
		await expect(page.getByLabel("To", { exact: true })).toHaveValue(
			"reply@example.test, peer@example.test",
		);
		await expect(page.getByLabel("Subject", { exact: true })).toHaveValue(
			"Re: Photos from Saturday",
		);
		await expect(page.getByLabel("Message", { exact: true })).toContainText(
			"Original message",
		);
		await expect(page.getByLabel("Cc", { exact: true })).toHaveValue(
			"copy@example.test",
		);
		await page.getByLabel("Bcc", { exact: true }).fill("hidden@example.test");
		await page
			.getByLabel("Message", { exact: true })
			.fill("Human reviewed reply");
		await page.getByRole("button", { name: "Save draft", exact: true }).click();
		await expect(page.getByText(/Saved · v/)).toBeVisible();
		const evidence = resolve("../../docs/evidence/W19-recipients");
		await mkdir(evidence, { recursive: true });
		await page.locator(".live-composer form").evaluate((form) => {
			form.scrollTop = 0;
		});
		await expect(page.getByLabel("To", { exact: true })).toBeInViewport();
		await page.screenshot({ path: resolve(evidence, "reply-320.png") });
		expect(
			(
				await new AxeBuilder({ page })
					.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
					.analyze()
			).violations,
		).toEqual([]);
		await page.getByRole("button", { name: "Close composer" }).click();
		await expect(
			page.getByRole("button", { name: "Close composer" }),
		).toHaveCount(0);
		if (await page.getByRole("button", { name: "Back to inbox" }).isVisible())
			await page.getByRole("button", { name: "Back to inbox" }).click();
		await page
			.getByRole("button", { name: "Saved drafts", exact: true })
			.click();
		await page
			.getByRole("button", { name: /Re: Photos from Saturday/ })
			.click();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Human reviewed reply",
		);
		await expect(page.getByLabel("Cc", { exact: true })).toHaveValue(
			"copy@example.test",
		);
		await expect(page.getByLabel("Bcc", { exact: true })).toHaveValue(
			"hidden@example.test",
		);
		await page.getByRole("button", { name: "Send", exact: true }).click();
		await expect(page.getByText("Queued for delivery")).toBeVisible();
		const [queued] = await db
			.select()
			.from(outbox)
			.where(eq(outbox.mailboxId, mailboxId));
		expect(queued.replyHeaders).toEqual({
			inReplyTo: "Case3@Example.test",
			references: ["Earlier@Example.test", "Case3@Example.test"],
		});
		expect(queued.body).toBe("Human reviewed reply");
		expect(queued.recipient).toBe("reply@example.test, peer@example.test");
		expect(queued.cc).toBe("copy@example.test");
		expect(queued.bcc).toBe("hidden@example.test");
		await page.getByRole("button", { name: "Close composer" }).click();
		await expect(
			page.getByRole("button", { name: "Close composer" }),
		).toHaveCount(0);
		if (await page.getByRole("button", { name: "Back to inbox" }).isVisible())
			await page.getByRole("button", { name: "Back to inbox" }).click();
		await page.getByRole("button", { name: "Outgoing", exact: true }).click();
		await db
			.update(outbox)
			.set({
				state: "partially_sent",
				deliveryResult: {
					accepted: [
						"reply@example.test",
						"peer@example.test",
						"copy@example.test",
					],
					rejected: ["hidden@example.test"],
					sentCopySaved: false,
				},
			})
			.where(eq(outbox.id, queued.id));
		await page.reload();
		await expect(
			page.getByRole("heading", { name: "Outgoing messages", exact: true }),
		).toBeVisible();
		await expect(
			page.getByText("Rejected by provider: hidden@example.test", {
				exact: true,
			}),
		).toBeVisible();
		await expect(page.getByText(/No automatic retry/)).toBeVisible();
		await expect(page.getByRole("button", { name: "Undo send" })).toHaveCount(
			0,
		);
		await db
			.update(outbox)
			.set({ state: "queued", deliveryResult: null })
			.where(eq(outbox.id, queued.id));
		await page.reload();
		await expect(
			page.getByRole("heading", { name: "Outgoing messages", exact: true }),
		).toBeVisible();
		await page.getByRole("button", { name: "Undo send" }).click();
		await expect(page.getByText("cancelled", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await photo().click();
		await page.getByRole("button", { name: "Forward", exact: true }).click();
		await expect(page.getByLabel("To", { exact: true })).toHaveValue("");
		await expect(page.getByLabel("Subject", { exact: true })).toHaveValue(
			"Fwd: Photos from Saturday",
		);
		await expect(
			page.getByRole("button", { name: /Remove Event-photos/ }),
		).toBeVisible();
		await page.getByLabel("To", { exact: true }).fill("forward@example.test");
		await page.getByRole("button", { name: "Save draft", exact: true }).click();
		await expect(page.getByText(/Saved · v/)).toBeVisible();
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
		await page.screenshot({ path: resolve(evidence, "forward-320.png") });
		page.once("dialog", (dialog) => dialog.accept());
		await page
			.getByRole("button", { name: "Discard draft", exact: true })
			.click();
		await page.getByLabel("Include attachments when forwarding").uncheck();
		await page.getByRole("button", { name: "Forward", exact: true }).click();
		await expect(
			page.getByRole("button", { name: /Remove Event-photos/ }),
		).toHaveCount(0);
		await expect(
			page.getByText("Original attachments were not included.", {
				exact: true,
			}),
		).toBeVisible();
		page.once("dialog", (dialog) => dialog.accept());
		await page
			.getByRole("button", { name: "Discard draft", exact: true })
			.click();
		await page.getByLabel("Include attachments when forwarding").check();
		await db
			.update(mailMessages)
			.set({
				attachmentCount: 21,
				attachments: Array.from({ length: 21 }, () => ({
					name: "fixture.txt",
					type: "text/plain",
					size: 5,
					data: "aGVsbG8=",
				})),
			})
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 4)),
			);
		await page.getByRole("button", { name: "Forward", exact: true }).click();
		await expect(
			page.getByText(
				"These attachments exceed the sending limit. Forward without attachments or download and select smaller files.",
				{ exact: true },
			),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Forward", exact: true }),
		).toBeEnabled();
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
