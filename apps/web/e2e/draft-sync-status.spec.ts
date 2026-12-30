import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	draftMirrorAttempts as attempts,
	drafts,
	draftMirrorHeads as heads,
	mailboxConnections,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";
import { draftOperation } from "../lib/mailboxes/drafts";

test("draft provider status is scoped, responsive and refreshes without replacing edits", async ({
	page,
}) => {
	test.setTimeout(60000);
	const testDatabaseUrl = new URL(process.env.DATABASE_URL ?? "");
	testDatabaseUrl.pathname = "/webmail_test";
	const { db, pool } = createDatabase(testDatabaseUrl.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID(),
		draftId = randomUUID(),
		attemptId = randomUUID();
	const address = "fixture@example.test",
		raw = Buffer.from("From: fixture@example.test\r\n\r\nSynthetic\r\n"),
		contentHash = createHash("sha256").update(raw).digest("hex");
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Draft UI fixture" });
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
			address,
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId, role: "responder" });
		await db.insert(drafts).values({
			id: draftId,
			organizationId,
			mailboxId,
			authorId: userId,
			editorId: userId,
			content: {
				format: "mail-v1",
				recipient: "owned@example.test",
				subject: "Draft provider check",
				body: "Keep my draft text",
				attachments: [],
			},
		});
		await db.insert(mailboxConnections).values({
			organizationId,
			mailboxId,
			credential: "synthetic-unused",
			draftMirrorEnabled: true,
			draftMirrorPath: "Drafts",
		});
		await db.insert(heads).values({
			organizationId,
			mailboxId,
			draftId,
			path: "Drafts",
			desiredVersion: 1,
			desiredActorId: userId,
		});
		await db.insert(attempts).values({
			id: attemptId,
			organizationId,
			mailboxId,
			draftId,
			kind: "append",
			version: 1,
			actorId: userId,
			mailboxAddress: address,
			path: "Drafts",
			raw,
			size: raw.length,
			contentHash,
		});
		await db
			.update(attempts)
			.set({
				state: "submitting",
				preflight: {
					path: "Drafts",
					uidValidity: 8,
					startUidNext: 10,
					size: raw.length,
					contentHash,
				},
			})
			.where(eq(attempts.id, attemptId));
		await db
			.update(attempts)
			.set({ state: "unknown" })
			.where(eq(attempts.id, attemptId));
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
		await page
			.getByRole("button", { name: "Saved drafts", exact: true })
			.click();
		await page.getByRole("button", { name: /Draft provider check —/ }).click();
		await expect(
			page.getByText(
				"Provider copy needs review. Sending is paused; your saved draft is preserved.",
			),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Send", exact: true }),
		).toBeDisabled();
		const evidence = resolve("../../docs/evidence/W19-draft-status");
		await mkdir(evidence, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
			await expect(page.locator(".live-composer")).toHaveCSS(
				"background-color",
				theme === "dark" ? "rgb(17, 28, 46)" : "rgb(255, 255, 255)",
			);
			for (const width of [280, 320, 360, 375, 390, 414, 430, 768, 1280]) {
				await page.setViewportSize({ width, height: 820 });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
				).toBe(true);
			}
			await page.setViewportSize({ width: 320, height: 820 });
			await page.locator(".draft-sync-status").scrollIntoViewIfNeeded();
			await page.screenshot({
				path: resolve(evidence, `review-320-${theme}.png`),
			});
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
		}
		await db
			.update(attempts)
			.set({
				state: "verification_pending",
				acknowledged: {
					path: "Drafts",
					uidValidity: 8,
					uid: 10,
					size: raw.length,
					contentHash,
				},
			})
			.where(eq(attempts.id, attemptId));
		await db
			.update(attempts)
			.set({ state: "completed" })
			.where(eq(attempts.id, attemptId));
		await page.getByRole("button", { name: "Refresh sync status" }).click();
		await expect(
			page.getByText(
				"Provider copy matched this saved version at the last check.",
			),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Send", exact: true }),
		).toBeEnabled();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Keep my draft text",
		);

		await db
			.update(attempts)
			.set({ updatedAt: new Date(Date.now() - 180000) })
			.where(eq(attempts.id, attemptId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText(
				"The provider copy is due for another check. Its current state is not confirmed.",
				{ exact: true },
			),
		).toBeVisible();
		await db
			.update(heads)
			.set({
				providerCheckedAt: new Date(),
				providerCheckedAttemptId: attemptId,
				providerCheckedVersion: 1,
				providerCheckState: "unavailable",
			})
			.where(eq(heads.draftId, draftId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText(
				"The latest provider check was unavailable. Your app draft is preserved.",
				{ exact: true },
			),
		).toBeVisible();
		await db
			.update(heads)
			.set({ providerCheckedAt: new Date(), providerCheckState: "matching" })
			.where(eq(heads.draftId, draftId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText(
				"Provider copy matched this saved version at the last check.",
				{ exact: true },
			),
		).toBeVisible();
		await expect(page.getByText(/Last provider check:/)).toBeVisible();
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
			await expect(page.locator(".live-composer")).toHaveCSS(
				"background-color",
				theme === "dark" ? "rgb(17, 28, 46)" : "rgb(255, 255, 255)",
			);
			await page.setViewportSize({ width: 320, height: 820 });
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth <= innerWidth,
				),
			).toBe(true);
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await page.screenshot({
				path: resolve(
					`../../docs/evidence/W19-draft-status/observation-320-${theme}.png`,
				),
				fullPage: true,
			});
		}

		let release = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let held = false;
		await page.route("**/api/inbox", async (route) => {
			if (
				route.request().method() === "POST" &&
				route.request().postDataJSON()?.kind === "draft_sync" &&
				!held
			) {
				held = true;
				await gate;
				await route
					.fulfill({
						json: { version: 1, sync: { state: "synced", blockSend: false } },
					})
					.catch(() => {});
			} else await route.continue();
		});
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect.poll(() => held).toBe(true);
		await page
			.getByLabel("Message", { exact: true })
			.fill("My new edit stays here");
		await expect(page.getByText(/Saved · v2/)).toBeVisible();
		await expect(
			page.getByText(
				"Provider copy matched this saved version at the last check.",
			),
		).toHaveCount(0);
		release();

		await expect(
			page.getByText("Provider copy is waiting to sync."),
		).toBeVisible();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"My new edit stays here",
		);
		await db
			.update(drafts)
			.set({ leaseExpiresAt: new Date(0) })
			.where(eq(drafts.id, draftId));
		const externalToken = randomUUID();
		expect(
			(
				await draftOperation(db, { organizationId, userId }, mailboxId, {
					kind: "acquire_draft",
					leaseRevision: (
						await db.select().from(drafts).where(eq(drafts.id, draftId))
					)[0].leaseRevision,
					id: draftId,
					version: 2,
					leaseToken: externalToken,
				})
			).status,
		).toBe(200);
		const changed = await draftOperation(
			db,
			{ organizationId, userId },
			mailboxId,
			{
				kind: "save_draft",
				leaseToken: externalToken,
				id: draftId,
				version: 2,
				content: {
					format: "mail-v1",
					recipient: "owned@example.test",
					subject: "Draft provider check",
					body: "Other device saved this text",
					attachments: [],
				},
			},
		);
		expect(changed.status).toBe(200);
		expect(
			(
				await draftOperation(db, { organizationId, userId }, mailboxId, {
					kind: "release_draft",
					id: draftId,
					version: 3,
					leaseToken: externalToken,
				})
			).status,
		).toBe(200);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText(
				"Another editor changed this draft. Your edits are still here. Compare the saved version before sending.",
			),
		).toBeVisible();
		await expect(
			page.getByRole("button", { name: "Send", exact: true }),
		).toBeDisabled();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"My new edit stays here",
		);
		await page.getByRole("button", { name: "Compare saved version" }).click();
		await page
			.getByRole("button", { name: "Use saved version", exact: true })
			.click();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Other device saved this text",
		);

		// The owner recovers a later uncertain mirror without changing either copy.
		await db
			.update(organizationMemberships)
			.set({ role: "owner" })
			.where(eq(organizationMemberships.userId, userId));
		const recoveryAttempt = randomUUID();
		await db.insert(attempts).values({
			id: recoveryAttempt,
			organizationId,
			mailboxId,
			draftId,
			kind: "append",
			version: 3,
			actorId: userId,
			mailboxAddress: address,
			path: "Drafts",
			raw,
			size: raw.length,
			contentHash,
		});
		await db
			.update(attempts)
			.set({
				state: "submitting",
				preflight: {
					path: "Drafts",
					uidValidity: 8,
					startUidNext: 11,
					size: raw.length,
					contentHash,
				},
			})
			.where(eq(attempts.id, recoveryAttempt));
		await db
			.update(attempts)
			.set({ state: "unknown" })
			.where(eq(attempts.id, recoveryAttempt));
		await page.getByRole("button", { name: "Close composer" }).click();
		await expect(
			page.getByRole("button", { name: "Saved drafts", exact: true }),
		).toBeEnabled();
		await page.goto("/settings/owner");
		const recovery = page.locator("section").filter({
			has: page.getByRole("heading", {
				name: "Draft sync recovery",
				exact: true,
			}),
		});
		const stop = recovery.getByRole("button", {
			name: "Stop provider sync for this draft",
			exact: true,
		});
		await expect(stop).toBeDisabled();
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
			for (const width of [280, 320, 360, 375, 390, 414, 430, 768, 1280]) {
				await page.setViewportSize({ width, height: 820 });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
				).toBe(true);
			}
			await page.setViewportSize({ width: 320, height: 820 });
			expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
			await recovery.screenshot({
				path: resolve(
					`../../docs/evidence/W19-draft-status/recovery-320-${theme}.png`,
				),
			});
		}
		const confirm = recovery.getByRole("checkbox");
		await confirm.focus();
		await page.keyboard.press("Space");
		await expect(stop).toBeEnabled();
		await stop.click();
		await expect(
			recovery.getByText(
				"Provider sync stopped. Provider copies remain unchanged.",
				{ exact: true },
			),
		).toBeVisible();
		const [preserved] = await db
			.select()
			.from(attempts)
			.where(eq(attempts.id, recoveryAttempt));
		expect(preserved.state).toBe("unknown");
		expect(preserved.raw).toEqual(raw);
		await page.goto("/inbox");
		await page
			.getByRole("button", { name: "Saved drafts", exact: true })
			.click();
		await page.getByRole("button", { name: /Draft provider check/ }).click();
		await expect(
			page.getByText(
				"Provider sync was stopped by an owner. Provider copies remain unchanged, including after sending or discarding this app draft.",
				{ exact: true },
			),
		).toBeVisible();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Other device saved this text",
		);
		await expect(
			page.getByRole("button", { name: "Send", exact: true }),
		).toBeEnabled();
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});

test("owner explicitly selects and pauses provider draft mirroring on narrow screens", async ({
	page,
}) => {
	const testDatabaseUrl = new URL(process.env.DATABASE_URL ?? "");
	testDatabaseUrl.pathname = "/webmail_test";
	const { db, pool } = createDatabase(testDatabaseUrl.href);
	const organizationId = randomUUID(),
		mailboxId = randomUUID(),
		userId = randomUUID();
	const address = "shared-events-team@example.test";
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Owner draft fixture" });
		await db.insert(users).values({
			id: userId,
			userHandle: randomUUID(),
			email: `${userId}@example.test`,
			displayName: "Taylor Owner",
			passwordHash: "unused",
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "owner" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address,
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId, role: "manager" });
		await db
			.insert(mailboxConnections)
			.values({ organizationId, mailboxId, credential: "synthetic-unused" });
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "Provider Drafts",
			uidValidity: 8,
			uidNext: 10,
			revision: 1,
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
		await page.goto("/settings/owner");
		const section = page.locator("section").filter({
			has: page.getByRole("heading", {
				name: "Provider draft copies",
				exact: true,
			}),
		});
		const folder = section.getByRole("combobox", {
			name: `Drafts folder for ${address}`,
			exact: true,
		});
		const enabled = section.getByRole("combobox", {
			name: `Draft mirroring for ${address}`,
			exact: true,
		});
		await expect(enabled).toHaveValue("false");
		await expect(folder).toHaveValue("");
		await folder.selectOption("Provider Drafts");
		await enabled.selectOption("true");
		await section
			.getByRole("button", {
				name: `Save draft settings for ${address}`,
				exact: true,
			})
			.click();
		await expect(
			page.getByText(
				"Provider draft mirroring enabled for the selected folder.",
				{ exact: true },
			),
		).toBeVisible();
		const [setting] = await db
			.select()
			.from(mailboxConnections)
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		expect(setting.draftMirrorEnabled).toBe(true);
		expect(setting.draftMirrorPath).toBe("Provider Drafts");
		const evidence = resolve("../../docs/evidence/W19-draft-status");
		await mkdir(evidence, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
			for (const width of [280, 320, 360, 375, 390, 414, 430, 768, 1280]) {
				await page.setViewportSize({ width, height: 820 });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
				).toBe(true);
			}
			await page.setViewportSize({ width: 320, height: 820 });
			await section.scrollIntoViewIfNeeded();
			await page.screenshot({
				path: resolve(evidence, `owner-320-${theme}.png`),
			});
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
		}
		await enabled.selectOption("false");
		await section
			.getByRole("button", {
				name: `Save draft settings for ${address}`,
				exact: true,
			})
			.click();
		await expect(
			page.getByText(
				"Provider draft mirroring paused. Saved app drafts are preserved.",
				{ exact: true },
			),
		).toBeVisible();
		const [paused] = await db
			.select()
			.from(mailboxConnections)
			.where(eq(mailboxConnections.mailboxId, mailboxId));
		expect(paused.draftMirrorEnabled).toBe(false);
		expect(
			(
				await db
					.select()
					.from(attempts)
					.where(eq(attempts.mailboxId, mailboxId))
			).length,
		).toBe(0);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
