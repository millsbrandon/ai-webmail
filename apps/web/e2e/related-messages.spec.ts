import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	readMarks,
	users,
} from "@ai-webmail/db/schema";
import { reconcileConversations } from "@ai-webmail/domain/conversation-store";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { and, eq, sql } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("conversation reader groups copies, expands bodies, refreshes and remains accessible across narrow widths", async ({
	page,
}) => {
	test.setTimeout(120000);
	page.setDefaultTimeout(10000);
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
			subjects.map<typeof mailMessages.$inferInsert>((subject, i) => ({
				id: randomUUID(),
				organizationId,
				mailboxId,
				path: i === 2 ? "Sent" : "INBOX",
				uidValidity: 1,
				uid: i + 1,
				size: 400,
				flags: i % 2 ? ["\\seen"] : [],
				contentHash: createHash("sha256")
					.update(`${i}:${subject}`)
					.digest("hex"),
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
					addressesComplete: true,
					from: ["sender@example.test"],
					threadEvidence: {
						source: "mime",
						complete: true,
						invalid: false,
						truncated: false,
						messageId: `Case${i}@Example.test`,
						inReplyTo:
							i === 1
								? "Case0@Example.test"
								: i === 2
									? "Case1@Example.test"
									: null,
						references:
							i === 1
								? ["Case0@Example.test"]
								: i === 2
									? ["Case1@Example.test"]
									: [],
					},
					messageId: `Case${i}@Example.test`,
					replyTo: [i === 2 ? "sent-reply@example.test" : "reply@example.test"],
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
					`Message ${i} evidence.\n` +
					"Hello Taylor,\n\nYour plans are confirmed. We look forward to seeing you.\n\n" +
					"https://example.test/" +
					"long-path".repeat(80) +
					"\n<table width=4000><tr><td>Wide HTML stays inert.</td></tr></table>",
				truncated: false,
				attachmentCount: [0, 2, 3].includes(i) ? 1 : 0,
				attachments: [0, 2, 3].includes(i)
					? [
							{
								name: "Event-photos-with-a-long-descriptive-filename.txt",
								type: "text/plain",
								size: 5,
								data: i === 2 ? "d29ybGQ=" : "aGVsbG8=",
							},
						]
					: [],
			})),
		);
		const [source] = await db
			.select()
			.from(mailMessages)
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 1)),
			);
		await db
			.insert(mailMessages)
			.values({ ...source, id: randomUUID(), path: "Sent", uid: 80 });
		const sync = async () => {
			const revisions = await db
				.select({ path: mailFolders.path, revision: mailFolders.revision })
				.from(mailFolders)
				.where(eq(mailFolders.mailboxId, mailboxId));
			await reconcileConversations(
				db,
				{ organizationId, mailboxId },
				"team@example.test",
				revisions,
			);
		};
		await sync();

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
		await page.goto("/inbox");
		const timeline = page.locator(".conversation-timeline");
		const root = () =>
			page
				.getByRole("button", { name: /Weekend plans and your reservation/ })
				.first();
		const firstResponse = page.waitForResponse(
			(response) => response.request().postDataJSON()?.kind === "conversation",
		);
		const openedAt = performance.now();
		await root().click();
		await expect(
			timeline.getByRole("heading", { name: "Conversation (3)", exact: true }),
		).toBeVisible();
		const openMs = performance.now() - openedAt;
		const responseBytes = (await (await firstResponse).body()).length;
		expect(responseBytes).toBeLessThan(30000);
		await expect(timeline.locator(".conversation-current")).toContainText(
			"2 folder copies",
		);
		const sent = timeline
			.locator(".conversation-message")
			.filter({ hasText: "A quick question about the event" });
		await sent.locator("summary").first().click();
		await expect(sent.locator(".mail-message-body")).toContainText(
			"Wide HTML stays inert",
		);
		await expect(sent.locator("table")).toHaveCount(0);
		for (const name of ["Reply", "Reply all", "Forward", "Mark read"]) {
			await expect(
				page.getByRole("button", { name, exact: true }),
			).toBeDisabled();
		}
		const selectedActions = page.getByRole("group", {
			name: "Selected message actions",
		});
		await expect(selectedActions).toHaveAttribute("disabled", "");
		for (const control of await selectedActions
			.locator("button, input, select, textarea")
			.all()) {
			await expect(control).toBeDisabled();
		}
		await sent.getByText("Message recipients", { exact: true }).click();
		await expect(sent).toContainText("peer@example.test");
		const downloading = page.waitForEvent("download");
		await sent
			.getByRole("button", { name: /Event-photos-with-a-long/ })
			.click();
		const downloaded = await downloading;
		expect(await readFile((await downloaded.path()) as string, "utf8")).toBe(
			"world",
		);
		await sent
			.getByRole("button", {
				name: "Select message for reply and other actions",
			})
			.click();
		await expect(
			page.getByRole("heading", {
				name: "A quick question about the event",
				exact: true,
			}),
		).toBeVisible();
		await expect(timeline.locator(".conversation-current")).toContainText(
			"A quick question",
		);
		await expect(
			page.getByRole("button", { name: "Reply", exact: true }),
		).toBeEnabled();
		await page.getByRole("button", { name: "Reply", exact: true }).click();
		await expect(page.getByLabel("To", { exact: true })).toHaveValue(
			"sent-reply@example.test",
		);
		await expect(page.getByLabel("Message", { exact: true })).toContainText(
			"Message 2 evidence.",
		);
		await page.getByRole("button", { name: "Close composer" }).click();
		await expect(
			page.getByRole("button", { name: "Close composer" }),
		).toHaveCount(0);
		await page.getByLabel("Include attachments when forwarding").check();
		const forwarded = page.waitForResponse(
			(response) =>
				response.request().postDataJSON()?.kind === "reply_seed" &&
				response.request().postDataJSON()?.mode === "forward",
		);
		await page.getByRole("button", { name: "Forward", exact: true }).click();
		const forwardSeed = await (await forwarded).json();
		expect(forwardSeed.content.attachments[0].data).toBe("d29ybGQ=");
		await expect(page.getByLabel("Message", { exact: true })).toContainText(
			"Message 2 evidence.",
		);
		await page.getByRole("button", { name: "Close composer" }).click();
		await expect(
			page.getByRole("button", { name: "Close composer" }),
		).toHaveCount(0);
		const newId = randomUUID();
		await db.insert(mailMessages).values({
			id: newId,
			organizationId,
			mailboxId,
			path: "Sent",
			uidValidity: 1,
			uid: 99,
			size: 100,
			flags: [],
			contentHash: createHash("sha256")
				.update("new external reply")
				.digest("hex"),
			importReason: "new_arrival",
			subject: "Newest external response",
			sender: "team@example.test",
			receivedAt: new Date(),
			body: "External reply fixture",
			truncated: false,
			attachmentCount: 0,
			attachments: [],
			replyHeaders: {
				addressesComplete: true,
				messageId: "New@Example.test",
				replyTo: [],
				to: [],
				cc: [],
				references: ["Case2@Example.test"],
				threadEvidence: {
					source: "mime",
					complete: true,
					invalid: false,
					truncated: false,
					messageId: "New@Example.test",
					inReplyTo: "Case2@Example.test",
					references: ["Case2@Example.test"],
				},
			},
		});
		await db
			.update(mailFolders)
			.set({ revision: sql`${mailFolders.revision}+1` })
			.where(eq(mailFolders.mailboxId, mailboxId));
		await sync();
		const refreshedAt = performance.now();
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			timeline.getByRole("heading", { name: "Conversation (4)", exact: true }),
		).toBeVisible();
		const refreshMs = performance.now() - refreshedAt;
		const newest = timeline
			.locator(".conversation-message")
			.filter({ hasText: "Newest external response" });
		await expect(
			newest.getByText("Unread copy", { exact: true }),
		).toBeVisible();
		await db
			.insert(readMarks)
			.values({ userId, messageId: newId, unread: false });
		await timeline
			.getByRole("button", { name: "Refresh conversation" })
			.click();
		await expect(newest.getByText("Unread copy", { exact: true })).toHaveCount(
			0,
		);
		const older = timeline
			.locator(".conversation-message")
			.filter({ hasText: "Weekend plans and your reservation" });
		await older.locator("summary").first().click();
		await expect(older.locator(".mail-message-body")).toBeVisible();
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			for (const width of [
				280, 320, 360, 375, 390, 414, 430, 768, 1024, 1440,
			]) {
				await page.setViewportSize({ width, height: 820 });
				await expect
					.poll(() =>
						page.evaluate(
							() =>
								document.documentElement.scrollWidth <= innerWidth &&
								[
									...document.querySelectorAll<HTMLElement>(
										".conversation-timeline,.mail-thread-scroll",
									),
								].every(
									(element) => element.scrollWidth <= element.clientWidth + 1,
								),
						),
					)
					.toBe(true);
			}
		}
		const evidence = resolve("../../docs/evidence/W16-conversation-reader");
		await mkdir(evidence, { recursive: true });
		await writeFile(
			resolve(evidence, "performance.json"),
			`${JSON.stringify(
				{
					fixture:
						"Synthetic local development server; first thread open and one external reply refresh; single observations",
					openMs: Math.round(openMs),
					refreshMs: Math.round(refreshMs),
					responseBytes,
				},
				null,
				2,
			)}\n`,
		);
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			await page.setViewportSize({ width: 320, height: 820 });
			await timeline.scrollIntoViewIfNeeded();
			await expect
				.poll(() => page.evaluate(() => getComputedStyle(document.body).color))
				.toBe(
					colorScheme === "dark" ? "rgb(241, 245, 249)" : "rgb(15, 23, 42)",
				);
			await page.screenshot({
				path: resolve(evidence, `conversation-320-${colorScheme}.png`),
			});
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
		}
		await page.setViewportSize({ width: 320, height: 430 });
		await timeline
			.getByRole("button", { name: "Refresh conversation" })
			.focus();
		await expect(
			timeline.getByRole("button", { name: "Refresh conversation" }),
		).toBeFocused();
		const selectOlder = older.getByRole("button", {
			name: "Select message for reply and other actions",
		});
		await selectOlder.scrollIntoViewIfNeeded();
		await expect(selectOlder).toBeInViewport();
		const olderAttachment = older.getByRole("button", {
			name: /Event-photos-with-a-long/,
		});
		await olderAttachment.scrollIntoViewIfNeeded();
		await expect(olderAttachment).toBeInViewport();
		await older
			.locator(".mail-message-body")
			.evaluate((element) => element.scrollIntoView({ block: "start" }));
		await expect
			.poll(() =>
				page
					.locator(".mail-reader-toolbar")
					.evaluate((element) => element.getBoundingClientRect().bottom < 0),
			)
			.toBe(true);
		await expect(older.locator(".mail-message-body")).toBeInViewport();
		await page.screenshot({
			path: resolve(evidence, "conversation-320-short.png"),
		});
		await page.setViewportSize({ width: 844, height: 390 });
		await expect
			.poll(() =>
				page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
			)
			.toBe(true);
		await page.setViewportSize({ width: 1440, height: 900 });
		await timeline.scrollIntoViewIfNeeded();
		await page.screenshot({
			path: resolve(evidence, "conversation-desktop.png"),
		});
		await db
			.update(mailboxMemberships)
			.set({ role: "manager" })
			.where(
				and(
					eq(mailboxMemberships.userId, userId),
					eq(mailboxMemberships.mailboxId, mailboxId),
				),
			);
		await page.setViewportSize({ width: 320, height: 820 });
		await timeline
			.getByRole("button", { name: "Refresh conversation" })
			.click();
		await timeline
			.getByText("Correct conversation grouping", { exact: true })
			.click();
		const corrections = timeline.locator(".conversation-corrections");
		await corrections
			.getByLabel("Message to separate", { exact: true })
			.selectOption({
				label: "Weekend plans and your reservation · alex@example.test",
			});
		await db
			.update(mailFolders)
			.set({ revision: sql`${mailFolders.revision}+1` })
			.where(eq(mailFolders.mailboxId, mailboxId));
		await sync();
		await timeline
			.getByRole("button", { name: "Refresh conversation" })
			.click();
		await expect(
			corrections.getByLabel("Message to separate", { exact: true }),
		).toHaveValue("");
		await expect(
			corrections.getByRole("button", { name: "Apply split", exact: true }),
		).toBeDisabled();
		await corrections
			.getByLabel("Message to separate", { exact: true })
			.selectOption({
				label: "Weekend plans and your reservation · alex@example.test",
			});
		let dropCorrection = true;
		await page.route("**/api/inbox", async (route) => {
			if (
				route.request().postDataJSON()?.kind === "correct_conversation" &&
				dropCorrection
			) {
				dropCorrection = false;
				await route.fetch();
				await route.abort("failed");
				return;
			}
			await route.continue();
		});
		await corrections
			.getByRole("button", { name: "Apply split", exact: true })
			.click();
		await expect(corrections.getByRole("status")).toContainText(
			"could not be confirmed",
		);
		const pendingCorrectionUrl = page.url();
		await page.evaluate(() => window.history.back());
		await expect(
			page.getByText(/Finish or close your current edit/),
		).toBeVisible();
		await expect(page).toHaveURL(pendingCorrectionUrl);
		await timeline
			.getByRole("button", { name: "Refresh conversation" })
			.click();
		await expect(
			timeline.getByRole("heading", { name: "Conversation (3)", exact: true }),
		).toBeVisible();
		await corrections
			.getByRole("button", { name: "Retry grouping correction", exact: true })
			.click();
		await expect(
			timeline.getByRole("heading", { name: "Conversation (3)", exact: true }),
		).toBeVisible();
		await page.unroute("**/api/inbox");
		if (
			!(await corrections.evaluate(
				(element) => (element as HTMLDetailsElement).open,
			))
		)
			await timeline
				.getByText("Correct conversation grouping", { exact: true })
				.click();
		await corrections
			.getByLabel("Correction type", { exact: true })
			.selectOption("merge");
		await corrections
			.getByLabel("Find conversation by subject", { exact: true })
			.fill("Weekend plans");
		await expect(
			corrections
				.getByLabel("Destination conversation", { exact: true })
				.locator("option"),
		).toHaveCount(2);
		await corrections
			.getByLabel("Destination conversation", { exact: true })
			.selectOption({ index: 1 });
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			await corrections.scrollIntoViewIfNeeded();
			const evidenceCorrections = resolve(
				"../../docs/evidence/W16-conversation-corrections",
			);
			await mkdir(evidenceCorrections, { recursive: true });
			await page.screenshot({
				path: resolve(
					evidenceCorrections,
					`corrections-320-${colorScheme}.png`,
				),
			});
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
		}
		let dropMerge = true;
		await page.route("**/api/inbox", async (route) => {
			if (
				route.request().postDataJSON()?.kind === "correct_conversation" &&
				dropMerge
			) {
				dropMerge = false;
				await route.fetch();
				await route.abort("failed");
				return;
			}
			await route.continue();
		});
		await corrections
			.getByRole("button", { name: "Apply merge", exact: true })
			.click();
		await expect(corrections.getByRole("status")).toContainText(
			"could not be confirmed",
		);
		await timeline
			.getByRole("button", { name: "Refresh conversation" })
			.click();
		await expect(
			timeline.getByRole("heading", { name: "Conversation (4)", exact: true }),
		).toBeVisible();
		await corrections
			.getByRole("button", { name: "Retry grouping correction", exact: true })
			.click();
		await expect(corrections.getByRole("status")).toContainText("saved");
		await page.unroute("**/api/inbox");
		await expect(
			timeline.getByRole("heading", { name: "Conversation (4)", exact: true }),
		).toBeVisible();
		await expect(timeline).toContainText("Manually grouped");
		await page.getByRole("button", { name: "Back to inbox" }).click();
		let release!: () => void, started!: () => void;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const waiting = new Promise<void>((resolve) => {
			started = resolve;
		});
		await page.route("**/api/inbox", async (route) => {
			const data = route.request().postDataJSON();
			if (data?.kind !== "conversation" || data.id !== source.id)
				return route.continue();
			const response = await route.fetch();
			started();
			await held;
			await route.fulfill({ response }).catch(() => {});
		});
		await root().click();
		await waiting;
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await page
			.getByRole("button", { name: /Photos from Saturday/ })
			.first()
			.click();
		await expect(
			timeline.getByRole("heading", { name: "Conversation (1)", exact: true }),
		).toBeVisible();
		release();
		await page.unroute("**/api/inbox");
		await expect(
			timeline.getByRole("heading", { name: "Conversation (1)", exact: true }),
		).toBeVisible();
		await page.context().setOffline(true);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			timeline.getByText(/Conversation could not be refreshed/),
		).toBeVisible();
		await page.context().setOffline(false);
		await db
			.delete(mailboxMemberships)
			.where(eq(mailboxMemberships.userId, userId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("heading", { name: "Photos from Saturday", exact: true }),
		).toHaveCount(0);
		await expect(timeline).toHaveCount(0);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
