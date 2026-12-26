# Dependency and license inventory

Review date: 10 November 2026. This inventory distinguishes installed direct dependencies from uninstalled
candidates. Package versions and SPDX license metadata were queried from the
public npm registry on the review date. Recheck advisories, transitive licenses,
engine requirements, and package provenance when dependencies change.

Installed packages and candidates are pinned in their owning workspace's
`package.json` and the root `package-lock.json`. TypeScript's lockfile includes
optional platform-specific compiler packages; their registry metadata also
declares Apache-2.0.

| Component | Pinned version | Registry license | Status / notes |
|---|---:|---|---|
| TypeScript | 6.0.3 | Apache-2.0 | Installed root/workspace development tool. |
| Next.js | 16.4.6 | MIT | Exact patch update required by W11's audit gate; resolves GHSA-2464-fhr4-w9xw, GHSA-p3m5-59mp-jv5r and GHSA-673q-mjm6-r5xr reported against 16.4.0. Node >=20.9 and existing React 19 peer range remain compatible. |
| React | 19.3.0 | MIT | Installed in `apps/web`. |
| React DOM | 19.3.0 | MIT | Installed in `apps/web`. |
| Drizzle ORM | 0.45.3 | Apache-2.0 | Installed database access layer in `packages/db`, shared W11 scoped-query service in `packages/domain`, and web route tests; no new external package in W11. |
| Drizzle Kit | 0.31.11 | MIT | Installed stable migration tool; nested esbuild is overridden to patched 0.25.12. CLI and migration behavior validated in W06. |
| node-postgres (`pg`) | 8.23.1 | MIT | Installed PostgreSQL driver; local runtime and migration connections validated. |
| `tsx` | 4.23.15 | MIT | Installed worker development runner. |
| esbuild | 0.28.2 | MIT | W14 exact-pinned worker build tool (also present transitively through tsx); bundles first-party TypeScript with pg/Drizzle external. Node >=18, compatible with Node 24. Install scripts remain disabled. |
| `@types/node` | 24.19.1 | MIT | Installed root Node.js type definitions. |
| `@types/react` | 19.3.0 | MIT | Installed web type definitions. |
| `@types/react-dom` | 19.3.0 | MIT | Installed web type definitions. |
| `@types/pg` | 8.15.5 | MIT | Installed database type definitions. |
| `tsx` | 4.23.15 | MIT | Installed in the web, worker, and database workspaces to run TypeScript development/test files. |
| Playwright Test | 1.63.0 | Apache-2.0 | Installed web development dependency for Chromium end-to-end checks. |
| `@axe-core/playwright` | 4.13.0 | MPL-2.0 | Installed web development dependency for automated WCAG 2.2 A/AA and accessibility best-practice checks; license applies to this test-only dependency. |
| `argon2` | 0.45.1 | MIT | Installed for Argon2id password hashing; Node-API prebuild availability and native install behavior reviewed during W09. |
| Zod | 4.6.5 | MIT | Planned boundary/schema validation library. |
| ImapFlow | 2.2.8 | MIT | Planned IMAP adapter; no mailbox connection in W05. |
| MailParser | 3.9.36 | MIT | Planned MIME parser; Node >=20 per registry metadata. |
| Nodemailer | 10.0.16 | MIT-0 | Planned SMTP adapter; manual sends remain out of scope in W05. |
| SimpleWebAuthn server | 14.0.3 | MIT | Installed in `apps/web` for WebAuthn registration/assertion verification; RP ID derives from `APP_ORIGIN`; no production host is configured. |
| SimpleWebAuthn browser | 14.0.0 | MIT | Installed in `apps/web` for feature-detected browser registration/assertion flows. |
| `sanitize-html` | 2.18.0 | MIT | Planned server-side HTML sanitizer; sanitization policy still requires security tests. |
| Lucide React | 1.53.0 | ISC | Installed in `apps/web` for the named SVG icon registry; published 8 October 2026, React 19 peer-compatible, and icon exports are checked by TypeScript. |
| Biome | 2.5.15 | MIT OR Apache-2.0 | Installed foundation linter/formatter, replacing an ESLint config whose dependency chain included a high-severity braces advisory. |
| Radix Dialog | 1.2.0 | MIT | Candidate accessible primitive; introduce only where needed. |

The exact candidate versions above are discovery snapshots, not a blanket
authorization to add all packages. Keep runtime dependencies in the workspace
that uses them; do not add a package merely because it appears here. No
OpenClaw, API-billing SDK, WhatsApp client, Redis client, analytics service, or
hosted vector database is approved.

Before adding/updating packages:

1. Check the package's supported Node range, exact license, release activity,
   advisory status, and relevant protocol/security behavior.
2. Review the complete lockfile, direct/transitive licenses, and audit output.
3. Pin exact versions and commit the lockfile; do not use floating tags or
   install scripts without review.
4. Record exceptions and accepted risk in the tracker/decision record.

W06 dependency decision: the initial workspace audit found 9 advisories in
eslint-config-next's `fast-glob`/`braces` chain and Drizzle Kit 0.31.11's
deprecated `@esbuild-kit` loader. The ESLint config was removed in favor of
Biome; TypeScript was pinned to 6.0.3; stable Drizzle Kit is retained with its
nested esbuild overridden to 0.25.12, outside the advisory's affected range.
The final `npm audit` reports 0 vulnerabilities.

Current evidence: direct dependencies are exact-pinned; W06 lint, typecheck,
production web build, worker build and shutdown, local database migrations,
runtime-role DML/DDL checks, production health endpoint, and a fresh repeatable
Docker Compose start pass. W07 lint/typecheck/build, four unit tests, one
isolated-PostgreSQL integration test, three Chromium end-to-end/accessibility
tests, and full npm audit passed locally and in GitHub Actions on W07 commit
`c2de68162987fe809600a4454fbdf55a24164170`. W08 added the pinned Lucide React
runtime dependency; its final lockfile/audit evidence is recorded by the W08
checkpoint.

W09 adds exact-pinned Argon2id password hashing and direct Drizzle query use in
the web workspace. A clean `npm ci --ignore-scripts`, `npm audit`, lint,
typecheck, unit/integration/end-to-end tests, web build, and worker build pass
locally on Node.js 24.21.0. Auth integration/browser tests use only synthetic
users and `webmail_test`; see the W09 tracker record for local validation
evidence and current checkpoint state.

### W18 lockfile review, 26 December 2026 UTC

The initial audit flagged transitive cross-spawn 7.0.6 and semver 7.8.5.
`npm audit fix --package-lock-only --ignore-scripts` selected cross-spawn
7.1.2 (MIT) and semver 7.8.6 (ISC) within existing ranges. No direct pins
changed. A clean install with scripts disabled and a new audit reported zero
known vulnerabilities.
