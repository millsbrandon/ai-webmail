import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createDatabase } from "@ai-webmail/db/client";
import {
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	mailMoves,
	moveRecoveries,
	organizationMemberships,
	organizations,
	users,
} from "@ai-webmail/db/schema";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("owner reviews recovery evidence and retries the exact request without provider mutation", async ({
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
			.values({ organizationId, userId, role: "owner" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "team@example.test",
			displayName: "Team",
		});
		await db.insert(mailboxMemberships).values({
			organizationId,
			userId,
			mailboxId,
			role: "responder",
			delete: true,
		});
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

		const destination = `Archive/${"long-folder".repeat(10)}`;
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: destination,
			uidValidity: 2,
			uidNext: 10,
			revision: 1,
		});
		const [source] = await db
			.select()
			.from(mailMessages)
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 4)),
			);
		const candidateId = randomUUID(),
			moveId = randomUUID();
		await db.insert(mailMessages).values({
			...source,
			id: candidateId,
			path: destination,
			uid: 9,
			uidValidity: 2,
		});
		await db.insert(mailMoves).values({
			id: moveId,
			organizationId,
			mailboxId,
			actorId: userId,
			messageId: source.id,
			source: "INBOX",
			destination,
			uid: 4,
			uidValidity: 1,
			state: "unknown",
			destinationUidValidity: 2,
			destinationStartUidNext: 9,
			sourceContentHash: source.contentHash,
			sourceSize: source.size,
		});
		await page.setViewportSize({ width: 320, height: 820 });
		await page.goto("/inbox");
		await page.getByRole("button", { name: /Photos from Saturday/ }).click();
		await page
			.getByRole("button", { name: "Move / status", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Review move recovery", exact: true })
			.click();
		const select = page.getByLabel("Matching destination copy", {
			exact: true,
		});
		await select.selectOption(candidateId);
		await expect(
			page.getByRole("button", { name: "Back to inbox" }),
		).toBeDisabled();
		await page
			.getByRole("button", { name: "Cancel selection", exact: true })
			.click();
		await expect(select).toHaveValue("");
		await select.selectOption(candidateId);
		const evidence = resolve("../../docs/evidence/W18-move-recovery");
		await mkdir(evidence, { recursive: true });
		for (const theme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme: theme });
			await page.evaluate(async () => {
				await Promise.all(
					document.getAnimations().map((a) => a.finished.catch(() => {})),
				);
			});
			for (const width of [280, 320, 360, 375, 390, 414, 430, 768, 1280]) {
				await page.setViewportSize({ width, height: 820 });
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth <= innerWidth,
					),
				).toBe(true);
			}
			await page.setViewportSize({ width: 320, height: 820 });
			await select.scrollIntoViewIfNeeded();
			await page.screenshot({
				path: resolve(evidence, `recovery-320-${theme}.png`),
			});
			expect(
				(
					await new AxeBuilder({ page })
						.withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
						.analyze()
				).violations,
			).toEqual([]);
		}
		let lost = false;
		const submitted: string[] = [];
		await page.route("**/api/inbox", async (route) => {
			if (route.request().postDataJSON()?.kind === "recover_move") {
				submitted.push(route.request().postData() ?? "");
				if (!lost) {
					lost = true;
					await route.fetch();
					await route.abort("failed");
					return;
				}
			}
			await route.continue();
		});
		page.once("dialog", (dialog) => dialog.accept());
		await page
			.getByRole("button", { name: "Verify selected copy", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Retry move confirmation" }),
		).toBeVisible();
		await expect(select).toBeDisabled();
		await page.getByRole("button", { name: "Retry move confirmation" }).click();
		await expect(
			page.getByRole("button", { name: "Review move recovery", exact: true }),
		).toBeDisabled();
		expect(submitted.length).toBe(2);
		expect(submitted[0]).toBe(submitted[1]);
		const checks = await db
			.select()
			.from(moveRecoveries)
			.where(eq(moveRecoveries.moveId, moveId));
		expect(checks.length).toBe(1);
		expect(checks[0].candidateId).toBe(candidateId);
		await db
			.update(moveRecoveries)
			.set({
				state: "blocked",
				reason:
					"The original copy still exists. Review both folders; no copy was removed.",
			})
			.where(eq(moveRecoveries.id, checks[0].id));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByText(/Recovery blocked: The original copy still exists/),
		).toBeVisible();
		await page
			.getByRole("button", { name: "Review move recovery", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Verify original remains", exact: true })
			.click();
		await expect(
			page.getByRole("button", { name: "Review move recovery", exact: true }),
		).toBeDisabled();
		await db
			.update(organizationMemberships)
			.set({ role: "member" })
			.where(eq(organizationMemberships.organizationId, organizationId));
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(
			page.getByRole("button", { name: "Review move recovery", exact: true }),
		).toHaveCount(0);
		expect(
			(
				await db
					.select()
					.from(mailMessages)
					.where(eq(mailMessages.id, source.id))
			)[0].path,
		).toBe("INBOX");
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
