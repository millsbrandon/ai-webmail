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
import { importInbox } from "@ai-webmail/domain/inbox-import";
import { expect, test } from "@playwright/test";
import { and, eq, inArray } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("measure production inbox and warm reader under local and throttled profiles", async ({
	page,
}) => {
	test.skip(
		process.env.WEBMAIL_PERFORMANCE !== "1",
		"Dedicated production measurement only",
	);
	test.setTimeout(180000);
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const loadUserIds: string[] = [];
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
				url: "https://localhost:3443/",
				secure: true,
			})),
		);

		const cdp = await page.context().newCDPSession(page);
		await cdp.send("Network.enable");
		const samples: object[] = [];
		for (const slow of [false, true]) {
			await cdp.send("Emulation.setCPUThrottlingRate", { rate: slow ? 4 : 1 });
			await cdp.send("Network.emulateNetworkConditions", {
				offline: false,
				latency: slow ? 150 : 0,
				downloadThroughput: slow ? 200000 : -1,
				uploadThroughput: slow ? 93750 : -1,
			});
			for (let run = 0; run < 5; run++) {
				await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
				let start = performance.now();
				await page.goto("/inbox");
				await expect(
					page.getByText(subjects[0], { exact: true }),
				).toBeVisible();
				const coldInboxMs = Math.round(performance.now() - start);
				await cdp.send("Network.setCacheDisabled", { cacheDisabled: false });
				const first = page.getByRole("button", {
					name: new RegExp(subjects[0]),
				});
				start = performance.now();
				await first.click();
				await expect(page.locator(".mail-message-body")).toContainText(
					"Hello Taylor",
				);
				const coldReaderMs = Math.round(performance.now() - start);
				await page.getByRole("button", { name: "Back to inbox" }).click();
				start = performance.now();
				await first.click();
				await expect(page.locator(".mail-message-body")).toContainText(
					"Hello Taylor",
				);
				const warmReaderMs = Math.round(performance.now() - start);
				await expect(
					page.getByText("Showing saved view. Checking for updates…"),
				).toHaveCount(0);
				const resources = await page.evaluate(() =>
					performance.getEntriesByType("resource").map((entry) => {
						const r = entry as PerformanceResourceTiming;
						return {
							kind: r.name.includes("/api/") ? "api" : r.initiatorType,
							transfer: r.transferSize,
							encoded: r.encodedBodySize,
							durationMs: Math.round(r.duration),
						};
					}),
				);
				samples.push({
					profile: slow
						? "4x CPU, 150ms latency, 1.6Mbps down"
						: "local unthrottled",
					run: run + 1,
					coldInboxMs,
					coldReaderMs,
					warmReaderMs,
					requests: resources.length,
					transferBytes: resources.reduce((n, r) => n + r.transfer, 0),
					resources,
				});
			}
		}
		await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
		await cdp.send("Network.emulateNetworkConditions", {
			offline: false,
			latency: 0,
			downloadThroughput: -1,
			uploadThroughput: -1,
		});
		const start = performance.now();
		await db
			.update(mailMessages)
			.set({ body: "Measured refresh update" })
			.where(
				and(eq(mailMessages.mailboxId, mailboxId), eq(mailMessages.uid, 1)),
			);
		await page.evaluate(() => window.dispatchEvent(new Event("focus")));
		await expect(page.locator(".mail-message-body")).toHaveText(
			"Measured refresh update",
		);
		const refreshMs = Math.round(performance.now() - start);
		const actors = [];
		for (let i = 0; i < 5; i++) {
			const id = randomUUID();
			loadUserIds.push(id);
			await db.insert(users).values({
				id,
				userHandle: randomUUID(),
				email: `${id}@example.test`,
				displayName: "Load fixture",
				passwordHash: "unused",
			});
			await db
				.insert(organizationMemberships)
				.values({ userId: id, organizationId, role: "member" });
			await db
				.insert(mailboxMemberships)
				.values({ userId: id, organizationId, mailboxId, role: "viewer" });
			actors.push(await createSession(db, id));
		}
		const [loadMessage] = await db
			.select({ id: mailMessages.id })
			.from(mailMessages)
			.where(eq(mailMessages.mailboxId, mailboxId));
		let polls = 0;
		const loadLatencies: number[] = [];
		const loadStart = performance.now();
		await Promise.all([
			(async () => {
				for (let cycle = 0; cycle < 10; cycle++) {
					await importInbox(
						db,
						{ organizationId, mailboxId },
						"team@example.test",
						async (previous) => ({
							inventory: {
								path: "INBOX",
								complete: true,
								uidValidity: 1,
								uidNext: 7,
								messages: (previous?.messages ?? []).map((message) => ({
									...message,
									flags: cycle % 2 ? ["\\Seen"] : [],
								})),
							},
							content: new Map(),
						}),
					);
					polls++;
					await new Promise((resolve) => setTimeout(resolve, 100));
				}
			})(),
			...actors.map(async (actor) => {
				for (let cycle = 0; cycle < 10; cycle++) {
					for (const query of [
						{ kind: "list" },
						{ kind: "detail", id: loadMessage.id },
					]) {
						const started = performance.now();
						const response = await page
							.context()
							.request.post("https://localhost:3443/api/inbox", {
								headers: {
									Cookie: `${sessionCookieName}=${actor.sessionToken}; ${csrfCookieName}=${actor.csrfToken}`,
									Origin: "https://localhost:3443",
									"X-CSRF-Token": actor.csrfToken,
								},
								data: { organizationId, mailboxId, ...query },
							});
						expect(response.status()).toBe(200);
						await response.body();
						loadLatencies.push(Math.round(performance.now() - started));
					}
				}
			}),
		]);
		loadLatencies.sort((a, b) => a - b);
		const load = {
			users: 5,
			requests: loadLatencies.length,
			successfulRequests: loadLatencies.length,
			syntheticReconciliationCycles: polls,
			elapsedMs: Math.round(performance.now() - loadStart),
			medianMs: loadLatencies[Math.floor(loadLatencies.length / 2)],
			p95Ms: loadLatencies[Math.ceil(loadLatencies.length * 0.95) - 1],
			maxMs: loadLatencies.at(-1),
			scope:
				"Five independent authenticated viewers, 100 list/detail requests concurrent with ten synthetic inventory reconciliations; six-message mailbox, no IMAP network or send workload.",
		};
		const evidence = resolve("../../docs/evidence/W34");
		await mkdir(evidence, { recursive: true });
		await writeFile(
			resolve(evidence, "local-performance.json"),
			`${JSON.stringify(
				{
					measuredAt: new Date().toISOString(),
					environment:
						"local production build; synthetic six-message mailbox; Chromium; no provider network",
					browser: page.context().browser()?.version(),
					node: process.version,
					platform: process.platform,
					architecture: process.arch,
					refreshMs,
					load,
					samples,
					limits:
						"Five lab samples per profile, not field Core Web Vitals, actual device performance, provider sync latency or large-mailbox capacity.",
				},
				null,
				2,
			)}\n`,
		);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(inArray(users.id, [userId, ...loadUserIds]));
		await pool.end();
	}
});
