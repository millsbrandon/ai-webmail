import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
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

test("related messages navigate sent folders, refresh and ignore stale responses on narrow screens", async ({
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
			uidNext: 100,
			revision: 1,
		});
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "Sent",
			uidValidity: 1,
			uidNext: 100,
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
				path: i === 2 ? "Sent" : "INBOX",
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
					references:
						i === 1
							? ["Case0@Example.test"]
							: i === 2
								? ["Case1@Example.test"]
								: [],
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

		await page.setViewportSize({ width: 280, height: 820 });
		let relatedRequests = 0;
		page.on("request", (request) => {
			if (
				request.url().endsWith("/api/inbox") &&
				request.postDataJSON()?.kind === "related"
			)
				relatedRequests++;
		});
		await page.goto("/inbox");
		const related = page.locator(".mail-related");
		const root = () =>
			page
				.getByRole("button", { name: /Weekend plans and your reservation/ })
				.first();
		await root().click();
		expect(relatedRequests).toBe(0);
		const expandedAt = performance.now();
		const firstResponse = page.waitForResponse(
			(response) => response.request().postDataJSON()?.kind === "related",
		);
		await related.locator("summary").click();
		await expect(related.locator("summary")).toHaveText("Related messages (3)");
		const expandMs = performance.now() - expandedAt;
		const responseBytes = (await (await firstResponse).body()).length;
		await expect(
			related.getByRole("button", { name: /A quick question/ }),
		).toContainText("Sent");
		await related.getByRole("button", { name: /A quick question/ }).click();
		await expect(
			page.getByRole("heading", {
				name: "A quick question about the event",
				exact: true,
			}),
		).toBeVisible();
		await expect(related.locator('button[aria-current="true"]')).toContainText(
			"A quick question",
		);
		await db.insert(mailMessages).values({
			id: randomUUID(),
			organizationId,
			mailboxId,
			path: "Sent",
			uidValidity: 1,
			uid: 99,
			size: 100,
			flags: [],
			importReason: "new_arrival",
			subject: "Newest related response",
			sender: "team@example.test",
			receivedAt: new Date(),
			body: "External reply fixture",
			truncated: false,
			attachmentCount: 0,
			attachments: [],
			replyHeaders: {
				messageId: "New@Example.test",
				replyTo: [],
				to: [],
				cc: [],
				references: ["Case2@Example.test"],
			},
		});
		const refreshedAt = performance.now();
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(related.locator("summary")).toHaveText("Related messages (4)");
		const refreshMs = performance.now() - refreshedAt;
		await expect(
			related.getByRole("button", { name: /Newest related response/ }),
		).toBeVisible();
		for (const width of [280, 320, 390]) {
			await page.setViewportSize({ width, height: 820 });
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
		}
		const evidence = resolve("../../docs/evidence/W16-related");
		await mkdir(evidence, { recursive: true });
		await writeFile(
			resolve(evidence, "performance.json"),
			`${JSON.stringify(
				{
					fixture:
						"synthetic, three linked messages then one external reply; local dev server",
					collapsedRequests: 0,
					expandMs: Math.round(expandMs),
					refreshMs: Math.round(refreshMs),
					responseBytes,
				},
				null,
				2,
			)}\n`,
		);
		await page.setViewportSize({ width: 320, height: 820 });
		await page.screenshot({ path: resolve(evidence, "related-320.png") });
		await page.emulateMedia({ colorScheme: "dark" });
		await page.screenshot({ path: resolve(evidence, "related-320-dark.png") });
		expect(
			(
				await new AxeBuilder({ page })
					.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
					.analyze()
			).violations,
		).toEqual([]);
		await page.getByRole("button", { name: "Back to inbox" }).click();
		let release!: () => void, started!: () => void;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const waiting = new Promise<void>((resolve) => {
			started = resolve;
		});
		const [source] = await db
			.select({ id: mailMessages.id })
			.from(mailMessages)
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 1)),
			);
		await page.route("**/api/inbox", async (route) => {
			const data = route.request().postDataJSON();
			if (data?.kind !== "related" || data.id !== source.id)
				return route.continue();
			const response = await route.fetch();
			started();
			await held;
			await route.fulfill({ response }).catch(() => {});
		});
		await root().click();
		await waiting;
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await page.getByRole("button", { name: /Photos from Saturday/ }).click();
		await expect(related.locator("summary")).toHaveText("Related messages (1)");
		release();
		await page.unroute("**/api/inbox");
		await expect(related.locator("summary")).toHaveText("Related messages (1)");
		await page.context().setOffline(true);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText(
				"Related messages unavailable. Reconnect or refresh to try again.",
				{
					exact: true,
				},
			),
		).toBeVisible();
		await page.context().setOffline(false);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("heading", { name: "Photos from Saturday", exact: true }),
		).toHaveCount(0);
		await expect(page.locator(".mail-related")).toHaveCount(0);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
