import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const viewportWidths = [320, 375, 390, 768, 1024, 1280, 1440, 1920];
const axeTags = [
	"wcag2a",
	"wcag2aa",
	"wcag21a",
	"wcag21aa",
	"wcag22aa",
	"best-practice",
];

test("keeps the synthetic inbox within target widths and themes", async ({
	page,
}, testInfo) => {
	await page.goto("/mail/demo/inbox");

	await expect(
		page.getByRole("heading", { level: 1, name: "Inbox" }),
	).toBeVisible();
	await expect(
		page.getByText(
			"Development preview. All people and messages are fictional.",
		),
	).toBeVisible();
	await expect(
		page.getByText(
			"This is fictional content for the local webmail layout preview.",
		),
	).toHaveCount(0);

	for (const theme of ["light", "dark"] as const) {
		await page.emulateMedia({ colorScheme: theme });

		for (const width of viewportWidths) {
			await page.setViewportSize({ width, height: 900 });
			const dimensions = await page.evaluate(() => {
				const workspace =
					document.querySelector<HTMLElement>(".mail-workspace");
				const header = document.querySelector<HTMLElement>(".mail-header");
				const headerActions = header?.querySelector<HTMLElement>(
					".mail-header-actions",
				);
				const content = document.querySelector<HTMLElement>(".mail-content");
				return {
					clientWidth: document.documentElement.clientWidth,
					scrollWidth: document.documentElement.scrollWidth,
					background: workspace
						? getComputedStyle(workspace).backgroundColor
						: "",
					headerBottom: header?.getBoundingClientRect().bottom ?? -1,
					headerActionsBottom:
						headerActions?.getBoundingClientRect().bottom ?? -1,
					contentTop: content?.getBoundingClientRect().top ?? -1,
				};
			});

			expect(
				dimensions.scrollWidth,
				`page overflows horizontally at ${width}px in ${theme} theme`,
			).toBeLessThanOrEqual(dimensions.clientWidth);
			expect(
				dimensions.headerActionsBottom,
				`header actions overlap the content at ${width}px in ${theme} theme`,
			).toBeLessThanOrEqual(dimensions.headerBottom);
			expect(
				dimensions.contentTop,
				`mail content starts before the header ends at ${width}px in ${theme} theme`,
			).toBeGreaterThanOrEqual(dimensions.headerBottom);
			expect(dimensions.background).toBe(
				theme === "light" ? "rgb(248, 250, 252)" : "rgb(11, 18, 32)",
			);
			await page.screenshot({
				fullPage: true,
				path: testInfo.outputPath(`inbox-${theme}-${width}.png`),
			});
		}
	}

	await page.emulateMedia({ colorScheme: "light" });
	await page.setViewportSize({ width: 1440, height: 900 });
	const inboxA11y = await new AxeBuilder({ page }).withTags(axeTags).analyze();
	expect(inboxA11y.violations).toEqual([]);

	await page
		.getByRole("button", { name: "Toggle light and dark themes" })
		.click();
	await expect(page.locator(".mail-workspace")).toHaveAttribute(
		"data-theme",
		"dark",
	);
	await page
		.getByRole("button", { name: "Toggle light and dark themes" })
		.click();
	await expect(page.locator(".mail-workspace")).toHaveAttribute(
		"data-theme",
		"light",
	);
});

test("opens a thread and restores the inbox scroll position on return", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 812 });
	await page.goto("/mail/demo/inbox");

	const list = page.locator(".mail-list-scroll");
	await list.evaluate((element) => {
		element.scrollTop = element.scrollHeight;
	});
	const scrollBefore = await list.evaluate((element) => element.scrollTop);
	expect(scrollBefore).toBeGreaterThan(0);

	await page
		.getByRole("link", {
			name: "Open thread: A suggestion for the help center from Sage Murphy",
		})
		.click();
	await expect(
		page.getByRole("heading", {
			level: 1,
			name: "A suggestion for the help center",
		}),
	).toBeVisible();
	await expect(list).toBeHidden();
	await expect(
		page.getByText(
			"This is fictional content for the local webmail layout preview.",
		),
	).toBeVisible();
	await expect(
		page.getByText("From Support <support@example.invalid>"),
	).toBeVisible();

	const threadA11y = await new AxeBuilder({ page }).withTags(axeTags).analyze();
	expect(threadA11y.violations).toEqual([]);

	await page.getByRole("link", { name: "Back to inbox" }).click();
	await expect(page).toHaveURL(/\/mail\/demo\/inbox$/);
	await expect(list).toBeVisible();
	expect(await list.evaluate((element) => element.scrollTop)).toBe(
		scrollBefore,
	);

	await list.evaluate((element) => {
		element.scrollTop = 0;
	});
	await page
		.getByRole("link", {
			name: "Open thread: A quick update on the delivery from Riley Park",
		})
		.click();
	await expect(
		page.getByText("Internal note — not sent to customer"),
	).toBeVisible();
});

test("supports keyboard navigation and a focus-managed mailbox drawer", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/mail/demo/inbox");

	await page.keyboard.press("Tab");
	await expect(page.getByRole("link", { name: "Skip to inbox" })).toBeFocused();
	await expect(page.getByRole("link", { name: "Skip to inbox" })).toHaveCSS(
		"box-shadow",
		/rgb/,
	);
	await page.keyboard.press("Tab");
	await expect(
		page.getByRole("button", { name: "Open mailbox navigation" }),
	).toBeFocused();
	await page.keyboard.press("Enter");

	const dialog = page.getByRole("dialog", { name: "Mailbox navigation" });
	await expect(dialog).toBeVisible();
	await expect(page.getByRole("button", { name: "Close" })).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(dialog).not.toBeVisible();
	await expect(
		page.getByRole("button", { name: "Open mailbox navigation" }),
	).toBeFocused();
});

test("combines search, shared labels and personal read markers", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/mail/demo/inbox");
	const search = page.getByRole("searchbox");
	await search.fill("Morgan");
	await search.fill("RILEY replacement");
	const links = page.getByRole("link", { name: /Open thread:/ });
	await expect(links).toHaveCount(1);
	await links.first().click();
	await page.getByRole("button", { name: "Mark read", exact: true }).click();
	await page.getByLabel("Change shared label").selectOption("Follow up");
	await page.getByLabel("Filter by label").selectOption("Follow up");
	await page.getByRole("button", { name: "Unread", exact: true }).click();
	await expect(links).toHaveCount(0);
	await page.getByLabel("Preview read state for").selectOption("Casey");
	await expect(links).toHaveCount(1);
	await expect(links).toContainText("Follow up");
	await page.getByLabel("Change shared label").selectOption("Follow up");
	await expect(links).toHaveCount(0);
	await page.getByRole("button", { name: "Clear filters" }).click();
	await expect(links).toHaveCount(12);
	await expect(search).toHaveValue("");
});

test("moves a conversation on mobile and resets the preview on reload", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 320, height: 740 });
	await page.goto("/mail/demo/inbox");
	await page.getByRole("searchbox").fill("delivery");
	const thread = page.getByRole("link", {
		name: /Open thread: A quick update/,
	});
	await thread.click();
	await page.getByLabel("Move conversation to folder").selectOption("Archive");
	await page.screenshot({ path: info.outputPath("moved.png") });
	await page.getByRole("link", { name: "Back to inbox" }).click();
	await expect(thread).toHaveCount(0);
	await page.getByRole("button", { name: "Open mailbox navigation" }).click();
	await page.getByRole("link", { name: /Archive.*1 unread/ }).click();
	await expect(page.getByRole("heading", { name: "Archive" })).toBeVisible();
	await expect(thread).toBeVisible();
	await page.reload();
	await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
	await expect(thread).toBeVisible();
});

test("autosaves, reopens and discards a fictional draft without sending", async ({
	page,
}, info) => {
	await page.setViewportSize({ width: 320, height: 800 });
	await page.goto("/mail/demo/inbox");
	await page.getByRole("button", { name: "Compose", exact: true }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabel("To", { exact: true }).fill("riley@example.invalid");
	await dialog.getByLabel("Bcc").fill("Riley@example.invalid");
	await expect(dialog.getByRole("alert")).toContainText("more than once");
	await dialog.getByLabel("Bcc").fill("");
	await dialog.getByLabel("Subject").fill("Test draft");
	await dialog
		.getByRole("textbox", { name: "Message", exact: true })
		.fill("Hello Riley");
	await expect(dialog.getByRole("status")).toContainText("Saved");
	await dialog.getByLabel("Include signature").uncheck();
	await dialog.getByRole("button", { name: "Attach sample file" }).click();
	await dialog.getByRole("button", { name: "Save & close" }).click();
	await page.getByRole("button", { name: "Drafts (1)" }).click();
	await dialog.getByRole("button", { name: /Test draft/ }).click();
	await expect(
		dialog.getByRole("textbox", { name: "Message", exact: true }),
	).toHaveValue("Hello Riley");
	await expect(dialog.getByLabel("Include signature")).not.toBeChecked();
	await expect(
		dialog.getByRole("button", { name: /Remove sample/ }),
	).toBeVisible();
	await expect(dialog.getByRole("button", { name: /send/i })).toHaveCount(0);
	await page.screenshot({ path: info.outputPath("composer.png") });
	expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
		true,
	);
	expect(
		(await new AxeBuilder({ page }).withTags(axeTags).analyze()).violations,
	).toEqual([]);
	await dialog.getByRole("button", { name: "Discard", exact: true }).click();
	await dialog.getByRole("button", { name: "Confirm discard" }).click();
	await expect(page.getByRole("button", { name: "Drafts (0)" })).toBeVisible();
	await page.getByRole("link", { name: /Open thread: A quick update/ }).click();
	await page.getByRole("button", { name: "Reply", exact: true }).click();
	await expect(dialog.getByLabel("To", { exact: true })).toHaveValue(
		"riley@example.invalid",
	);
	await expect(dialog.getByLabel("Subject")).toHaveValue(
		"Re: A quick update on the delivery",
	);
	await expect(
		dialog.getByRole("textbox", { name: "Message", exact: true }),
	).toHaveValue("");
});
