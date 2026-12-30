import { randomUUID } from "node:crypto";
import { createDatabase } from "@ai-webmail/db/client";
import {
	drafts,
	mailboxes,
	mailboxMemberships,
	mailFolders,
	mailMessages,
	organizationMemberships,
	organizations,
	outbox,
	users,
} from "@ai-webmail/db/schema";
import { validMailDraft } from "@ai-webmail/domain/mail-draft";
import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { csrfCookieName, sessionCookieName } from "../lib/auth/csrf";
import { createSession } from "../lib/auth/sessions";

test("owner dashboard, attachment download, compose and undo work on mobile", async ({
	page,
	request,
}) => {
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = "/webmail_test";
	const { db, pool } = createDatabase(url.href);
	const organizationId = randomUUID(),
		userId = randomUUID(),
		mailboxId = randomUUID(),
		messageId = randomUUID();
	try {
		await db
			.insert(organizations)
			.values({ id: organizationId, name: "Owner browser fixture" });
		await db.insert(users).values({
			id: userId,
			email: `${userId}@example.test`,
			displayName: "Owner fixture",
			passwordHash: "unused",
			userHandle: randomUUID(),
		});
		await db
			.insert(organizationMemberships)
			.values({ organizationId, userId, role: "owner" });
		await db.insert(mailboxes).values({
			id: mailboxId,
			organizationId,
			address: "mail@example.test",
			displayName: "Fixture",
		});
		await db
			.insert(mailboxMemberships)
			.values({ organizationId, mailboxId, userId, role: "manager" });
		await db.insert(mailFolders).values({
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uidNext: 2,
			revision: 1,
		});
		await db.insert(mailMessages).values({
			id: messageId,
			organizationId,
			mailboxId,
			path: "INBOX",
			uidValidity: 1,
			uid: 1,
			size: 100,
			flags: [],
			contentHash: "1".repeat(64),
			importReason: "initial_history",
			sender: "sender@example.test",
			subject: "Download fixture",
			body: "File attached",
			receivedAt: new Date(),
			truncated: false,
			attachmentCount: 1,
			attachments: [
				{
					name: "fixture.txt",
					size: 5,
					type: "text/plain",
					data: "aGVsbG8=",
				},
			],
		});
		const session = await createSession(db, userId);
		expect((await request.get("/api/owner")).status()).toBe(401);
		expect(
			(
				await request.post("/api/owner", {
					headers: { Cookie: `${sessionCookieName}=${session.sessionToken}` },
					data: { organizationId, kind: "overview" },
				})
			).status(),
		).toBe(403);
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
		await page.clock.install();
		await page.goto("/settings/owner");
		await expect(
			page.getByRole("heading", { name: "Team and mailbox access" }),
		).toBeVisible();
		await expect(page.getByText("Connection not configured.")).toBeVisible();
		await expect(
			page.getByLabel(`${userId}@example.test access to mail@example.test`),
		).toHaveValue("manager");
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/inbox");
		await page.getByRole("button", { name: /Download fixture/ }).click();
		const download = page.waitForEvent("download");
		await page.getByRole("button", { name: "fixture.txt (5 bytes)" }).click();
		expect((await download).suggestedFilename()).toBe("fixture.txt");
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await page.getByRole("button", { name: "Compose", exact: true }).click();
		await page.getByLabel("To", { exact: true }).fill("recipient@example.test");
		await page
			.getByLabel("Subject", { exact: true })
			.fill("Browser send fixture");
		await page.getByLabel("Message", { exact: true }).fill("Synthetic body");
		await page.getByLabel(/Attachments \(up to/).setInputFiles({
			name: "upload.txt",
			mimeType: "text/plain",
			buffer: Buffer.from("hello"),
		});
		await expect(page.getByText("upload.txt (5 bytes)")).toBeVisible();
		await expect(page.getByText(/Saved · v/)).toBeVisible();
		await page.getByRole("button", { name: "Close composer" }).click();
		await page.reload();
		await page
			.getByRole("button", { name: "Saved drafts", exact: true })
			.click();
		await page
			.getByRole("button", { name: /Browser send fixture — recipient/ })
			.click();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Synthetic body",
		);
		await expect(
			page.getByText("upload.txt (5 bytes)", { exact: false }),
		).toBeVisible();
		await page.context().setOffline(true);
		await page
			.getByLabel("Message", { exact: true })
			.fill("Offline draft retained");
		await page.clock.fastForward(16000);
		await expect(
			page.getByText(/Updates unavailable. Your open draft is preserved/),
		).toHaveCount(1);
		await expect(page.getByText(/Unable to save or submit/)).toBeVisible();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Offline draft retained",
		);
		await page.context().setOffline(false);
		await page.clock.resume();
		await page.getByRole("button", { name: "Save draft", exact: true }).click();
		await expect(page.getByText(/Saved · v/)).toBeVisible();
		let releaseSave = () => {};
		const heldSave = new Promise<void>((resolve) => {
			releaseSave = resolve;
		});
		await page.route("**/api/inbox", async (route) => {
			if (
				route.request().method() === "POST" &&
				route.request().postDataJSON()?.kind === "save_draft"
			)
				await heldSave;
			await route.continue();
		});
		await page
			.getByLabel("Message", { exact: true })
			.fill("Save and close snapshot");
		await page.getByRole("button", { name: "Close composer" }).click();
		await expect(page.getByLabel("Message", { exact: true })).toBeDisabled();
		releaseSave();
		await expect(
			page.getByRole("button", { name: "Saved drafts", exact: true }),
		).toBeEnabled();
		await page.unroute("**/api/inbox");
		await page
			.getByRole("button", { name: "Saved drafts", exact: true })
			.click();
		await page
			.getByRole("button", { name: /Browser send fixture — recipient/ })
			.click();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Save and close snapshot",
		);
		const collaborator = await page.context().newPage();
		await collaborator.goto("/inbox");
		await collaborator
			.getByRole("button", { name: "Saved drafts", exact: true })
			.click();
		await collaborator
			.getByRole("button", { name: /Browser send fixture — recipient/ })
			.click();
		await collaborator
			.getByLabel("Message", { exact: true })
			.fill("Collaborator version");
		await expect(collaborator.getByText(/Saved · v/)).toBeVisible();
		await collaborator.getByRole("button", { name: "Close composer" }).click();
		// Closing waits for persistence. Do not race this save against the stale editor.
		await expect(
			collaborator.getByRole("button", { name: "Saved drafts", exact: true }),
		).toBeEnabled();
		await expect
			.poll(async () => {
				const [saved] = await db
					.select()
					.from(drafts)
					.where(eq(drafts.mailboxId, mailboxId));
				return validMailDraft(saved?.content) ? saved.content.body : null;
			})
			.toBe("Collaborator version");
		await page.getByLabel("Message", { exact: true }).fill("Stale local edit");
		await expect(
			page.getByText(
				/(?:Conflict: another editor|Another editor) changed this draft/,
			),
		).toBeVisible();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Stale local edit",
		);
		await page.getByRole("button", { name: "Reload saved version" }).click();
		await expect(page.getByLabel("Message", { exact: true })).toHaveValue(
			"Collaborator version",
		);
		await collaborator.close();
		for (const status of [400, 409]) {
			await page.route("**/api/inbox", async (route) => {
				if (
					route.request().method() === "POST" &&
					route.request().postDataJSON()?.kind === "send_draft"
				)
					await route.fulfill({
						status,
						contentType: "application/json",
						body: "{}",
					});
				else await route.continue();
			});
			await page.getByRole("button", { name: "Send", exact: true }).click();
			await expect(
				page.getByText(
					status === 409
						? /Conflict: another editor/
						: /Unable to save or submit/,
				),
			).toBeVisible();
			await expect(page.getByLabel("Message", { exact: true })).toBeEnabled();
			await page.unroute("**/api/inbox");
			if (status === 409) {
				await page
					.getByRole("button", { name: "Reload saved version" })
					.click();
				await expect(page.getByText(/Saved · v/)).toBeVisible();
			}
		}

		await page.getByRole("button", { name: "Send", exact: true }).click();
		await expect(page.getByText("Queued for delivery")).toBeVisible();
		await page.getByRole("button", { name: "Close composer" }).click();
		await page.getByRole("button", { name: "Outgoing", exact: true }).click();
		await expect(
			page.getByRole("heading", { name: "Browser send fixture" }),
		).toBeVisible();
		await page.getByRole("button", { name: "Undo send" }).click();
		await expect(page.getByText("cancelled", { exact: true })).toBeVisible();
		const [sent] = await db
			.select()
			.from(outbox)
			.where(eq(outbox.mailboxId, mailboxId));
		expect(sent.attachments[0]?.data).toBe("aGVsbG8=");
		expect(sent.state).toBe("cancelled");
		await page.getByRole("button", { name: "Back to inbox" }).click();
		await page.getByRole("button", { name: "Compose", exact: true }).click();
		let finishDiscard = () => {},
			processedDiscard = () => {};
		const discardGate = new Promise<void>((resolve) => {
			finishDiscard = resolve;
		});
		const discardDone = new Promise<void>((resolve) => {
			processedDiscard = resolve;
		});
		await page.route("**/api/inbox", async (route) => {
			if (
				route.request().method() === "POST" &&
				route.request().postDataJSON()?.kind === "discard_draft"
			) {
				const response = await route.fetch();
				processedDiscard();
				await discardGate;
				await route.fulfill({ response });
			} else await route.continue();
		});
		await page
			.getByLabel("Subject", { exact: true })
			.fill("Discard while unsaved");
		page.once("dialog", (dialog) => dialog.accept());
		await page.getByRole("button", { name: "Discard draft" }).click();
		await discardDone;
		await expect(page.getByLabel("Message", { exact: true })).toBeDisabled();
		await page.clock.fastForward(1000);
		expect(
			await db.select().from(drafts).where(eq(drafts.mailboxId, mailboxId)),
		).toHaveLength(0);
		finishDiscard();
		await expect(
			page.getByRole("button", { name: "Compose", exact: true }),
		).toBeEnabled();
		await page.unroute("**/api/inbox");
		await page.getByRole("button", { name: "Compose", exact: true }).click();
		await page
			.getByLabel("Subject", { exact: true })
			.fill("Revocation fixture");
		await page.getByRole("button", { name: "Save draft", exact: true }).click();
		await expect(page.getByText(/Saved · v/)).toBeVisible();
		await db
			.update(mailboxMemberships)
			.set({ role: "viewer" })
			.where(eq(mailboxMemberships.userId, userId));
		await page.clock.fastForward(16000);
		await expect(
			page.getByRole("heading", { name: "Inbox unavailable" }),
		).toBeVisible();
		await expect(page.getByLabel("Message", { exact: true })).toHaveCount(0);

		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
		).toBe(true);
	} finally {
		await db.delete(organizations).where(eq(organizations.id, organizationId));
		await db.delete(users).where(eq(users.id, userId));
		await pool.end();
	}
});
