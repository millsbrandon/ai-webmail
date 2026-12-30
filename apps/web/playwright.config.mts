import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const environmentFile = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(environmentFile)) {
	process.loadEnvFile(environmentFile);
}

if (!process.env.DATABASE_URL) {
	throw new Error("DATABASE_URL must be set to run end-to-end tests.");
}

const testDatabaseUrl = new URL(process.env.DATABASE_URL);
testDatabaseUrl.pathname = "/webmail_test";

export default defineConfig({
	testDir: "./e2e",
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	retries: process.env.CI ? 1 : 0,
	workers: process.env.CI ? 1 : undefined,
	reporter: process.env.CI ? "github" : "list",
	use: {
		baseURL:
			process.env.WEBMAIL_PERFORMANCE === "1"
				? "https://localhost:3443"
				: "http://localhost:3100",
		ignoreHTTPSErrors: process.env.WEBMAIL_PERFORMANCE === "1",
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
	},
	projects: [
		{
			name: "chromium",
			use: { ...devices["Desktop Chrome"] },
		},
	],
	webServer: {
		command:
			process.env.WEBMAIL_PERFORMANCE === "1"
				? "node ../../scripts/performance-server.mjs"
				: "npm run dev -- --hostname localhost --port 3100",
		url:
			process.env.WEBMAIL_PERFORMANCE === "1"
				? "https://localhost:3443"
				: "http://localhost:3100",
		ignoreHTTPSErrors: process.env.WEBMAIL_PERFORMANCE === "1",
		env: {
			APP_ORIGIN: "http://localhost:3100",
			// Synthetic database only; no mail worker or provider runs in browser tests.
			MAIL_MOVES_ENABLED: "true",
			MAIL_DRAFTS_ENABLED: "true",
			DATABASE_URL: testDatabaseUrl.toString(),
		},
		reuseExistingServer:
			!process.env.CI && process.env.WEBMAIL_PERFORMANCE !== "1",
		timeout: 120_000,
	},
});
