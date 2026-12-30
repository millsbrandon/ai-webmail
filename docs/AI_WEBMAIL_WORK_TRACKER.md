# AI Webmail — Gated Work Tracker
Version 1.0 • 7 October 2026

Companion: AI_WEBMAIL_DESIGN_PLAYBOOK.md. Product: standalone open-source codebase; NO OpenClaw runtime.

## Current truth
The deployed public test preview includes personal login, owner controls,
explicit mailbox grants, encrypted provider credentials, bounded folder sync,
shared saved drafts, manual sending, Sent reconciliation and attachments. Live owned-mailbox delivery
and byte-exact attachment download passed after the sender-domain SPF correction.
Conversation aggregation, per-message recipients/attachments and manager split/merge
are now deployed and qualified on the owned mailbox. Unified authorized conversation
views, scoped search/counts, bookmarkable routes and safe sign-in return are live.
See the dated evidence below; older gate descriptions are historical and do not
override the explicitly authorized test deployment.

**15 / 40 tasks** have full recorded completion: W01, W05–W09, W11–W12,
W14, W16–W20 and W23. Partial implementations are not full task completion. Physical
passkey/device qualification, complete mail workflows, recovery/load evidence
and release acceptance remain open. AI and WhatsApp remain disabled under their
feasibility gates. W15 folder synchronization is in review; W19 manual composer/provider mirroring is complete under its recorded scope; W16 conversation storage/presentation and manual corrections are qualified; W18 unified views and bookmarkable navigation are qualified; W20 internal activity/assignment is qualified; W23 scheduling/follow-up safety is qualified; W24 awaits actual owner/two-mailbox review; W25 disconnected synthetic knowledge foundation is the sole active task; W33 mobile-first qualification is in review; W34 freshness and performance is in review; W35 recovery qualification is in review; W20 internal activity and assignment is qualified; W18 labels, folder moves, provider flags, unified counts/routes and sign-in return are qualified with their recorded bounds.

Documentation deliverables: design playbook and this tracker authored; document checks are separate from implementation progress.

## Mandatory work protocol
States: todo → in_progress → review → done; or blocked. Only one task in_progress. Dependencies follow listed order unless a recorded decision explicitly allows independent work. Operate autonomously: do not wait for routine owner check-ins, preference questions with a clear safe default, or ceremonial approval. The implementer may technically review and record a phase gate once all written criteria and evidence are satisfied. This does not replace approvals required for live customer data, external sends, paid services, production changes/deployment, or AI/WhatsApp enablement. Blocked tasks remain blocked; continue other permitted work. Optional features can be deferred only by named scope decision, remain tracked, and must be disabled in release. Never cross a security/send gate just to keep busy.

Before task: confirm dependencies, owner, acceptance IDs, branch/commit and test plan. After: record changed files, test commands/results, evidence paths, risks, rollback and reviewer. No evidence means not done. Capture actual completion counts, not estimates. Update this file with each meaningful transition and keep a commit history.

## G0 — Design and feasibility
Entry: No feature implementation until baseline reviewed.
Gate status: EXITED FOR FOUNDATION WORK WITH EXPLICIT BLOCKERS. Reviewer/date: owner direction, 7 October 2026.

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W01 | Approve baseline/name/license; bootstrap dedicated local and GitHub repository | done | Approved GitHub owner/name/license; sanitized docs baseline committed and pushed; remote SHA verified | A01–A15 |
| W02 | Prove supported subscription route without paid fallback | blocked | Official terms/auth flow documented; test request and quota-stop behavior evidenced | A13 |
| W03 | Assess WhatsApp group route and privacy | blocked | Supported route, fees and risks documented; blocked if zero-cost path unproved | A14 |
| W04 | Confirm mailbox/provider, users, sources and retention | blocked | Endpoint/folder sheet, membership matrix and approved FAQ list signed off | A01,A02 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G1 — Repository and environment
Entry: G0 baseline approved; unresolved integrations stay disabled.
Gate status: EXITED FOR G2 LOCAL IMPLEMENTATION ONLY. Technical reviewer/date: Copilot technical evidence review under D012, 8 October 2026. W05–W08 are done; W08 local checks and both GitHub Actions workflows passed on `d1c3976b32b31ee9e120778c3a4ca429705b3af3`. No production users, credentials, mailboxes, or external services are enabled by this transition.

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W05 | Add code structure, threat model, dependency/license inventory to bootstrapped repo | done | Pinned lockfile, secret scan, architecture decision record; task branch pushed | A01 |
| W06 | Set up web/worker/database skeleton and migrations | done | Repeatable local start; least-privileged DB roles; isolated test DB | A04 |
| W07 | Set up tests and CI | done | Typecheck, lint, unit/integration/e2e/accessibility checks run | A01–A15 |
| W08 | Implement design tokens and component gallery | done | All states, both themes, icon registry, contrast report | A10 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G2 — Authentication and isolation
Entry: G1 verified.
Gate status: FULL DEVICE QUALIFICATION REMAINS OPEN. The November D012–D016 foundation review is historical. Later explicit owner authorization provisioned the password-authenticated owned-mailbox test deployment. W09/W11/W12 are complete; W10 still lacks complete physical-device passkey and recovery-destination qualification. Public deployment does not establish that missing evidence or authorize customer-mail access.

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W09 | Implement invite-only users and password auth | done | Hash/cooldown/session/CSRF tests; invitation expiry/replay; no enumeration | A03 |
| W10 | Implement passkeys and recovery | blocked | Real-device passkey evidence, challenge replay/origin tests, recovery drill | A03 |
| W11 | Implement mailbox memberships and capability service | done | Owner/A/B fixture passes direct API and object access tests | A01,A02 |
| W12 | Implement session revocation and audit | done | Immediate disabled-user rejection, privileged reauth, attributable events | A01,A07 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G3 — Mail storage and code-only sync
Entry: G2 security gate reviewed before real mailbox connection.
Gate status: OWNED TEST MAILBOX CONNECTED; BROADER ACCEPTANCE OPEN. D016–D020
were disconnected foundation reviews. Later owner authorization and the dated
W39 deployment evidence supersede their no-provider restriction only for the
owned test mailbox. Encrypted credentials, folder inventory, bounded history
import, subsequent sync, SMTP/Sent reconciliation and attachment round trips
are live. Owned provider Drafts mirroring is qualified; complete threading and
broader mailbox qualification remain open. Customer-mail access is not implied.

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W13 | Build mailbox connection wizard and folder mapping | review | Owner connection controls, encrypted credential storage and owned-provider verification deployed; broader W04 configuration and physical-device qualification remain open | A05 |
| W14 | Implement durable queue/scheduler and leases | done | 120 empty cycles, restarts, retries and no AI requests; synthetic-only independent work under D017 | A04 |
| W15 | Implement incremental import and reconciliation | review | Bounded folder/body/metadata import and live owned-mailbox round trips pass; synthetic UID/reset/history checks recorded below. Full move and large-mailbox qualification remain open | A05,A15 |
| W16 | Implement MIME/thread/attachment storage | done | Scoped logical identities, conservative reference grouping, retained history, paged reader, recipients/attachments and audited manager split/merge are reviewed, deployed and owned-mailbox qualified; incomplete/conflicting evidence stays explicit | A01,A05 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G4 — Responsive webmail and drafts
Entry: G3 data fixtures pass.
Gate status: LIVE MANUAL WORKFLOWS IN REVIEW. W17 fixture presentation was accepted under D021. Later mobile, freshness and recipient evidence extends the live preview; physical-device qualification and remaining search/activity workflows are still open. W19 manual draft collaboration and provider mirroring are qualified.

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W17 | Build responsive shell/list/thread navigation | done | Eight target viewport widths in both themes; no overflow/header overlap; thread back/scroll, keyboard focus and axe pass | A10 |
| W18 | Build search, labels, folders and per-user read state | done | Scoped search/read marks, shared labels, move/recovery, stars, canonical/unified routes/counts and sign-in return reviewed, deployed and owned-mailbox qualified; URL restoration and live-page limits recorded below | A01,A02 |
| W19 | Build composer and draft version/sync | done | Versioned shared drafts, recipient groups/attachments, provider mirroring/recovery, editing reservations, comparison and blur saving deployed; owned public qualification and independent review recorded below. Gated AI approvals remain under W21/W27 | A07,A15 |
| W20 | Build internal notes, attribution and assignment | done | Scoped attributed notes, versioned per-message assignment, idempotent retries and retained API history tested; owned HTTPS note/assignment/filter/quote-exclusion round trip qualified | A02,A07 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G5 — Sending safety
Entry: G4 complete; outbound only to owned test addresses.
Gate status: MANUAL OWNED-MAILBOX DELIVERY VERIFIED; FULL WORKFLOW ACCEPTANCE OPEN. W21–W22 have deployed idempotent sends, undo-before-submit, SMTP/Sent reconciliation and byte-exact attachment round trips. PR37 adds partial-recipient delivery reporting. Schedule/follow-up and gated automated-send acceptance remain open.

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W21 | Implement reviewed send intents and outbox | review | Atomic idempotency, fixed From, stale/revoked approval rejection | A02,A06,A07 |
| W22 | Implement SMTP and Sent reconciliation | review | Accepted/unknown/failure states; no blind retry after ambiguous acceptance | A06,A15 |
| W23 | Implement schedule, undo and follow-up cancellation | done | Undo only before SMTP; replies cancel queued follow-ups | A06,A07 |
| W24 | Owner reviews working shared inbox flow | blocked | Real owned-recipient send, both mailbox identity/permission scenarios | A01,A02,A15 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G6 — Knowledge and AI assistance
Entry: G5 complete; G0 subscription proof mandatory for real AI.
Gate status: DISCONNECTED SYNTHETIC W25 ONLY under D022 below. G5 exit and real AI feasibility remain open; no live ingestion/model activation is authorized.

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W25 | Build approved FAQ/template ingestion and scoped retrieval | in_progress | SSRF prevention, freshness, source permissions and current-policy precedence | A08 |
| W26 | Implement AI adapter and bounded jobs | todo | Quota/auth stop, escaped structured output, manual mail unaffected | A08,A13 |
| W27 | Build draft/summary/rewrite/source review UI | todo | Sources/diff/uncertainty visible; edits invalidate approval | A07,A08 |
| W28 | Evaluate customer/privacy/prompt-injection fixtures | todo | Document factual accuracy failures; no unsupported auto-send | A08 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G7 — Rules and notifications
Entry: G6 complete; external automation requires owner review.
Gate status: NOT STARTED. Reviewer/date: —

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W29 | Build spam rules, templates and rule dry-run | todo | Rule order, spam exclusion and loop tests | A09 |
| W30 | Build controlled acknowledgement modes | todo | Off default, caps/exclusions/kill switch and owner-approved copy | A09 |
| W31 | Build notifications adapter and review permissions | todo | Group-to-mailbox audience mapping; link-only if membership unverified | A01,A14 |
| W32 | Integrate and test WhatsApp only if feasibility passed | todo | No paid dependency; verified recipient/approver/version; otherwise BLOCKED | A14 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G8 — Hardening and release qualification
Entry: Core features tested; unresolved features explicitly out of release.
Gate status: NOT STARTED. Reviewer/date: —

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W33 | Run full browser/device/accessibility matrix | review | Actual versioned device results, contrast and overlap checks | A03,A10 |
| W34 | Profile cold load and resource/load behavior | review | Five-run production reports and 5-user load while polling | A11 |
| W35 | Security review and backup restore drill | review | Authorization suite, secret scan, safe HTML, clean restore evidence | A01,A08,A12 |
| W36 | Owner acceptance and release checklist | todo | All launch-critical gates passed; deferred/blocked scope explicitly accepted | A01–A15 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## G9 — Deployment and cutover
Entry: G8 owner sign-off; no unapproved package or paid service changes.
Gate status: Closed for cutover. D027–D028 cover preservation and isolated staging. G8 acceptance remains open.

| ID | Task | Status | Required completion evidence | Acceptance |
|---|---|---|---|---|
| W37 | Inspect and archive FreeScout and server config | review | D027 preflight verified. Refresh archive and reconcile jobs at actual cutover | A12 |
| W38 | Stage least-privileged app and dark-launch sync | review | D028 private HTTPS and synthetic login passed. Provider parity, resource testing and acceptance outstanding | A04,A11 |
| W39 | Cut over hostname with rollback ready | review | nginx test, login, sync, owned-recipient send, pending sends reconciled | A02,A06,A15 |
| W40 | Verify operations then retire obsolete FreeScout components | todo | Operational report, restore path, no unrelated services removed | A12 |

Exit: task evidence reviewed; failures resolved or explicitly blocking. Gate signature and release impact recorded before next phase.

## GitHub checkpoint requirement
Implementation is in VS Code with GitHub Copilot. Follow playbook §14 GitHub protocol. Commit and push each coherent tested change and at session end. Main stays releasable; task branches/PRs carry work. Record remote URL, branch, commit SHA, tests and push verification. Secrets, real mail and private server handoff never enter Git. No auto-deploy on push. Repository creation occurs in W01; W05 expands it.

## Task evidence record template
- Task ID / status / owner:
- Start / review / completion date:
- Requirement and acceptance IDs:
- Dependency/gate checked:
- Changed files / migration / commit:
- Tests: exact commands, result, environment, skipped tests and reason:
- Evidence paths: screenshots, logs with secrets removed, measurements:
- Permission/privacy/cost consequences:
- Rollback steps:
- Reviewer and sign-off:
- GitHub remote / pushed branch / remote SHA / PR / push verification:
- Next permitted task:

## Test evidence register
A01–A15: **NOT RUN**. See playbook §13 for full definitions. Store results under docs/evidence/<task-id>/<date>/; synthetic customer data only in public repo. Private live test evidence stays outside published source with sanitized summary.

## Decision register
D001: Standalone code, not OpenClaw — user direction confirmed.
D002: Source may be open-source, private deployment/data — user direction confirmed; license pending.
D003: Shared inbox membership and internal per-person attribution — required; in first release, not deferred.
D004: Poll every minute in code, no AI empty checks — required.
D005: No additional spend/paid fallback — required, integration gates enforce.
D006: Next.js + PostgreSQL + bounded worker — proposed baseline; host performance proof pending.
D007: Official WhatsApp Groups API requires an Official Business Account and uses per-message pricing; no guaranteed zero-cost route to the existing private group has been proven. Keep integration disabled unless owner later approves a verified, in-budget route.
D008: Codex documentation describes subscription-authenticated use in Codex products and SDK/app integration for coding tasks; it does not prove this self-hosted email-drafting use is eligible or that this account can use it. Do not use API billing or an unsupported client; AI remains disabled pending explicit proof.
D009: Shared provider Seen versus per-user unread — app keeps per-user read cursors.
D010: SMTP ambiguity — delivery_unknown, no blind resend; do not promise exactly once.
D011: Owner approved the repository baseline and requested implementation start. Proceed with repository/environment groundwork while AI, WhatsApp, live mailbox access, and deployment remain blocked pending their specific gates.
D012: On 8 October 2026 the owner directed autonomous progress without waiting for routine owner sign-off. Continue local, reversible work and make documented technical phase reviews when evidence satisfies the written criteria. This does not waive live-data, external-send, paid-service, production/deployment, AI, WhatsApp, or other explicitly stated safety gates.
D013: G1 technical exit authorizes local G2 implementation only; it does not enable production authentication or user invitations. W09 remains invite-only and synthetic in development. No public self-registration, live invitations, or deployment is in scope.
D014: On 10 November 2026, following the owner's renewed direction to continue autonomous work, technical review permits W11 synthetic authorization implementation independently of W10's unavailable physical-device/recovery evidence. W10 is blocked, not complete; no device result is inferred. W11 depends on the verified W09 session contract, not physical authenticators. Only W11 is in progress. This supersedes the earlier W10 handoff's blanket sequencing restriction, not A03 or the G2 exit gate; real mailbox connections, production provisioning and all external safety gates remain blocked.
D015: W11 local and CI acceptance evidence is verified on 10 November 2026; proceed to W12 synthetic session-revocation/audit work using W09/W11 contracts independently of W10's physical-device blocker. No G2 exit or production enablement is implied. Only one implementation task is active at a time; W10 remains blocked.
D016: On 10 November 2026 W12's synthetic scope passed local checks and both Linux CI runs at `38983ddfc0ff6c969c86a6f8d3d80590cc3c7378`. W12 is complete, but technical review cannot exit G2 without W10's required physical-device/recovery evidence. W13 is blocked on that security gate and W04's unconfirmed provider/folder configuration and isolated owned-test scope. D014/D015 permitted only the independent W11/W12 tasks; they do not waive the next phase's entry requirements. No routine owner sign-off is requested or awaited, and no integration, live-data, external-send or production gate is bypassed.
D017: Following the owner's renewed direction to continue on 10 November 2026, proceed with W14's independent PostgreSQL queue/scheduler infrastructure using synthetic fixtures only. W14 depends on the verified database/mailbox identity contracts, not provider access or the remaining physical-device matrix. Only a synthetic empty-poll processor may run; no provider credentials, network mail, AI, notifications or sending are enabled. This narrow local exception supersedes D016's blanket G3 implementation restriction, not G2 exit or W13's connection gate. The supplied test-mailbox scope and verified public provider settings are acknowledged privately; W04's production inventory/retention and remaining W10 evidence are not inferred complete. Only W14 is in progress.
D018: On 10 November 2026 the owner requested continued autonomous work. W14 is verified; W13 may now implement an owner-scoped disconnected setup preview with synthetic folder fixtures and .test addresses. No provider settings/credentials are accepted, no DNS/TLS/mail connection is attempted, and no mailbox/job is persisted. This permits development of validation, mapping and accessible navigation without waiving D016's real-connection/G2 gate. W13 stays blocked overall until its connection/TLS/credential and owned-test requirements are satisfied. Only this W13 local preparation is active; do not mark the entire task done for a preview.
D019: With D018's preview verified, continue only W15's pure fixture reconciliation core under the owner's autonomous-development direction. Its input contract is complete, bounded, decoded folder inventories scoped to one organization/mailbox; its output is a proposed metadata delta, not database writes or provider commands. Test UIDVALIDITY replacement, stable UID identity independent of Message-ID, flags/removals, cautious move hints and sticky historical suppression. This preparation does not require the absent provider adapter; it must not be wired to the scheduler, exposed by an API, fetch mail, store customer content, or produce AI/notification/send jobs. Full W15 remains blocked on W13/provider contracts and transactional persistence/restart evidence. No phase gate is exited, and W16 is not started. Only this local W15 preparation is active.
D020: On 11 November 2026, following the owner's instruction to continue autonomously, permit only W16's isolated synthetic MIME parsing, cautious mailbox-local thread assignment, and pure attachment filename/header/download-authorization helpers. Use bounded synthetic messages and the pinned PostalMime parser; do not connect to a provider, persist message/attachment content, expose routes, fetch attachments, sanitize/render HTML, or enqueue downstream jobs. This preparation does not exit G2/G3 or authorize real mailbox access. Full W16 remains blocked pending W13/G2 provider authorization and durable mailbox-scoped storage/download routes. At the time, only this local synthetic preparation was active.
D021: On 11 November 2026, after CI run [43044454978](https://github.com/millsbrandon/ai-webmail/actions/runs/43044454978) passed W15/W16 synthetic fixture suites, allow W17's next-tracker-item presentation work using clearly labelled fictional `.invalid` data only. Keep the route unavailable in production; do not add database/API/provider access, persistence, real-mailbox authorization bypass, sending, AI, notifications, or downstream jobs. This satisfies G4's G3-data-fixture entry for local UI preparation only; it does not mark W16 complete, exit G2/G3, or authorize real mailbox access or release. Only W17 is active.

## W02/W03 independent feasibility research — 7 October 2026

Research was done from official public documentation while W01 remote setup was in progress. It does not complete either task: no live account eligibility, owner acceptance, integration test, or cost authorization has been obtained.

- Local evidence checkpoint: branch `docs/W02-W03-feasibility`; latest verified push before this tracker update: `71c5f21c69fbd6ca8a348b9747d4e821d6650e9c`.

### W02 — ChatGPT/Codex subscription route

- Status: **blocked**. Official Codex documentation describes ChatGPT subscription sign-in for Codex desktop, CLI, and IDE surfaces, and a Codex SDK for integrating Codex into applications for coding tasks. It does not establish that this private webmail app may use subscription access for customer-email drafting or that the owner’s specific plan/account is eligible.
- The same documentation identifies API-key use as standard usage-based billing. That is not an allowed fallback. No account credentials, tokens, cookies, or private session data were accessed.
- Required next evidence: an owner-authorized, official route explicitly suitable for this application and plan, plus a bounded test request and demonstrated quota/auth stop. Without that evidence, AI stays disabled and manual email remains available.
- Sources: [Codex authentication](https://developers.openai.com/codex/auth/); [Codex SDK](https://developers.openai.com/codex/sdk/).

### W03 — WhatsApp group route

- Status: **blocked**. Meta documents a Groups API for businesses with an Official Business Account (OBA); groups are invite-only, the documented maximum is 8 participants, and WhatsApp Business App phone numbers are not eligible. This documents an official group feature, but does not prove access to the owner’s existing private group.
- Meta prices the Groups API per delivered billable message per recipient. Some messages can be free during an open group customer-service window, but that is conditional and does not establish a guaranteed zero-cost notification path. No OBA status or billing eligibility was inspected, and no spend is authorized.
- Keep WhatsApp disabled unless the owner verifies eligibility, confirms the target group/audience, and explicitly approves any unavoidable costs and risks. Do not substitute an unofficial linked-device client.
- Sources: [Meta Groups API](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups); [Groups API pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/pricing); [WhatsApp Business Platform pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing).

### W04 — mailbox and policy configuration

- Status: **blocked**. The handoff does not supply confirmed provider endpoints/folders, mailbox credentials, the actual staff list and access matrix, approved FAQ sources, or retention/recovery destinations. Example mailbox addresses and example colleague access are requirements, not verified configuration.
- Do not read FreeScout mail or extract credentials to fill these gaps. Use synthetic fixtures until the owner provides task-specific configuration and approves any live-mail scope.

## W01 repository bootstrap checkpoint — 7 October 2026

- Status: **done**; owner approved beginning implementation on 7 October 2026. Local bootstrap, first public push, and remote SHA verification are complete.
- Approved destination: `millsbrandon/ai-webmail`; project name: AI Webmail; license: AGPL-3.0-only.
- Local baseline: standalone Git repository on `main`; sanitized design documents, license, README, `.gitignore`, `AGENTS.md`, and `.github/copilot-instructions.md`. Baseline commit `d5db2add8e20a013bb08ca172b24a607b79f5f3a` is pushed to `origin/main`; `git ls-remote` verified the exact SHA.
- Validation: `git diff --check` passed. Gitleaks 8.30.1 scanned all local Git history (`gitleaks git --no-banner --redact --log-opts='--all' .`) with no leaks found. The targeted scan also found no private business domain, server IPs, private key path, private-key header, GitHub token pattern, or AWS access-key pattern. No application tests apply; no application code exists.
- Privacy/cost: synthetic/public examples only; no credentials, customer mail, private deployment inventory, or paid services added. AI and WhatsApp remain blocked pending eligibility and cost proof.
- Rollback: no remote or live-system changes have occurred; any correction should be made as a normal follow-up commit.
- GitHub: public repository `https://github.com/millsbrandon/ai-webmail`; `main` remote SHA verified as `d5db2add8e20a013bb08ca172b24a607b79f5f3a`. Review PR [#1](https://github.com/millsbrandon/ai-webmail/pull/1) is open and unmerged. Feasibility branch SHA `71c5f21c69fbd6ca8a348b9747d4e821d6650e9c` was verified against the remote before this tracker update.
- G0 exit decision: proceed with foundation work only; W02–W04 remain explicitly blocked. No AI/WhatsApp integration, real mailbox access, customer mail, or deployment is authorized by this decision.
- Next permitted task: W05, branch `feat/W05-security-structure`, based on the open W01 review PR.

## W05 foundation checkpoint — 7 October 2026

- Status: **done**; repository foundation only. No mail UI, mailbox connection, authentication endpoint, worker, AI, WhatsApp, or deployment has been implemented.
- Branch: `feat/W05-security-structure`, stacked on W01 review branch `docs/W02-W03-feasibility`; PR [#2](https://github.com/millsbrandon/ai-webmail/pull/2) is open and unmerged.
- Changed: Node 24/npm pin, exact-pinned TypeScript development tool and lockfile; repository structure, initial threat model, dependency/license inventory, ADR-0001; persistent contributor/Copilot validation guidance and README links.
- Tests/checks: official Node.js 24.21.0 ARM64 archive SHA-256 verified against Node.js `SHASUMS256.txt`; `npm ci --ignore-scripts` passed; `npm exec -- tsc --version` reported 7.0.2; `npm audit` reported 0 vulnerabilities; `git diff --cached --check` passed. Gitleaks 8.30.1 scanned 7 commits of all Git history and the staged W05 changes; no leaks found.
- Dependency scope: only TypeScript is currently installed. Other listed versions are public-registry candidate snapshots, not installed or security-approved; full license/advisory review is required when they enter W06/W07 manifests. Native install scripts remain disabled until separately reviewed.
- Privacy/cost: no live mail, provider credentials, customer data, private server inventory, external AI, WhatsApp, or paid service used.
- Rollback: revert only this task branch's commits; no migrations, external services, deployment, or server changes exist.
- Commit / PR / remote SHA: W05 foundation commit `01e7dfab90c47ee5e99acbf03d1f1d158c6e2b8f` is pushed on `feat/W05-security-structure`; the branch is tracked at `origin`. PR [#2](https://github.com/millsbrandon/ai-webmail/pull/2) is open and unmerged; GitHub PR head follows the branch.
- Next task: W06 web/worker/database skeleton and migrations, now active on `feat/W06-monorepo-foundation`. W02–W04 remain blocked and optional integrations remain disabled.

## W06 foundation checkpoint — 7 October 2026

- Status: **done**. Core web, worker, and database skeletons are implemented and repeatable local Compose startup and database-role acceptance checks pass.
- Branch: `feat/W06-monorepo-foundation`, based on W05 branch `feat/W05-security-structure`. Commit `df7c5376f084e32d847ccd61750afc588de32063` contains the foundation; final Compose evidence commit is `c23ecff641e4f45ea206ff52caf79ab00b67e002`. Stacked PR [#3](https://github.com/millsbrandon/ai-webmail/pull/3) is open and unmerged; GitHub's head SHA matches the final W06 commit.
- Changed: pinned npm workspaces for Next.js/React, worker, and Drizzle/PostgreSQL; local-only environment templates; loopback-only PostgreSQL Compose definition and separate migrator/runtime roles; app-schema migration and isolated `webmail_test`; database health endpoint; no-mailbox-connected landing page; graceful idle worker; development instructions; dependency inventory and tracker.
- Validation: Node.js 24.21.0; clean `npm ci --ignore-scripts` passed; `npm run lint` passed; `npm run typecheck` passed for web/worker/database; `npm run build` passed; `npm run worker:build` passed; `npm audit` reported 0 vulnerabilities; `npm run db:generate` reported no schema changes after migration generation. Installed the Docker CLI 29.8.2, Compose v2 5.6.0, and Colima 0.10.3; started an Apple Virtualization Framework runtime without restarting the computer and registered Homebrew's Compose plugin in the Docker CLI's existing user configuration. `docker compose --env-file .env.compose config --quiet` passed. A fresh `docker compose --env-file .env.compose up -d --wait` pulled PostgreSQL 18.6, initialized successfully, and passed its health check. The initialization script created both non-superuser roles, two migrator-owned databases, and runtime CONNECT without database CREATE. `npm run db:migrate` applied to both databases; runtime-role probes verified SELECT/INSERT/DELETE and denied DDL in both. `docker compose down` followed by `up -d --wait` recreated a healthy container while preserving both migrated schemas and the named volume. The production server started on loopback and `/api/health` returned HTTP 200 `{"status":"ok"}`; server and worker stopped after checks.
- Dependency/license evidence: direct packages are exact-pinned; installed package SPDX metadata was checked against npm registry. Stable Drizzle ORM/Kit versions were retained; nested esbuild is patched to 0.25.12. Full `npm audit` is clean.
- Privacy/cost: only synthetic/local setup was exercised; no live mail, customer data, credentials, external AI, WhatsApp, paid service, or deployment was used. Generated local `.env*` files remain ignored and must not be committed.
- Secret scan: Gitleaks scanned all 11 reachable commits and the staged W06 changes; no leaks found.
- Acceptance: repeatable local start, least-privileged runtime role, and isolated test database are verified. W07 test and CI work may proceed on its own task branch. Leave W02–W04 blocked and keep live mailbox, AI, and WhatsApp integrations disabled.

## W07 test and CI checkpoint — 7 October 2026

- Status: **done**. Work was limited to automated local tests and free GitHub Actions checks; no application feature or external-service integration was authorized.
- Branch: `feat/W07-tests-ci`, based on completed W06 commit `c23ecff641e4f45ea206ff52caf79ab00b67e002`; implementation commit `1bba8aef2ad246fc8353eb36cb620b651e26548b`, followed by tracker/handoff commit `c2de68162987fe809600a4454fbdf55a24164170`. Stacked PR [#4](https://github.com/millsbrandon/ai-webmail/pull/4) is open and unmerged. Both latest push and pull-request checks passed on `c2de68162987fe809600a4454fbdf55a24164170`; remote branch SHA was verified. Acceptance IDs A01–A15.
- Plan: add unit tests for database configuration and health-route error/configuration behavior, a PostgreSQL-backed integration test using the isolated test database, Chromium end-to-end and axe accessibility checks, and a read-only GitHub Actions workflow that starts the documented Compose database with ephemeral credentials.
- Changed: Node test-runner checks for database schema/connection configuration and health-route missing/unavailable/healthy behavior; Playwright Chromium tests for the disconnected landing page, health endpoint, and axe WCAG 2.2 A/AA/accessibility best-practice violations; root test scripts; read-only GitHub Actions workflow with fresh Compose provisioning and ephemeral credentials; local verification instructions and exact test-tool license/version inventory. The Next workspace launcher now consistently loads the repository-level environment file.
- Validation: clean `npm ci --ignore-scripts` passed; `npm run lint` passed; `npm run typecheck` passed across workspaces; `npm run test` passed (4 unit, 1 isolated-PostgreSQL integration, 3 Chromium e2e/accessibility tests); axe reported zero violations; `npm run build` and `npm run worker:build` passed; `npm audit` reported 0 vulnerabilities. The CI workflow YAML parses. Gitleaks scanned all 16 reachable commits and staged changes with no findings. GitHub Actions push run [#37680423547](https://github.com/millsbrandon/ai-webmail/actions/runs/37680423547) and pull-request run [#37680429451](https://github.com/millsbrandon/ai-webmail/actions/runs/37680429451) both completed successfully on `c2de68162987fe809600a4454fbdf55a24164170`; PR #4 head and the verified remote branch SHA matched that commit. This resolves the earlier paused Chromium-install check.
- Privacy/cost: tests use only the disposable local Compose databases and synthetic settings; CI uses short-lived generated credentials and no paid services. No live mailbox, AI, WhatsApp, or production credentials.
- Rollback: revert only the W07 branch changes; CI does not deploy or modify external services.
- Handoff: Docker/Colima remain installed and running. This project's PostgreSQL service has been stopped with `docker compose --env-file .env.compose down`; its named volume is retained and port 5432 was verified free. W02–W04 remain blocked; do not connect live mail or enable AI/WhatsApp.

## W08 design tokens and component gallery checkpoint — 8 October 2026

- Status: **done**. Owner: project implementation. Acceptance: A10.
- Dependency/gate: W07 and W08 are complete with passing local and CI evidence. G1 was technically reviewed and exited for local G2 implementation under D012; this does not authorize production authentication, live users, or external services.
- Branch: `feat/W08-design-system`, based on verified W07 branch head `c2de68162987fe809600a4454fbdf55a24164170`; implementation commit `417e7552d210e99a8659359796596f095c30d055`; tracker evidence commit `39db9d6b87c3d9ab1d774598b07d50b3f315c551`. Stacked PR [#5](https://github.com/millsbrandon/ai-webmail/pull/5) targets W07 PR #4, is open and unmerged, and the branch remote SHA was verified. Do not merge earlier stacked PRs as a shortcut.
- Changed: replaced page-level color literals with semantic theme, spacing, radius, and focus tokens; added a responsive `/design-system` page with light and dark component examples for default/hover/focus/selected/disabled/loading/error/empty/offline/permission-revoked/stale states; added a typed, named Lucide SVG icon registry pinned to 1.53.0; linked the gallery from the foundation landing page; added CSS-token contrast tests and [the W08 contrast report](./evidence/W08/2026-10-08/contrast-report.md); extended browser tests for gallery accessibility, keyboard focus, and target viewport widths; documented the gallery, updated the dependency/license inventory, and added the Lucide package/lock entry.
- Validation: Node.js 24.21.0 and exact npm 11.16.0. `npm ci --ignore-scripts` passed with 0 vulnerabilities; `npm run lint` and `npm run typecheck` passed; `npm run test` passed (5 unit, 1 isolated-PostgreSQL integration, 5 Chromium end-to-end/accessibility tests); axe reported zero violations on the gallery and landing page; browser page-overflow checks passed at 320, 375, 390, 768, 1024, 1280, 1440, and 1920 CSS pixels; the unit contrast test verified 23 token pairs per theme (minimum text 6.20:1 light / 7.76:1 dark, control boundary 4.55:1 / 6.66:1, focus 6.41:1 / 9.47:1); `npm run build` and `npm run worker:build` passed; `npm audit` reported 0 vulnerabilities. The rendered gallery was visually reviewed. `git diff --check` passed and Gitleaks found no leaks in 18 reachable commits or staged changes. The local PostgreSQL service was stopped without deleting its named volume; port 5432 is free.
- GitHub: push run [#37763722420](https://github.com/millsbrandon/ai-webmail/actions/runs/37763722420) and PR run [#37763727783](https://github.com/millsbrandon/ai-webmail/actions/runs/37763727783) both passed on tracker commit `39db9d6b87c3d9ab1d774598b07d50b3f315c551`; `gh pr view` and `git ls-remote` verified the open PR head and exact remote SHA. PR #5 remains unmerged. G1 technical exit for local G2 work is recorded; deployed authentication remains disabled.
- Privacy/cost: static synthetic examples only. No mailbox data, provider access, AI/WhatsApp service, paid dependency, or deployment.
- Rollback: revert only W08 commits on its task branch; no database or external-service changes are planned.
- Reviewer/gate: implementation, documentation, acceptance evidence, and CI are complete for W08. PR #5 remains open and unmerged for ordinary GitHub review. G1 technical exit for local G2 implementation is recorded above; W02–W04 and all external integration gates remain unchanged.

## W09 invite-only password authentication checkpoint — 8 October 2026

- Status: **done**. Owner: project implementation. Acceptance: W09 password-auth scope under A03; passkeys/recovery continue in W10.
- Dependency/gate: G1 technical evidence review is complete under D012 for local G2 implementation only. This does not authorize deployed authentication, live users/invitations, live mail, or any external integration. G2 remains active on W10; W11–W12 are not started.
- Branch: `feat/W09-password-auth`, based on verified W08 branch head `d1c3976b32b31ee9e120778c3a4ca429705b3af3`; implementation commit `118ef85e3b7f63dc0510e971115a2d2172effef8`.
- Scope: invite-only account model, local invitation issuance/consumption for synthetic development, Argon2id password hashing, generic login failures, minimum-length/byte limits and a local common-password denylist, account cooldown, opaque server-side sessions, CSRF/origin protections, secure cookie behavior, and revocation/logout tests. Trusted-source rate limiting remains a pre-public-exposure hardening gate because the proxy trust boundary is not configured. No public signup or deployed invite dispatch.
- Changed: auth tables and migration; Argon2id password policy and hashing; single-use, expiring invitations; generic login failures and account cooldown; opaque server sessions with idle/absolute expiry and revocation; exact-origin/CSRF checks, Secure `__Host-` cookies and bounded JSON bodies; login/invitation pages; local test-database migration command; synthetic integration and browser tests. CSRF bootstrap requests are deduplicated and reuse an existing valid cookie so React Strict Mode and repeated reads cannot desynchronize the double-submit value.
- Validation: Node.js 24.21.0 and npm 11.16.0. `npm ci --ignore-scripts` passed with 0 vulnerabilities and the bundled Argon2 prebuild loaded; `npm run db:generate` reported no schema changes; `npm run db:migrate:test` applied migrations to `webmail_test` and succeeded when repeated; a negative-path check confirmed that the migration helper refuses the primary `webmail` database. The CI workflow YAML parsed. `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run worker:build`, and `npm audit` passed. `npm run test` passed 9 unit tests, 6 PostgreSQL integration tests, and 6 Chromium end-to-end/accessibility tests. axe reported zero violations on invitation and login pages. `git diff --cached --check` passed; Gitleaks staged and full-history scans found no leaks (24 commits). Full staged source/schema/config/docs diff reviewed.
- Limitations/gates: the denylist is a short local set of common phrases, not a comprehensive breached-password corpus. Source/IP rate limiting is not implemented because no trusted proxy address contract exists; add and verify that control before public exposure. Public invitation issuance/delivery, passkeys/recovery (W10), mailbox memberships (W11), and administrative revocation/audit (W12) are not implemented. Authentication is local synthetic-development only.
- Privacy/cost: synthetic users and `webmail_test` only; no live staff list, production provisioning, external invitation delivery, mailbox, or paid service. Secrets stay in ignored local environment files.
- Rollback: revert only W09 task-branch commits; do not remove database volumes or touch production services.
- GitHub: commit `118ef85e3b7f63dc0510e971115a2d2172effef8` was pushed and remote SHA verified. Stacked PR [#6](https://github.com/millsbrandon/ai-webmail/pull/6) targets `feat/W08-design-system`, remains open/unmerged, and both push and PR CI runs passed ([37767103349](https://github.com/millsbrandon/ai-webmail/actions/runs/37767103349), [37767121657](https://github.com/millsbrandon/ai-webmail/actions/runs/37767121657)). This tracker handoff is a follow-up evidence-only checkpoint.
- Next permitted task: W10 passkeys and recovery on `feat/W10-passkeys-recovery`, stacked on the W09 checkpoint. W02–W04 remain blocked; no deployment or live-user onboarding.

## W10 passkeys and recovery implementation checkpoint — 8 October 2026

- Status: **blocked** as of 10 November 2026. Local implementation and synthetic verification are complete. The hands-on localhost passkey/recovery drill below now passes on one device; the full required platform matrix and production recovery preparation remain unverified. Acceptance: A03.
- Dependency/gate: stacked on the verified W09 branch head `5a9b502d2954a28bab7b878b7d716be9be34a43f`; G2 remains active. This work enables no live accounts, external invitation delivery, mailbox, production hostname, mail, or external integration.
- Scope: session-bound passkey registration and removal, discoverable passkey login, one-use short-lived challenge enforcement, exact-origin/RP-ID and user-handle checks, authenticator counter protection, recent-authentication gating, one-time hashed recovery codes and recovery login, with password login retained as fallback. Private authentication GET routes are dynamic and `no-store`.
- Changed: WebAuthn challenge/credential and recovery-code schema plus migration/backfill; server verification and route handlers; passkey/recovery UI and virtual-authenticator browser coverage; password-fallback and logout synchronization tests; local origin/device-test documentation, threat model, dependency inventory, and design-playbook acceptance notes.
- Validation: Node.js 24.21.0, npm 11.16.0. `npm ci --ignore-scripts` completed earlier in this task with no install scripts; `npm audit` found 0 vulnerabilities. `npm run lint`, `npm run typecheck`, and aggregate `npm run test` passed; tests reported 13 unit, 8 isolated-PostgreSQL integration, and 9 Chromium end-to-end tests passed. Browser coverage includes a virtual WebAuthn registration/sign-in/removal journey and one-use recovery flow, not physical-device support. `npm run build` and `npm run worker:build` passed; `npm run db:generate` reported no schema changes; `npm run db:migrate:test` passed. An isolated synthetic pre-W10 database migration/backfill and runtime-role permission check also passed; no production database was accessed. Full staged diff reviewed; `git diff --cached --check` passed; Gitleaks found no leaks in 26 reachable commits or staged content.
- Limits / remaining evidence: the original implementation checkpoint used virtual authenticators only; the later hands-on drill below supplies one real-device result, not the required iOS/macOS, Android and Windows compatibility matrix. Browser/OS versions and authenticator type were not captured, so no particular platform coverage is inferred from a credential label. Production owner recovery preparation, final production hostname/RP-ID selection, and trusted-source/IP rate limiting remain prerequisites before public exposure. Source/IP limiting is intentionally not claimed as complete without a configured trusted-proxy contract.
- Privacy/cost: synthetic users and isolated test database only; no customer mail, production identity, credential, external service, paid service, or deployment used.
- Rollback: revert only W10 task-branch commits; preserve local database volumes and do not touch production services.
- GitHub checkpoint: commit `7d9a60de81e55e52b3e175b4fa7e356f8ac508ae` is pushed on `feat/W10-passkeys-recovery`; `git ls-remote` matched the exact SHA. Stacked PR [#7](https://github.com/millsbrandon/ai-webmail/pull/7) targets W09 PR #6 and is open/unmerged. Both push and PR CI runs passed ([37770625312](https://github.com/millsbrandon/ai-webmail/actions/runs/37770625312), [37770652185](https://github.com/millsbrandon/ai-webmail/actions/runs/37770652185)).
- Checkpoint state at 8 October: implementation, local checks, scans, remote SHA, and CI are verified. On 10 November W10 moved to blocked for physical-device/recovery-preparation evidence; D014 permits independent synthetic W11 work without claiming W10 or G2 complete.

## W11 mailbox memberships and capabilities — 10 November 2026

- Status: **done**. Owner/reviewer: project implementation / Copilot technical evidence review. Acceptance: W11 synthetic A01/A02 isolation scope only; future mail/search/download/send surfaces remain separate tasks.
- Branch: `feat/W11-mailbox-capabilities`, based on verified W10 checkpoint `552c5fc39512da3ddf496ea9c1d102f558892e7b` (PR #7 remains open/unmerged with passing CI).
- Plan: organization and explicit mailbox memberships with composite tenant constraints; shared deny-by-default role/capability service; session-authenticated, scoped metadata list/detail routes; synthetic Owner/A/B, administrator-without-content, cross-organization and revoked/disabled-member tests.
- Safety: no mailbox connection, credentials, content, invitation delivery, real identities, or deployment. W10's evidence remains blocked; G2 has not exited. An existing untracked duplicate login source is not part of this task and will not be staged or modified.
- Changed: four organization/mailbox tables with role/status checks, uniqueness and composite tenant foreign keys; new `packages/domain` capability/scoped-query service; authenticated no-store metadata list/detail routes; role/flag unit tests, Owner/A/B service/handler integration tests, and an actual HTTP isolation/revocation test. No content permission bypass for organization owners or administrators; no public grant API before audited privileged operations.
- Validation prerequisite: `npm audit` identified newly disclosed critical advisories in the existing Next.js 16.4.0 pin (GHSA-2464-fhr4-w9xw, GHSA-p3m5-59mp-jv5r, GHSA-673q-mjm6-r5xr). Updated only the exact Next.js patch pin to 16.4.6 and its locked packages; registry engines/peers remain compatible. No floating upgrade or install scripts used. This is necessary for the required audit/CI gate.
- Local evidence: Node.js 24.21.0 / exact cached npm 11.16.0. `npm install --package-lock-only --ignore-scripts` and `npm ci --ignore-scripts` passed; `npm audit` reports 0 vulnerabilities. `npm run lint`, `npm run typecheck`, `npm run test:unit` (16 tests), `npm run test:integration` (14 tests), `npm run test:e2e` (10 tests), `npm run build`, and `npm run worker:build` passed. `npm run db:migrate` and `npm run db:migrate:test` passed on local-only databases; `npm run db:generate` reports no schema changes. The compiler initially encountered duplicate generated Next declaration caches; only eight named duplicate ignored cache files were removed, leaving the untracked login source untouched. All later typechecks/builds pass.
- Migration review: the composite mailbox identity is a table-level UNIQUE constraint so it exists before membership foreign keys are added. Fresh W11 application and repeat generation succeeded; foreign-key tests require PostgreSQL 23503 and duplicate membership tests require 23505.
- Checkpoint review: complete code/schema/lockfile/documentation diff reviewed; `git diff --cached --check` passed; `gitleaks git --no-banner --redact --log-opts='--all'` scanned 28 reachable commits with no leaks; `gitleaks protect --staged --no-banner --redact` found no leaks. The unrelated untracked login duplicate is excluded.
- Limits: scoped metadata and policy only; no message objects, sending, streams, search, attachments, AI or membership administration UI is claimed complete. Future surfaces must apply the same tenant/mailbox/capability scope before fetching their own objects. Runtime grants are a service trust boundary, not database row-level security.
- Rollback: revert W11 task commits and disable its read routes; preserve local volumes and do not remove shared database tables or production data as a shortcut.
- GitHub: implementation `c927c9d46fbf98543c9bee0732984c091536f003` pushed with exact remote SHA verified. Stacked PR [#8](https://github.com/millsbrandon/ai-webmail/pull/8) targets W10 PR #7 and remains open/unmerged. Push/PR CI passed ([42904759489](https://github.com/millsbrandon/ai-webmail/actions/runs/42904759489), [42904785779](https://github.com/millsbrandon/ai-webmail/actions/runs/42904785779)). Next permitted local task: W12 under D015.

## W12 session revocation and audit — 10 November 2026

- Status: **done** under D015/D016 after diff review, local validation, secret scans, verified push and both Linux CI runs. Branch `feat/W12-session-audit` starts from W11 evidence checkpoint `766ac0818d1130e14fef1cb53434bdda87f9ccd0`, pushed with exact remote SHA verified.
- Plan: private session list and recent-auth revocation; owner-scoped non-owner account disable with session invalidation; transactional, attributable audit records with runtime-role append-only grants; UI and synthetic tests. Multi-organization account disabling and owner-account recovery remain deliberately unavailable rather than granting one organization control over another.
- Safety: local synthetic data only. No queue/send, real accounts, mailbox connection, external mail, deployment, AI or WhatsApp enablement. W10/G2 remain blocked on their existing evidence gates.
- Changed: session method/device-label fields (legacy method backfilled as unknown), append-only runtime audit migration, atomic audited session lifecycle, self-session list/individual/all-other revocation routes and UI, owner-only scoped non-owner account disable, and audit/final recent-session checks for passkey/recovery mutations. Successful recovery-code sign-in now revokes older sessions, as required by the design.
- Local evidence: Node.js 24.21.0 / npm 11.16.0. `npm run db:migrate`, `npm run db:migrate:test`, and `npm run db:generate` passed (no schema drift). `npm run lint`, `npm run typecheck`, `npm run test:unit` (17 tests), `npm run test:integration` (22 tests), `npm run test:e2e` (11 tests), `npm run build`, `npm run worker:build`, and `npm audit` passed (0 vulnerabilities). Browser session settings have zero automated axe violations and no horizontal page overflow at 320, 375, 390, 768, 1024, 1280, 1440 and 1920 pixels.
- Regression evidence: tests prove session ownership/no token disclosure, exact origin/CSRF/recent-auth rejection, individual/all-other revocation preserving the caller, owner/admin/tenant boundaries, concurrent login/disable serialization, rollback of session plus audit, and audit runtime UPDATE/DELETE denial plus TRUNCATE privilege absence. Browser tests were updated to select exact Sign out actions and wait for completed list refresh rather than the transient busy-disabled button; the final suite passes.
- Checkpoint review: full W12 source/schema/test/documentation diff reviewed. Final `npm run lint`, `npm run typecheck`, aggregate `npm run test` (17 unit, 22 integration, 11 browser/HTTP), `npm run db:generate` (no drift), and `npm audit` (0 vulnerabilities) passed after the responsive assertions. `git diff --cached --check` passed; `gitleaks git --no-banner --redact --log-opts='--all'` found no leaks in 30 reachable commits; `gitleaks protect --staged --no-banner --redact` found no staged leaks. Dependencies are unchanged from W11's verified script-disabled installation.
- Initial remote checkpoint: `a7d1025541b3462b85617510ae37f9a87811556f` pushed and exact remote SHA verified; stacked PR [#9](https://github.com/millsbrandon/ai-webmail/pull/9) targets W11. Both initial CI runs ([42907068921](https://github.com/millsbrandon/ai-webmail/actions/runs/42907068921), [42907092237](https://github.com/millsbrandon/ai-webmail/actions/runs/42907092237)) failed the 320px session-layout assertion on Linux (343px scroll width). W12 remained in review until the correction and passing CI below.
- CI correction: security-panel buttons inherited global `white-space: nowrap`, making long device labels exceed narrow list widths with Linux fonts. Scoped wrapping/max-width rules preserve the normal button style elsewhere. A bounded 77-character synthetic device label reproduced the defect locally (837px scroll width at 320px) before the fix; the unchanged eight-width regression then passed after it. Targeted session E2E, full lint/typecheck/test (17/22/11), web build and worker build all passed again. Diff checks and staged/history Gitleaks passed again (31 reachable commits).
- Verified GitHub checkpoint: correction `38983ddfc0ff6c969c86a6f8d3d80590cc3c7378` pushed and exact remote SHA verified. Both push and PR CI passed ([42907597050](https://github.com/millsbrandon/ai-webmail/actions/runs/42907597050), [42907607381](https://github.com/millsbrandon/ai-webmail/actions/runs/42907607381)), including script-disabled locked install, fresh migrations, audit, lint/typecheck, unit/integration/browser/accessibility tests and web/worker builds. PR #9 remains open/unmerged. This completion record is a follow-up documentation checkpoint.
- Limits: audit covers successful implemented authentication/security mutations, not every future action or failed attempt. No public provisioning, audit export, owner recovery, re-enable/password-change UI, queued sends, production account, or live-data test is claimed. Audit attribution survives deletion; it is not tamper-proof against administrators or malicious runtime inserts. W10 evidence and G2 exit remain blocked.
- Reviewer: Copilot technical evidence review of W12's implemented synthetic A01/A07 scope. Rollback: revert W12 task commits/disable new routes; preserve local volumes and retained audit evidence. Restore grants only through a deliberate reviewed migration, never by giving runtime DDL authority.
- Next ordered task: W13, blocked under D016 rather than started through an unpassed security gate. W10 requires physical-device and real recovery-preparation evidence; W04 requires confirmed mailbox/provider/folder configuration and authorized isolated owned-test scope. Existing virtual-authenticator/synthetic tests do not supply those facts. The unrelated untracked login duplicate remains untouched and excluded.

## W10 device-test preparation follow-up — 10 November 2026

- Status: supporting invitation usability fix verified locally; W10 remains blocked, with no physical-device result claimed. Branch `fix/W10-invitation-feedback` is based on W12 evidence checkpoint `375cddf0fd5777041c62e639cbf1f70bdbb8c81a`.
- During hands-on synthetic-account setup, repeated invitation rejection did not consume the invitations or create the account. No submitted password was inspected. Existing generic feedback conflated password/name policy failures with invalid invitations; the exact user's rejected field is not established.
- Changed: invitation acceptance reports password/display-name policy failures independently of invitation validity, while invalid/expired/used/wrong-email invitations retain one non-disclosing response. The form clarifies that the application password is separate from mailbox credentials. Integration coverage checks identical password-policy feedback for valid/invalid tokens and successful subsequent redemption; browser coverage verifies a short-password error followed by successful redemption, login and logout.
- Validation: `npm run lint`, `npm run typecheck`, `npm run test:integration` (22 tests), targeted `npm run test:e2e --workspace @ai-webmail/web -- e2e/auth.spec.ts` (1 test including axe checks), `npm run build`, and `git diff --check` passed. The manual server was temporarily stopped to allow the isolated browser-test server to acquire Next's development lock. No dependency/schema change or live mailbox access occurred.
- Checkpoint: full source/test/docs diff reviewed; `git diff --cached --check`, `gitleaks git --no-banner --redact --log-opts='--all'`, and `gitleaks protect --staged --no-banner --redact` passed. Fix `ff0d5084bbe298213d2db41d727352c160639149` pushed with exact remote SHA verified. Stacked PR [#10](https://github.com/millsbrandon/ai-webmail/pull/10) targets W12; both CI runs passed ([42911480493](https://github.com/millsbrandon/ai-webmail/actions/runs/42911480493), [42911508921](https://github.com/millsbrandon/ai-webmail/actions/runs/42911508921)), including all 17 unit, 22 integration and 11 browser tests plus builds. The loopback manual app is restored and its health/page responses verified; a fresh dummy invitation is open in the user's regular browser. No user password or recovery code was inspected. Rollback: revert this focused fix; preserve synthetic accounts/audit history. Real-device/recovery testing still requires the user's interaction.

## W10 hands-on localhost passkey/recovery drill — 10 November 2026

- Result: one user-operated device completed registration and passkey sign-in for a synthetic local application account. Server metadata confirmed credential creation at 22:13:37 UTC, successful use and a passkey-authenticated session at 22:15:07 UTC. No virtual authenticator was configured for this manual browser flow.
- Recovery: the user generated and privately saved recovery codes, then completed recovery-code sign-in. Server metadata confirmed a recovery-authenticated session at 22:16:03 UTC and exactly one used code. At 22:17 UTC the user explicitly reported that reuse of that code was rejected. Rejection is user-reported browser evidence; no code value/hash, password, private key or biometric material was inspected to verify it.
- Scope/limits: localhost with synthetic data only. Browser/OS versions and authenticator type are not established; credential names are not evidence of platform compatibility. Returning to passkey sign-in after the rejected replay has not yet been confirmed. This is not a production owner recovery-destination drill and does not satisfy the remaining platform matrix or exit G2. No live mailbox connection, external mail, production configuration or integration was enabled.
- Evidence handling: only sanitized timing/outcome summaries are public. No account identifier, device label, credential material or recovery code is included here. Existing automated replay/origin/challenge and recovery tests remain separate evidence. W10 stays blocked on the remaining written acceptance requirements rather than claiming the entire task passed.

## W14 durable synthetic scheduler — 10 November 2026

- Status: **done** after review, local tests/builds/migrations, secret scans, verified push and both Linux CI runs. Owner/reviewer: implementation / Copilot technical evidence review of W14's infrastructure-only A04 scope. Branch `feat/W14-durable-scheduler` is based on verified manual-drill checkpoint `f850c2c13dd838cf8e3f76a5de147e36a42e737e`; both prior-head CI runs passed. D017 permits this independent task without exiting G2 or connecting a provider.
- Changed: `poll_jobs` schema/migration with tenant/mailbox foreign key, unique recurring job identity, durable due time, bounded attempt/error/state/lease constraints; shared transactional enqueue, SKIP LOCKED claim, token-fenced completion/failure, five-attempt retries with backoff/jitter and crash recovery. Worker processes one synthetic empty job at a time, scans once per second, and reschedules 60 seconds after success. No auto-enrollment, public enqueue/retry endpoint, real sync, AI or send adapter is registered.
- Build/dependency decision: shared workspaces expose TypeScript source. The worker now typechecks with bundler resolution and bundles first-party modules into runnable ESM, leaving pg/Drizzle external. Exact esbuild 0.28.2 (MIT, Node >=18) was already present transitively through tsx and is now a direct worker dev dependency. Its declared postinstall remains disabled; `npm install --package-lock-only --ignore-scripts` and `npm ci --ignore-scripts` passed and the bundled platform executable worked without running scripts. Lockfile additions are this direct tool and its optional platform packages; no broad dependency upgrade.
- Validation: Node 24.21.0 / npm 11.16.0. `npm run db:migrate`, `npm run db:migrate:test`, `npm run db:generate` (no drift), `npm run lint`, `npm run typecheck`, `npm run test` (17 unit, 30 integration, 11 Chromium/HTTP/accessibility), `npm run build`, `npm run worker:build`, `npm audit` (0 vulnerabilities), and `git diff --check` passed. A standalone bundled-JavaScript worker smoke test consumed a synthetic test-database job and exited cleanly on SIGTERM, without a TypeScript loader. A diagnostic `npm ls esbuild` reports the existing Drizzle loader override as invalid against its old declared range; this pre-existing override is documented in the inventory, unchanged, and audit/build/migration checks pass.
- Exact queue evidence: eight PostgreSQL tests verify enqueue deduplication and rollback; 120 timestamp-driven empty cycles with zero fetch requests and one durable row; no early claim before each 60-second boundary; eight competing claimers; SKIP LOCKED progress past a held row; new-connection lease recovery; expired/replaced completion and failure rejection; bounded jitter/backoff and terminal failure after five processor failures or crashes; disabled mailbox suppression; PostgreSQL 23503 for cross-tenant identity; and actual worker-process restart/shutdown. The 120 cycles represent logical time, not two elapsed hours or real provider polling.
- Limits: only empty synthetic polls are supported. Queue fencing protects database updates, not exactly-once external I/O; provider processors require lease renewal/cancellation, idempotency, scoped service principals and final authorization checks before integration. No production recovery preparation, physical-platform matrix, live-mail access, external sends or integration gate is claimed passed.
- Safety/rollback: synthetic local fixtures only, cleaned up by exact IDs; no provider credentials or personal manual-test data included. Revert W14 commits/stop the worker to disable this infrastructure; preserve database volumes and do not drop shared tables as a rollback shortcut. The unrelated untracked login duplicate remains untouched.
- Checkpoint review: full first-party source, tests, migration/schema, build configuration, lockfile and documentation changes reviewed. `git diff --cached --check` passed; `gitleaks git --no-banner --redact --log-opts='--all'` scanned 40 reachable commits without leaks; `gitleaks protect --staged --no-banner --redact` found no staged leaks. Final targeted queue tests, lint/typecheck and worker build passed after routing the 120-cycle test through the actual worker-cycle function. The user's loopback web app was restored after aggregate tests.
- GitHub: implementation `1e9d2aa6f39bbbeee5998882a7fedd1c244bea44` pushed and exact remote SHA verified. Stacked PR [#11](https://github.com/millsbrandon/ai-webmail/pull/11) targets invitation-fix PR #10 and remains open/unmerged. Both push and PR CI passed ([42914494596](https://github.com/millsbrandon/ai-webmail/actions/runs/42914494596), [42914524768](https://github.com/millsbrandon/ai-webmail/actions/runs/42914524768)), including script-disabled locked install, fresh migrations, all 58 tests, audit and both builds. This completion record is a follow-up documentation checkpoint.
- Next ordered unresolved implementation is W13; W15's import/reconciliation depends on the still-unimplemented provider/folder contracts. D017 does not authorize either connection/import or a G2 exit. Remaining physical-platform/recovery preparation and W04 production configuration are recorded honestly; no mailbox credential, identity or test-account secret is published in this tracker.

## W13 disconnected setup preparation — 10 November 2026

- Status: **local preview verified**, not full W13 completion. Branch `feat/W13-offline-mailbox-setup` starts from verified W14 head `0f78bb45a501657e3813971f16c617bb9643dc5d`. D018 authorizes only this disconnected portion. Overall completion remains 9/40; G2 and provider connection gates remain open.
- Changed: owner-scoped no-store setup catalog and bounded preview API; shared metadata/history and strict selectable-folder mapping validation/suggestions; accessible three-step setup UI linked from authenticated security settings. Preview accepts .test addresses only, no provider endpoints/credentials, creates no mailbox or jobs, and explicitly reports providerVerified/persisted/sendingEnabled false.
- Authorization: authenticated catalog lists only owned organizations; POST enforces origin, session CSRF, five-minute freshness, active account and transactional locked owner membership. Members, administrators, cross-tenant/guessed organizations and revoked owners cannot preview. No content-membership bypass, public provisioning or automatic organization creation is introduced.
- Related fix: browser coverage found that client navigation after sign-in reused the cached pre-authentication CSRF bootstrap token. Successful password/passkey/recovery sign-in now clears that cache at the rotation boundary; subsequent navigation re-reads the current cookie through the existing CSRF endpoint. Server verification remains unchanged. The new browser journey reproduces that boundary using real password login rather than cookie injection.
- Validation: Node 24.21.0 / npm 11.16.0. `npm run lint`, `npm run typecheck`, `npm run test` (21 unit, 34 PostgreSQL integration, 13 browser/HTTP), `npm run build`, `npm run worker:build`, `npm run db:generate` (no drift), `npm audit` (0 vulnerabilities), and `git diff --check` passed. No dependency or schema change requires installation/migration. Browser coverage verifies mapping correction, review/edit, keyboard focus, axe checks, all three steps at 320/375/390/768/1024/1280/1440/1920px without horizontal page overflow, and zero external browser requests. API tests verify that no mailbox or queued job is created, body bounds, secret-field rejection without echo, and immediate revocation/disabled-account rejection.
- Limits/rollback: fixtures are not provider-discovered folders; no TLS, DNS, authentication, masked credential storage, live test-mailbox verification or sending is claimed. Revert this focused task branch to remove the preview and navigation; no schema or persisted preview data exists to roll back. The unrelated untracked login duplicate remains untouched.
- Checkpoint review: full source/test/styles/export/documentation diff reviewed. `git diff --cached --check` passed; `gitleaks git --no-banner --redact --log-opts='--all'` scanned 43 reachable commits with no leaks; `gitleaks protect --staged --no-banner --redact` found no staged leaks. Only exports/test scripts changed in manifests; dependency pins/lockfile are unchanged.
- Remote: implementation checkpoint `a318a6593dfb3e26283c8beda716c3edaf071192` pushed and exact remote SHA verified. Stacked PR [#12](https://github.com/millsbrandon/ai-webmail/pull/12) targets W14. Both Linux CI runs passed: [push](https://github.com/millsbrandon/ai-webmail/actions/runs/42918059229) and [PR](https://github.com/millsbrandon/ai-webmail/actions/runs/42918068485), each including pinned dependency installation, isolated migrations, audit, lint, typecheck, unit/integration/browser tests and both builds. Local localhost:3000 app restored; `/api/health` returned status ok and `/mailbox-setup` HTTP 200. This is a local disconnected preview, not production authentication or live-mail acceptance.

## W15 fixture reconciliation preparation — 10 November 2026

- Status: **local fixture core verified**, not full W15 completion. Branch `feat/W15-synthetic-reconciliation` starts from W13 evidence checkpoint `98eab59f04e6ed3b1cfb4adced0360b8e8a03e7c`, whose [push](https://github.com/millsbrandon/ai-webmail/actions/runs/42918447557) and [PR](https://github.com/millsbrandon/ai-webmail/actions/runs/42918455601) Linux CI both passed. D019 authorizes only this isolated preparation; W15 remains blocked and total stays 9/40.
- Changed: `packages/domain/src/mail-reconciliation.ts`, its synthetic unit fixtures and package export/test script; development/threat-model documentation and this tracker. The pure planner compares bounded complete inventories, preserves omitted folders, returns a fresh snapshot and local insert/update/remove references, and rejects scope mismatch, incomplete/duplicate/oversized inventories, UIDNEXT regression and immutable stable-UID content changes. It imports no runtime modules and is not wired into any worker or web route.
- A05/A15 preparation: identity uses exact mailbox/folder/UIDVALIDITY/UID, never Message-ID deduplication. Initial imports, resets, late UIDs, known/copied content, ambiguous fingerprints and missing hashes stay suppressed; classifications are sticky after flag updates/hash enrichment. Unique disappeared-source/destination hash+size pairs yield cautious same-mailbox move hints, not message merges or provider commands. A new candidate is not authorization or eligibility for any automated action.
- Local validation: Node 24.21.0 / npm 11.16.0. Repository formatter, `npm run lint` (96 files), `npm run typecheck`, `npm run test:unit` (32 tests: 12 web, 2 database, 18 domain), `npm run worker:build`, and `git diff --check` passed. Eleven new fixture cases cover initial/repeat inventory, flags, duplicate/missing IDs, UID reset, unique moves/copies/ambiguous sources, hash/size distinction, historical suppression, omitted folders, scope mismatch, incomplete/regressed inventories, bounds, immutable UID content and input/output independence. Initial formatting invocation and inferred readonly Map-value type failed during development; the correct formatter invocation and explicit typed Map resolve both. No dependency/schema change, install or migration is needed. Full integration/browser/web-build checks will be recorded from checkpoint CI rather than represented as rerun locally for this pure-function change.
- Remaining/rollback: no network import, pagination, folder deletion/rename discovery, stored customer metadata/body, durable cursor, transactional persistence, lease fencing or failure/restart guarantee is implemented here. W13/provider acceptance and the remaining W15 persistence/adapter evidence are prerequisites to enabling sync. Revert this focused task to remove the unused export/planner/tests; no schema or persisted data is affected.
- Checkpoint review: source, fixtures, manifest and documentation changes reviewed against the D019 contract; unchanged integration/browser surfaces remain covered by CI. Missing incoming fingerprints now preserve a stable UID's known hash instead of forcing body refetch; the fixture proves this produces no spurious update. Final `npm run lint`, domain typecheck/unit (18 tests) and `git diff --cached --check` passed. History Gitleaks scanned 45 reachable commits and staged Gitleaks scanned this six-file scope; both found no leaks. No adapter, route, worker, dependency pin, lockfile or database change is included. This is a preparation review, not G3 exit.
- Remote: implementation checkpoint `fe8e79ac61698004277e27f4dfc6997ac3b3c5b2` pushed with exact remote SHA verified. Stacked PR [#13](https://github.com/millsbrandon/ai-webmail/pull/13) targets W13. Both Linux CI runs passed: [push](https://github.com/millsbrandon/ai-webmail/actions/runs/42919160584) and [PR](https://github.com/millsbrandon/ai-webmail/actions/runs/42919166595). Exact CI totals: 32 unit, 34 PostgreSQL integration, 13 browser/HTTP = **79 tests**, plus locked install, isolated migrations, zero-vulnerability audit, lint, typecheck and web/worker builds. Local application remains healthy. No live mailbox credential, connection, content, external send or gated integration was used.

## W16 synthetic MIME/threading preparation — 11 November 2026

- Status: **bounded pure helpers verified; full W16 remains blocked**, not complete. D020 permits this fixture-only core without exiting G2/G3 or authorizing provider access. Implementation completed remains 9/40.
- Changed: pinned `postal-mime` 4.2.1 (MIT-0), bounded MIME decoding and metadata normalization, conservative mailbox-local thread assignment, safe attachment filename/response-header helpers, scope/capability predicate, and synthetic unit fixtures. No database schema, persisted mail/attachment content, API route, worker integration, network fetch, HTML rendering, or downstream job was added.
- Local validation, Node 24.21.0/npm 11.16.0: `npm ci --ignore-scripts` passed; `npm audit` found 0 vulnerabilities; `npm run lint` passed (101 files); full `npm run typecheck` passed in a clean temporary worktree; `npm run test:unit` passed (42: 12 web, 2 database, 28 domain); `npm run db:migrate:test` passed on the isolated synthetic test database; `npm run test:integration` passed (34: 26 web, 8 domain); `npm run test:e2e` passed in a clean worktree (13 Chromium tests, including both themes, target viewport widths and axe); `npm run build` and `npm run worker:build` passed in that worktree. `git diff --check` and history/staged Gitleaks scans passed.
- Environment notes: the original checkout's full typecheck included pre-existing duplicate generated Next route declarations under `.next` and untracked `apps/worker/src/main 2.ts`; those unrelated files were preserved. Its Playwright launch collided with the already-running Next dev lock, so browser verification was repeated successfully in a clean temporary worktree. The existing localhost:3000 landing endpoint returned HTTP 200. Computer Use reported missing macOS Accessibility and Screen Recording permissions, so a separate visual screenshot review was unavailable; automated theme/viewport/accessibility tests are not claimed as visual approval. Both initial and retried GitHub runs reached the code checks but apt mirror DNS failures blocked Playwright's extra Linux dependency installation. CI now uses the documented `npx playwright install chromium` command without changing browser tests; the follow-up runner completed all checks successfully.
- Rollback/safety: revert the W16 code/dependency commit to remove the pure helpers; no schema or persistent data change needs migration. No real mailbox, provider credential, customer content, external send or paid service was used. Full W16 requires W13/G2 authorization, mailbox-scoped durable storage and download routes; no W16 completion or phase exit is claimed.
- Checkpoint: code commit `bf59491ecbe81c9aa998483472b0c9361e4314fb` and CI follow-up `19383f57250bc5eabdece835c4432e85ecdd587a` were pushed with exact remote SHAs verified. Stacked PR [#14](https://github.com/millsbrandon/ai-webmail/pull/14) targets W15. CI runs [43040143581](https://github.com/millsbrandon/ai-webmail/actions/runs/43040143581) and [43040190526](https://github.com/millsbrandon/ai-webmail/actions/runs/43040190526) hit apt DNS failures for Playwright dependencies; follow-up run [43043981699](https://github.com/millsbrandon/ai-webmail/actions/runs/43043981699) passed locked install, migrations, audit, lint, typecheck, unit/integration/browser-accessibility tests, and web/worker builds on `19383f57250bc5eabdece835c4432e85ecdd587a`. Local clean-worktree browser and builds passed as described above.

## W17 responsive synthetic inbox shell — 11 November 2026

- Status: **done for the presentation scope** under D021 after local review, secret scan, exact remote SHA verification and both Linux CI runs. This does not complete W16, exit G2/G3, enable a provider, or authorize release.
- Changed: added a production-disabled, `noindex` `/mail/demo/inbox` and thread preview with fictional `.invalid` data; responsive shell, theme toggle, mobile navigation dialog, body-free list summaries, internal-note example, and landing/development-guide links. No database/API/provider access, persistence, send action, AI, notifications, or downstream jobs were added.
- Related defects fixed: browser testing found that selected-thread state was attached to `.mail-workspace` while mobile CSS reads it from `.mail-content`, so the inbox list remained visible behind the selected thread. The state now lives on the CSS-targeted element; the regression verifies list hiding and preserved scroll position when returning to the inbox. Visual review also found that the 1024–1439px menu trigger created a fourth header item while the desktop three-column grid remained active, wrapping the header actions into the content. The breakpoint now defines the matching four-column header, and the viewport/theme test checks header/content vertical boundaries at every target width.
- Local evidence: Node.js 24.21.0 / exact npm 11.16.0; installed with `npm ci --ignore-scripts` in a clean isolated source copy. `npm run lint`, `npm run test:unit` (44 total: 14 web, 2 database, 28 domain), `npm run typecheck`, targeted `npm run test:e2e --workspace @ai-webmail/web -- e2e/mail-shell.spec.ts` (3 Chromium tests), `npm run build`, `npm run worker:build`, and `npm audit --audit-level=low` (0 vulnerabilities) passed. Playwright used a dummy `DATABASE_URL` only because its config requires one; this UI route made no database connection. E2E generated light/dark screenshots at 320, 375, 390, 768, 1024, 1280, 1440 and 1920 CSS pixels; automated overflow and axe checks passed, as did mobile thread navigation/back-scroll and keyboard drawer-focus checks. Screenshots at 320 and 1920 in both themes were visually inspected.
- Visual evidence: screenshots at 320px in both themes, 768px light, 1024px dark and 1920px in both themes were manually inspected after fixes. Automated screenshots and overflow/header-boundary assertions cover all eight widths and both themes; axe reports no violations for inbox and thread views.
- Safety/limits: all people, addresses, messages and mailbox identity are fictional; summaries exclude message bodies; thread text is rendered as React text. Preview is unavailable in production. No live mailbox, provider credential, external send, paid service, AI/WhatsApp integration or production configuration was used. This is presentation preparation only, not a working mailbox.
- Rollback: revert W17 UI/routes/tests/docs; no schema or persistent data change needs migration. The unrelated untracked duplicate login/worker files remain untouched.
- Checkpoint review: full source/styles/tests/docs diff reviewed; `git diff --cached --check` and `gitleaks protect --staged --no-banner --redact` passed. The unchanged W16 base history had already passed a full-history Gitleaks scan; a redundant repeat stalled in `git log -p --all` for more than five minutes and was stopped. The unrelated untracked login/worker duplicates were not staged.
- Remote: implementation commit `e75ba29f78ee1feccd89bc51544f0d66ffe45669` is pushed and `git ls-remote` matched the exact SHA. Stacked PR [#15](https://github.com/millsbrandon/ai-webmail/pull/15) targets `feat/W16-synthetic-mime-core`, remains open/unmerged. Both CI runs passed on the implementation SHA: [push](https://github.com/millsbrandon/ai-webmail/actions/runs/43050841456) and [PR](https://github.com/millsbrandon/ai-webmail/actions/runs/43050888074). No database migration or production action was required.

## Requirement traceability

| Requirement | Primary tasks | Acceptance |
|---|---|---|
| Shared inbox ACL / fixed mailbox From | W11,W12,W18,W21,W24 | A01,A02,A07 |
| Independent accounts/password/passkeys/recovery | W09,W10,W12,W33 | A03 |
| Minute code polling / robust sync | W13–W16 | A04,A05,A15 |
| Familiar fast responsive webmail | W08,W17–W20,W33,W34 | A10,A11 |
| Sources/history/AI drafts | W25–W28 | A08,A13 |
| Safe reviewed sending | W19,W21–W24 | A06,A07 |
| Spam/acknowledgement/rules | W29,W30 | A09 |
| WhatsApp privacy/review | W03,W31,W32 | A14 |
| Open-source/no extra spend | W01–W03,W05,W26,W36 | A13,A14 |
| Safe migration/restore | W35,W37–W40 | A12 |

## Deferred backlog (not part of 40-task completion count)
Calendar scheduling; CRM integrations; advanced document extraction; live collaborative editing; external API/MCP; email tracking; native apps; offline encrypted mailbox cache; enterprise SSO. Basic contacts and operational analytics follow core qualification under separately estimated tasks. No unbounded AI autocomplete by default. Record priority and measurable user need before adding.

## Release owner checklist
[ ] Per-mailbox access reviewed with actual staff.
[ ] Personal recovery/passkeys tested on real devices.
[ ] Internal author and shared From demonstrated.
[ ] AI route and usage stop demonstrated without paid fallback.
[ ] WhatsApp verified or explicitly declared unavailable/deferred.
[ ] Auto-responses off until exact policy approved.
[ ] HTML/attachments/search/AI cannot cross permissions.
[ ] Mobile keyboard, desktop, dark theme and accessibility tested.
[ ] Performance measured, not inferred.
[ ] Off-host backup restored; rollback tested.
[ ] FreeScout cutover authorized and pending sends reconciled.
[ ] Operational owner, alerts and maintenance schedule assigned.

## W18 — Synthetic inbox tools, 26 December 2026 UTC

D022. Codex, A01/A02. Start from verified W17 tip `1010ec6` on
`feat/W18-inbox-tools`. W17 provides the presentation prerequisite. Under
D012 and D021, exercise search, counts, folder and label changes and separate
read markers with fictional data in memory. Test scope isolation, read-state
conflicts, navigation and accessibility. W10/W13/W15/W16 still block real
provider work. No new service, credentials, persistence or deployment.

- Review by Codex. W18 progressed from in progress to fixture review and is
  blocked for completion. The Support-only demo scopes rows before matching,
  counts and thread lookup. Two fictional readers share labels and folders.
  Explicit personal markers take precedence over the fixture unread flag.
  Persistent W11 authorization, durable read cursors, provider flags, Sent
  semantics and the production search route remain outstanding. No gate exit.
- Files: web inbox helpers, shell, reader, CSS, Next dev indicator setting,
  fixture and browser tests, lockfile, README, development and dependency notes.
  No migration. Revert this checkpoint to restore W17, retaining the lockfile
  fixes if reverting only the preview.
- Node 24.24.0, npm 11.16.0, macOS arm64. Passed `npm ci --ignore-scripts`,
  `npm audit` (zero after lockfile fixes), `npm run lint`, `npm run typecheck`,
  `npm run test:unit` (46), `npm run build`, `npm run worker:build`,
  `DATABASE_URL=postgresql://localhost/webmail_test npm run test:e2e --workspace @ai-webmail/web -- e2e/mail-shell.spec.ts --workers=2`
  (5 Chromium tests, axe, eight widths and two themes, local screenshots under
  `apps/web/test-results/`). Dummy URL for config only. The bundled runtime
  could not load SWC, so tests used official Node. Typecheck passed separately
  after concurrent dev startup briefly removed generated types. Docker is
  absent locally. Database integration and full browser coverage deferred to CI.
- Review checks: `git diff --check`, `git diff --cached --check`,
  `gitleaks git --no-banner --redact --log-opts='--all'` and
  `gitleaks protect --staged --no-banner --redact`. See the stacked W18 PR
  for the verified revision and CI status. Next independent candidate is
  W19 fictional drafts, subject to a separate scope review.

## W19 — Composer and versioned drafts, 26 December 2026 UTC

D023. Codex technical review for A07/A15 on `feat/W19-draft-composer`
from verified W18 `e9df1a2`. W18 CI passed on push and PR #16.
Use the W17 shell and W11 capability model for independent draft work.
Test the disconnected composer separately from authenticated, versioned
PostgreSQL writes against synthetic fixtures. Preserve D016's provider
gate. No live mail, production configuration, sending or AI. W18 remains
blocked for persistence and provider work. Only W19 is active.

### W19 technical review

- Status moved from in progress to review to blocked for full acceptance.
  Codex reviewed the shell, shared composer, authenticated editor and draft
  API, W11 transaction locking, schema and migration 0006, unit/integration
  and browser tests, README and development guide. Current count stays 10/40.
- Node 24.24.0, npm 11.16.0, PostgreSQL 18.6 on a private local Unix socket.
  Used the clean W18 lockfile installation with scripts disabled. No dependency
  changes. Passed `npm audit` (zero), `npm run db:migrate:test` on a fresh
  webmail_test DB, `npm run lint`, `npm run typecheck`, `npm run test:unit`
  (47), `npm run test:integration` (35), `npm run worker:build`,
  `npm run build` and `npm run test:e2e` (19 Chromium tests including axe).
  The local production build returned HTTP 404 for the demo, shared editor
  and draft API. Inspected the 320px composer and inbox screenshots from
  `apps/web/test-results/`. Test fixtures use secure localhost cookies.
- Evidence includes denied viewers and revoked permissions, rejected sender
  overrides, duplicate recipients, concurrent saves (one 200 and one 409),
  two-tab conflict text preservation, offline retry, reload, signature and
  sample attachment state. No actual files, mailbox logins or mail transport.
- Review commands: `git diff --check`, `git diff --cached --check`,
  `gitleaks git --no-banner --redact --log-opts='--all'` and
  `gitleaks protect --staged --no-banner --redact`. The W19 PR records the
  remote revision and CI outcomes.
- Remaining work includes edit leases, conflict comparison, persistent draft
  discovery, real attachment references, provider mirroring and approval
  invalidation. W10 device/recovery and W04/W13 provider gates remain.
  W20 local attribution and assignment can be reviewed independently.
  Roll back by reverting the application changes and retaining the unused
  table and migration metadata. No production database was changed.

## W13 transport preparation — 26 December 2026 UTC

D024. Following the owner's deployment request, Codex resumes the first
unresolved provider prerequisite, W13 (A05), from verified W19 `63f3730`.
Build and test the worker transport against local TLS fixtures only.
Require explicit operator-selected settings and verified TLS. No change to
the live-connection gate, no SMTP envelope, no credentials in Git and no
production service switch. W19 and later feature work remain blocked while
this task is active. Branch `feat/W13-mail-transport`.

- W13 technical review by Codex. Added a worker transport module, isolated
  protocol tests, pinned dependencies, updated inventory and developer notes.
  A05 remains blocked for real provider proof, secret storage and W10/W04.
  No production worker call site or provisioning was enabled.
- Node 24.24.0, npm 11.16.0, local PostgreSQL 18.6. Passed
  `npm ci --ignore-scripts`, `npm audit` (0), `npm run lint`,
  `npm run typecheck`, `npm run test:unit` (47),
  `npm run test:integration` (37), `npm run test:e2e` (19),
  `npm run worker:build`, `npm run build`, `git diff --check`,
  `git diff --cached --check`, `gitleaks git --no-banner --redact --log-opts='--all'`
  and `gitleaks protect --staged --no-banner --redact`. The negative TLS
  test allows a delayed QUIT from the preceding SMTP verification.
- No actual message was sent or downloaded. Revert this checkpoint and
  reinstall the prior lockfile to roll back. See stacked PR for verified SHA.
  W15 read-only ingestion can be exercised with these local fixtures.

## W15 — Read-only test inbox import, 26 December 2026 UTC

D025. Codex technical review for A05/A15. From verified W13 transport
checkpoint `af3f55a`, branch `feat/W15-inbox-import`. W13 remains blocked
for live operation. Use its local TLS fixture, the D019 reconciliation
planner and D020 parser to test durable, scoped import into webmail_test.
Check repeat sync, history, flag changes, partial reads, resets, removals
and stale concurrent jobs. No live connection, send action or automated
processing of imported data. W15 is the sole active implementation task.

- Review by Codex. W13 [push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/51905698502)
  and [PR CI](https://github.com/millsbrandon/ai-webmail/actions/runs/51905726904)
  passed. W15 now has scoped folder and message tables (migration 0007),
  a transactional domain importer, a read-only worker reader and an
  end-to-end TLS/DB fixture in `apps/worker/src/transport.integration.test.ts`.
  W15 remains blocked for live provider parity, multi-folder operations
  and large inbox paging. W16 still requires thread and attachment storage.
- Node 24.24.0, npm 11.16.0 and PostgreSQL 18.6. Passed
  `npm run db:migrate:test`, `npm run test:integration -w @ai-webmail/worker`,
  `npm run typecheck`, `npm run test:unit` (47), `npm run test:integration`
  (38), `npm run worker:build`, `npm run build` and `npm run test:e2e` (19).
  `npm run lint` passed after reformatting the insert. Verified that
  wrong-tenant reads, partial response, stale revision and missing body
  fail without publishing a partial cache. Flag-only updates avoided
  a second source download. UID reset and empty inbox reconciliation passed.
- Checked `git diff --check`, `git diff --cached --check`,
  `gitleaks git --no-banner --redact --log-opts='--all'` and
  `gitleaks protect --staged --no-banner --redact`. See W15 stacked PR for
  remote verification. Roll back the reader and importer while retaining
  the additive migration and data. No production schema change.

## W18 — Signed-in inbox, 26 December 2026 UTC

D026. Codex, A01/A02. From verified W15 `8ab72fb` on
`feat/W18-stored-inbox`, use the W11 capabilities and D025 test cache to
exercise scoped list, search, counts, plain text and personal read marks.
No live data, production provisioning, provider mutation or send. Test
direct HTTP isolation, revocation, no body preload and mobile navigation.
W18 is the only active task. The missing provider and release checks stand.

- W15 [PR #19](https://github.com/millsbrandon/ai-webmail/pull/19)
  initially failed because the worker suite expected an exported database
  URL. Loaded the test environment file, retested with the variable unset
  and verified [CI](https://github.com/millsbrandon/ai-webmail/actions/runs/51906749133).
- Codex review, 26 December 2026 UTC. W18 moved from in progress to review
  and remains blocked for persistent labels, moves and live provider checks.
  Migration 0008 adds personal marks. The web inbox page, API, mailbox
  service, account link and responsive styles use existing read access.
  See docs/DEVELOPMENT.md and apps/web/e2e/mailbox-access.spec.ts.
- Node 24.24.0, npm 11.16.0, PostgreSQL 18.6. Passed
  `npm run db:migrate:test`, `npm run lint` after formatting the fixture,
  `npm run typecheck`, `npm run test:unit` (47), `npm run test:integration`
  (38), `npm run worker:build`, `npm run build` and `npm run test:e2e` (19).
  Checked 320px layout, literal search, long-query recovery, cache isolation,
  body omission, inert markup, persisted marks and revoked access.
- Checked `git diff --check`, `git diff --cached --check`,
  `gitleaks git --no-banner --redact --log-opts='--all'` and
  `gitleaks protect --staged --no-banner --redact`. See stacked PR for
  remote verification. Roll back the web changes and retain the additive
  table. No production database or provider changes. No phase exit.

## W37 — Pre-cutover preservation check, 26 December 2026 UTC

D027. Owner requested server preparation. Codex technical review, A12,
`docs/W37-archive-verification` from `127f6fa`. Only preservation and
inspection are covered by this decision. G8 acceptance remains outstanding.

- Inspected systemd services and timers, supervisor definitions, scheduled
  jobs, web configuration, PHP and database consumers, storage, listeners
  and certificate renewal. No service retirement or mail migration.
- Archived application files, configuration and a transactional database
  dump under administrator-only permissions. Passed `sha256sum -c`,
  `gzip -t`, `tar -tzf` and a byte comparison of restored configuration.
  Restored the dump to a separate temporary schema, ran `mysqlcheck` and
  compared every table's row count. All matched. Removed the test schema.
- The archive is local to the host. This does not prove independent
  disaster recovery, an application-level restore or a final frozen backup.
  Keep the old site serving traffic. Before switchover repeat the inventory,
  reconcile pending sends and take a final verified archive. Keep evidence
  and identifiers private. W37 remains blocked at the release gate.
- Documentation only. Reviewed the diff and ran `git diff --check`,
  `git diff --cached --check`, `gitleaks protect --staged --no-banner --redact`
  and `gitleaks git --no-banner --redact --log-opts='--all'`.

## W38 — Isolated web service, 26 December 2026 UTC

D028. Owner requested deployment. Codex technical review, A04/A11,
`docs/W38-private-stage` from W37 `1976128`. Verified private staging of
application `127f6fa` only. No release gate exit, public traffic change,
mailbox connection, mail worker, AI or outbound delivery.

- Built the checked source archive with Node 24.24.0 and pinned npm
  11.16.0 using `npm ci --ignore-scripts --no-audit --no-fund` and
  `npm run build` as a non-login service user. PostgreSQL 16 staging uses
  separate migration and runtime roles. The CLI attempt did not create
  tables. Applied all nine journal migrations via Drizzle's node-postgres
  migrator after checking the database name and role. Confirmed runtime
  cannot delete audit records. Local development and CI use PostgreSQL 18.
- Passed `systemd-analyze verify`, `nginx -t`, service health, listener
  inspection and certificate-verified HTTPS smoke checks. Web, proxy and
  database listeners are loopback only. Health and login returned 200,
  anonymous inbox 401 and demo inbox 404. A temporary synthetic user passed
  CSRF bootstrap, sign-in, empty inbox and logout. Removed that user and
  confirmed zero users, sessions and connected mailboxes. Temporary
  deployment access was revoked and rejection verified.
- Rollback stops and disables only staging, removes its isolated proxy
  configuration after validation and preserves the database and archive.
  Prior public site remains active. Renew the private test certificate
  before expiry. Test restart, sustained load, provider parity, passkeys,
  outbound safety, restore and owner acceptance before public release.
- Documentation only. Reviewed changes and passed `git diff --check`,
  `git diff --cached --check`, `gitleaks protect --staged --no-banner --redact`
  and `gitleaks git --no-banner --redact --log-opts='--all'`.

## W13 — Owned test provider verification

D029. The owner created the isolated test mailbox and explicitly requested
integration testing. This permits a bounded operator connection check.
It does not exit the physical-device authentication or public release gates.

- Tested the existing worker transport at 127f6fa using the password
  already stored in the operator's Keychain. Passed IMAP TLS authentication,
  LIST discovery and SMTP required STARTTLS authentication. Opened INBOX
  read-only and confirmed it was empty. No message was sent or imported.
- Provider mapping was unambiguous for all five required roles. Confirmed
  INBOX, INBOX.Sent, INBOX.Drafts, INBOX.Spam and INBOX.Trash. Credentials
  travelled through process stdin and were not logged or committed.
- This check ran from the operator Mac. Staging worker provisioning,
  encrypted credential storage, durable sync, attachments, reviewed sending
  and production-origin passkeys remain outstanding. W13 remains blocked
  for complete wizard and release acceptance.
- Documentation-only checkpoint. Reviewed the diff, passed whitespace
  checks and scanned staged changes and Git history for secrets.

## W39 — Owner-requested public test preview

D030. The owner explicitly requested the existing hostname serve the app for
normal browser testing. Published application 127f6fa behind the existing
TLS proxy and changed APP_ORIGIN to the final HTTPS origin. Preserved the
previous proxy and environment configuration for rollback. Database and
application listeners remain on loopback. Public login returned 200 and
health returned ok. An invitation was prepared for the owned test mailbox.
No existing mail was imported. FreeScout background services still need
deliberate reconciliation before any live app worker is enabled.

This is a public test preview. Sending, durable provider integration,
attachments and physical passkey acceptance remain unfinished. It does
not meet full product acceptance and must not be represented as a complete
production release. The owner invitation expires after 24 hours.
Documentation diff and staged secret checks passed.

## W09 — Owner password policy update

The owner requested a minimum of eight characters containing a letter,
number and symbol. Updated server validation, invitation help and positive
test fixtures. Existing password hashes and verification remain unchanged.
Boundary tests cover seven versus eight characters and missing character
classes. Unit and integration tests passed. The Linux production build
passed and was deployed using a separate release directory. Physical
device acceptance and the remaining mailbox features are still open.

## W15/W21 — Owner-requested integrated mail testing

The owner requested a usable deployment including team administration. This
checkpoint integrates the pending mail-delivery work with owner controls rather
than treating assignment of an owner role as a complete administration UI.
It does not close the remaining product or release gates.

- Added owner settings for personal-account login, team invitations, explicit
  mailbox access, non-owner password resets with session revocation, account
  disabling, DreamHost connection setup, operational sync timing, delivery
  counts and administration audit history. No implicit owner mail-content bypass.
- Provider passwords use authenticated encryption with a separate operator key;
  responses never return stored credentials. DreamHost endpoints remain fixed
  with TLS verification. The worker reads configured active mailboxes, persists
  the next poll time, locks each mailbox during import and records sync health.
- Added incoming attachment downloads and outgoing MIME attachments (20 files,
  25 MiB total), fixed mailbox From, idempotent send requests, a ten-second
  cancellation window, outgoing status and conservative unknown-delivery state.
  SMTP acceptance and Sent-copy failures remain distinct. Ambiguous delivery
  is not retried. A startup smoke test found and fixed CJS dependency packaging.
- Additive migrations 0009–0011 retain old releases and database contents for
  rollback. Stop the new worker before rolling back the web release. Preserve
  the credential key with the database backup; losing it requires reconnecting
  mailboxes. Do not remove or rewrite applied migrations.
- Qualification in progress: unit, database, TLS transport and browser checks;
  production provider round trip and deployment evidence will follow.
- Known scope: INBOX only, at most 500 cached messages, 100 new messages or
  100 MiB per import, 50 MiB raw-message cap. Exceeding these limits reports an
  error and preserves the previous cache. Large-history paging, additional
  folder views/provider mutations, provider draft mirroring and complete thread
  workflows remain open. AI and WhatsApp remain disabled under existing gates.
  These limits must remain visible in operator documentation and setup help.

Local qualification: Node 24.24.0, npm 11.16.0, PostgreSQL 18.6. Passed
migration application, lint, typecheck, 48 unit tests, 40 integration tests,
20 Chromium browser tests, web build, worker build and a real start/stop of the
bundled worker. Dependency audit reported zero vulnerabilities. Browser checks
cover mobile attachment download/upload, queued send cancellation and owner
navigation; isolation tests cover non-owners, cross-organization access,
revocation, invitations and password reset. SMTP uses a local TLS fixture.

### W39 integrated test deployment evidence

Deployed implementation `a2854c2029afab05a6da3658e9233a0c83ba0fed` from
[PR #26](https://github.com/millsbrandon/ai-webmail/pull/26).
Both exact-commit CI runs passed:
[push](https://github.com/millsbrandon/ai-webmail/actions/runs/51967977989) and
[PR](https://github.com/millsbrandon/ai-webmail/actions/runs/51968001076).

- Built the exact source archive on Linux using pinned Node/npm and disabled
  install scripts. Applied migrations 0009–0011 to PostgreSQL 16 after a
  verified database dump and service/proxy rollback snapshot.
- Confirmed the old application's queue was empty, stopped its supervisor
  worker and archived its cron/supervisor configuration. Kept its application,
  database and a final verified SQL backup. No old customer messages imported.
- Activated separate supervised web and mail-worker processes. Public HTTPS
  health returned 200; anonymous owner API returned 401. Node/PostgreSQL stayed
  loopback-only. Owner assignment and the test mailbox were verified through
  authenticated HTTPS. The worker recorded successful provider sync.
- Provisioned the isolated test connection without logging credentials.
  The encryption key is root-readable on the host and backed up separately in
  the operator's Keychain. Temporary verification sessions are revoked after
  tests. No temporary SSH key was added.
- A duplicate HTTP submission produced one durable outgoing request. SMTP
  accepted it and its Sent copy was confirmed. The receiving provider later
  returned `550 5.7.1 [NR] Message rejected`; the bounce was imported correctly.
  Do not describe this as successful recipient delivery. DNS inspection found
  the existing SPF record authorized a different provider, omitting the
  configured mail service. The owner approved a combined SPF correction, but
  a saved browser permission currently blocks the provider panel. No SPF or MX
  change has been made. External delivery qualification remains open.
- Observed web/worker memory around 100 MiB combined after startup, with more
  than 1 GiB system memory available. This is a smoke observation, not sustained
  load qualification. Remaining release gates and independent backup restore
  requirements remain open.

A separate synthetic message was appended directly to the isolated test INBOX
(no SMTP send). The live worker imported it and authenticated public HTTPS
returned its attachment byte-for-byte. This proves live sync/download paths
independently of the external rejection; it does not substitute for recipient
delivery acceptance. Worker restart preserved the single outgoing request and
resumed its durable poll schedule. Temporary verification sessions were revoked.

## W15 — Bounded history batches

Resume W15 while the owner-approved mail DNS correction publishes. Import up to
10,000 metadata rows and fill bodies in bounded batches, newest first. Preserve
pending bodies across restart and flag reconciliation; oversized individual
messages must not prevent other mail from syncing. This is the sole active
implementation task. No additional provider account or customer mail is used.

W15 batch review: metadata capacity increased from 500 to 10,000. Message bodies
are filled newest-first in 100-message/100-MiB batches; pending content persists
in PostgreSQL with a null content hash. Parsed content remains immutable, while
known message identity checks remain enforced. Oversized messages are represented
with an explicit notice and do not block other messages. Search/list pagination
covers the larger metadata inventory. Migration 0012 permits pending content.

Validated with a 503-message fixture across successive database-backed cycles,
oversized-source exclusion, no redownload of ready bodies, removal/flag updates,
and atomic rejection of an incomplete provider response. Full local validation
passed: 48 unit tests, 41 integration tests, 20 Chromium tests, lint, typecheck,
web and worker builds. No additional live messages were used for these tests.
Multi-folder views and the remaining product gates are still open.

Retain migration 0012 during application rollback. An older worker cannot finish
pending bodies or handle inventories over its old cap: keep polling stopped
until a compatible worker is restored. Do not restore an old database over newer
send intents or remove cached mail to force an older worker to run.

### W39 — Batched history deployment

Implementation `c132056f49dc1cf1c3aac0d24d11e8dec78d8c4e` from
[PR #29](https://github.com/millsbrandon/ai-webmail/pull/29) passed exact-commit
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52068048184) and
[PR CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52068074647).
The Linux build passed. Took a verified database backup and service snapshots,
applied migration 0012, then switched the web and worker to the new release.

A restrictive build umask initially prevented the service user from traversing
the root-owned release directory, causing a brief startup interruption. Added
read/traverse permission for the service group to the public application tree,
retaining root ownership and keeping credentials in separate root-only files.
The release process must verify service-user file access before activation.
Public and loopback health checks returned ok after correction; both services
are active and provider polling completed successfully with existing cache rows
preserved. Observed combined process memory was below 100 MiB; no sustained-load
claim is made.

The owner corrected the sender root-domain SPF record. The combined provider
value was verified on authoritative DNS and two independent public resolvers.
A fresh explicitly authorized test through authenticated public HTTPS passed:
owner mailbox assignment, duplicate-request idempotency, SMTP acceptance and
Sent-copy completion, incoming IMAP synchronization, and byte-exact attachment
download. This closes the previously observed isolated delivery-test blocker;
it does not establish deliverability to every external recipient.

The temporary verification session was revoked and the remote test scripts were
removed. Both application services remained active and public health returned ok.
Documentation validation: reviewed the diff, ran `git diff --check`, and scanned
the staged change for secrets and private deployment identifiers. Broader release
gates, multi-folder views, and remaining product work remain open.

## W15 — Provider folder synchronization

Continue from verified deployment checkpoint `5a4a856` on
`feat/W15-folder-sync`. Owner explicitly authorized continued implementation,
testing and deployment to the existing public test host. Extend bounded import
to selectable folders, reflect provider-side changes, and expose authorized
folder browsing without adding provider mutation actions. A01/A05/A15 tests
cover same-UID isolation across folders, resets/removals, partial failures and
HTTP mailbox isolation. No customer mailbox access or AI enablement.

W15 folder checkpoint reviewed: selectable folders now synchronize and appear
in the signed-in folder selector. The 100-message/100-MiB body budget is shared
across folders; equal UIDs/Message-IDs remain separate provider identities.
Provider folder removal prunes only after successful discovery and sync. Failed
folders retain prior contents. No database migration or provider mutation.

Passed lint, typecheck, 48 unit tests, 42 integration tests, 20 Chromium tests,
web/worker production builds, dependency audit (zero findings), whitespace and
Git-history/staged secret scans. Browser evidence includes 320px folder switching,
Sent reading, and direct denied folder requests for an unassigned mailbox.
Rollback can restore the previous app/worker while retaining multi-folder cache;
its INBOX-only UI simply hides other folders. Live verification follows deployment.
W15 remains in review for complete workflow acceptance; next task is W19 drafts.

## W19 — Durable manual composer

From W15 folder checkpoint `c12e10d`, branch `feat/W19-saved-composer`.
Replace the transient live composer with shared PostgreSQL drafts, persisted
attachments, debounced save, explicit discard and optimistic conflict rejection.
Sending consumes one saved version transactionally into the outbox using the
draft ID as its stable request ID. Provider Drafts mirroring remains separate.
A01/A02/A06/A07 coverage includes revocation, stale edits, concurrent submission,
attachment persistence, and browser close/reopen. No live sends for development.

W19 checkpoint review: shared drafts and attachments persist, optimistic versions
reject stale edits, and the send transaction consumes the saved draft exactly
once into a stable outbox intent. Network errors retain open edits; confirmed
permission revocation clears private UI. Close/discard pause editing appropriately.
Large attachment data is not re-serialized for dirty detection on each keystroke.

Independent review found and drove fixes for transient-refresh edit loss,
close-save races, definitive send-error recovery, discard/autosave races and
compose-permission downgrade handling. Focused re-review found no remaining
blocking findings. Regression browser cases cover each issue, plus reopening
attachments and multi-tab conflicts. The reviewer did not run tests; implementer
validation passed lint, typecheck, 48 unit, 43 integration and 20 Chromium tests,
web/worker builds. Secret/whitespace checks precede publication. No migration.
Rollback keeps persisted drafts but the older UI cannot reopen these live drafts.
IMAP mirroring remains outstanding; W19 is not marked fully complete.

## W33/W34 — Mobile-first qualification

Owner added mandatory Gmail-inspired mobile interaction, skill/source research,
expanded 280–430px and landscape/tablet/desktop testing, both themes, accessible
motion/touch/keyboard behavior, resilient scoped caching and measured freshness
and performance. See `UI_RESEARCH_AND_ACCEPTANCE.md` for pinned sources, licensing,
tradeoffs and the complete acceptance matrix. W19 is in review; W33 is the sole
active implementation task on `feat/W33-mobile-mail`. No phase is closed by this
scope update. Independent review and production evidence will follow.

### W39 — Folders and durable drafts deployment

Implementation `9b00d3602d1724746863a1654c33b232a8691cd9` from
[PR #32](https://github.com/millsbrandon/ai-webmail/pull/32), including
[PR #31](https://github.com/millsbrandon/ai-webmail/pull/31), passed exact-commit
push CI and a Linux production build. Took fresh database and service backups,
verified the dump catalog and service-user release access, then activated the
web and worker release. Both services and public/loopback health checks passed.

An explicitly authorized owned-test-mailbox check through authenticated HTTPS
saved and reopened a draft with its attachment, consumed the saved version once
despite duplicate submission, observed SMTP acceptance and Sent reconciliation,
received the incoming copy through IMAP, and downloaded byte-identical attachment
content. Five selectable provider folders synchronized successfully. The temporary
verification session was revoked and the remote test script removed. No temporary
SSH key was added for this deployment. Prior releases and database backups remain
available; broader restore/load and workflow acceptance remains open.

W33 mobile checkpoint: compact branded inbox/search/navigation, original sender
initials and attachment indicators, responsive reader/composer, safe-area spacing,
keyboard panel focus and return, reduced-motion behavior, both themes. Independent
review findings were fixed; short-viewport hit testing additionally caught and
resolved sticky actions obscuring the editor. See `docs/evidence/W33/README.md`
and its ten synthetic screenshots for scope and limitations.

Validation passed: `npm run lint`, `npm run typecheck`, 48 unit tests,
43 integration tests, all 21 Chromium tests including the expanded responsive
matrix, `npm run build`, `npm run worker:build`, production dependency audit
(zero findings), and Git-history secret scan (58 commits). A generated duplicate
Next type file introduced by filesystem synchronization was quarantined before
rerunning typecheck; tracked source was not removed. No database or provider
behavior change; rollback restores the preceding application release. Staged
secret/whitespace checks run before publication. Physical-device/400% zoom and
W34 freshness/performance evidence remain open.

Focused independent re-review found no remaining blocking findings in these
fixes and inspected regenerated narrow inbox/composer screenshots. Reviewer was
read-only and did not run tests; the validation above was run by the implementer.


## W34 — Scoped warm navigation and freshness

Continue from mobile checkpoint `74e9b5e` on `feat/W34-mail-freshness`.
W33 moves to review with physical-device/zoom limits explicit. W34 is the sole
active implementation task. Add bounded component-owned detail reuse with
mandatory revalidation, foreground/reconnect refresh, current catalog grants,
and open-reader reconciliation. No localStorage, IndexedDB, service-worker mail
cache or shared server cache. Preserve transactional send idempotency. Test
out-of-order responses, updated/deleted messages, revocation, cross-mailbox
navigation and offline recovery using synthetic fixtures; measure before claims.

### Required knowledge and notification scope addition

Owner's Dec 28 requirements are recorded in
`KNOWLEDGE_AND_NOTIFICATION_ACCEPTANCE.md` as K01–K05: final-human-sent evidence
learning and revisions, conditional fact/event selection, customer-only AI
eligibility, exact-version human review/conversation/cost limits, and a private
staff notification adapter. These are required completion criteria with concrete
fixtures and independent review, scheduled after the current W34 checkpoint in
dependency order. No AI/automatic replies/SMS are enabled by this scope addition;
provider/cost/live-send gates remain intact. No additional audit proposals added.

### W39 — Mobile checkpoint deployment

Mobile checkpoint `74e9b5e3273fa7d94fdf5f7afdf4a5246f3eccb1` from
[PR #33](https://github.com/millsbrandon/ai-webmail/pull/33) passed exact-commit
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52335870096),
a Linux production build and service-user file-access checks. Took verified
database dumps and service snapshots before activation, retaining the prior
release. Public and loopback health returned ok; web and worker are active.
No schema change or live mail send was needed for this UI-only deployment.

W34 warm-navigation checkpoint: bounded ten-message component cache scoped by
session/organization/mailbox, mandatory authorized revalidation, visible-tab
15-second refresh plus foreground/reconnect events, catalog-before-child refresh,
and open-reader metadata/body reconciliation. Session changes clear the CSRF
bootstrap and remount private views; confirmed revocation removes content. Normal
message deletion evicts only that message after mailbox authorization. No private
mail in localStorage/IndexedDB/service workers and no shared server cache.

Independent review found and drove fixes for deleted-message access handling,
delayed mark overwriting newer content, session/CSRF coordination, and comparing
new-session grants with old-session grants. Focused re-review found no remaining
blocking findings. Implementer validation passed lint/typecheck, 48 unit and
43 integration tests, all 22 regular Chromium tests, web/worker builds, and the
separately invoked production performance test. The normal suite intentionally
skips only that dedicated measurement test.

`docs/evidence/W34/README.md` and raw JSON record five samples per network/CPU
profile and a five-user/100-request synthetic reconciliation load. Throttled
median warm reader display was 38ms versus 228ms cold; all 100 load requests
succeeded. These do not prove remote provider freshness or large-mailbox capacity.
No migration; rollback restores the preceding UI/API while retaining all mail.
Broader W34/release acceptance remains open. Staged/history secret scans and
whitespace review precede publication.

## W35 — Clean recovery qualification

Continue from W34 checkpoint `badd9d9` on `docs/W35-recovery-drill`.
W34 moves to review; W35 is the sole active task. Reconciled task-table statuses
with later live/code evidence: partial implemented tasks are review, never done.
Their older gate/evidence wording remains historical; current test-host scope is
explicitly owner-authorized. Full device/provider/product acceptance still open.

Prepare a private fresh recovery export and restore into a newly named isolated
local database, with no application worker or sends connected. Compare schema,
row counts and integrity without printing private records. Validate restored
authorization and saved-data paths using isolated synthetic mutations. Do not overwrite production or the
existing synthetic test database. Record limitations and sanitized evidence.


W35 recovery drill passed its narrow scope: consistent logical export restored
into a new isolated database on the trusted Mac. All 20 application-table counts
and UTC/C canonical digests match; 199 restored constraints are validated and
zero indexes invalid. Reapplied runtime permissions; authorized/denied reads,
session create/revoke, draft attachment save/reopen/discard, and audit
UPDATE/DELETE/TRUNCATE denial passed. Outbox count/digest stayed unchanged.
The separately saved Keychain key decrypted restored mailbox credentials without
outputting plaintext. No worker connected during this drill; scratch databases
now reject new connections. Private dumps/manifests remain ignored and protected.

See `RECOVERY_DRILL.md` for method, independent evidence review and limitations.
This reused existing local roles/runtime and does not establish full schema
identity, bare-host recovery, scheduled encrypted backup/rotation, or RPO/RTO.
W35 remains in review for broader operational acceptance. Documentation-only
checkpoint receives diff/whitespace/secret review before publication.

### W39 — Freshness checkpoint deployment

`badd9d92c806577389ed4f6322d9bd18d8f3bc44` from
[PR #34](https://github.com/millsbrandon/ai-webmail/pull/34) passed exact-commit
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52447177955),
Linux build and service-user access checks. Fresh verified backups and service
snapshots preceded activation. Both services and public/loopback health passed.
Authenticated public HTTPS checks passed for session-scoped catalog, folder/list/
detail and authorized missing-message handling. No mail was sent for this check;
the temporary verification session was revoked and remote script removed.


## W19 — Reply and forward workflows

Continue from recovery documentation `e0f3a49` on `feat/W19-reply-forward`.
W19 is the sole active implementation task; W35 remains in review. Add server-
authorized reply/forward draft seeds, saved reply context and safe SMTP thread
headers, fixed mailbox From, quoted plain text and explicit attachment handling.
Persist bounded reply-address/envelope metadata, including a bounded backfill for
already cached messages. Preserve original wire Message-ID case independently
of existing normalized reconciliation keys. Reply-To takes precedence over From;
ambiguous/multiple recipients require explicit manual selection in the current
single-recipient composer. Reply-all/multiple-recipient composition remains a
separately tracked gap rather than silently dropping recipients.

Use additive schema migration, existing optimistic draft/send idempotency, and
backend source-mailbox checks. Test header injection, cross-mailbox source IDs,
revocation, attachment limits, save/reopen, exact reviewed payload, SMTP MIME
headers and browser reply/forward flows. Independent review and complete tests
precede the authorized test-host deployment. No AI or customer-mail sends.

W19 reply/forward local acceptance: 51 unit, 45 integration and 23 Chromium
browser tests passed (the opt-in performance test was skipped). Lint, typecheck,
web/worker production builds and dependency audit passed (zero vulnerabilities).
Migration 0013 applied to the isolated test database; it adds nullable reply
metadata only. Synthetic SMTP verifies exact In-Reply-To/References casing;
provider history tests verify the shared 100-message header-backfill bound.
Browser evidence: `docs/evidence/W19-reply/` and refreshed W33 reader captures.
320px reply/forward, saved draft reopening, exact reviewed send/undo, explicit
attachment omission, oversized-forward feedback and accessibility checks pass.

Independent reviewer `/root/draft_review` found and verified fixes for discarded
drafts whose source vanished, hidden server error detail, recipient local-part
case preservation, and late reply preparation after navigating Back/filtering.
A held-response regression proves navigation cannot reopen/autosave a composer.
The focused final review has no remaining blocking findings. The reviewer did
not run tests; implementer results above are separate evidence.

Deployment remains pending this checkpoint. Retain migration 0013 on rollback.
Do not resume a pre-reply worker against queued reply rows: it would omit thread
headers. Keep the compatible worker or pause delivery while rolling back web UI.
Reply-all/multi-recipient composition, provider draft mirroring, complete thread
workflows and broader W19 acceptance remain open; this is not project completion.

### W19 reply checkpoint deployed; recipient workflows next

PR #36 commit `bc1f69c8380eb686f46b97a1ba548a476e41bd2d` passed
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52450527193).
Verified fresh backups, Linux web/worker builds and service-user access preceded
migration 0013 and activation. Public and loopback health and both services pass.
The first owned-mailbox verification ran before its next scheduled metadata
backfill and found no ready source; it sent nothing and revoked its session.
The first two checks preceded the scheduled backfill and sent nothing. After
backfill, the public HTTPS saved/reopened reply queued once despite duplicate
submission. SMTP accepted it, IMAP returned the original threading reference,
and reply attachment download was byte-exact. Session revoked and remote
verification script removed.

Continue W19 on `feat/W19-multiple-recipients`: bounded explicit To/Cc/Bcc and
Reply all. Preserve single-address saved drafts and send IDs, fixed From,
backend mailbox grants, draft version checks and source evidence. SMTP envelope
must include each reviewed recipient exactly once; Bcc must never leak into
recipient-visible MIME or reply-all seeds. Tests must cover invalid/header-
injection inputs, recipient limits, partial draft save, exact reviewed payload,
SMTP envelope/MIME separation, mailbox isolation and narrow-screen controls.
No new live recipient or customer-mail permission is implied.

W19 recipient acceptance: 56 unit, 47 PostgreSQL integration and 23 Chromium
browser tests pass (opt-in performance test skipped). Initial browser runs hit
host/timing timeouts; the complete suite passed with two workers. A stale exact
metadata assertion was updated for the new completeness marker. Lint,
typecheck, web/worker builds and dependency audit pass. Screenshots in
`evidence/W19-recipients/` show the 320px recipient controls; W33 screenshots
are refreshed. Composer actions remain in document flow to avoid covering fields.

To/Cc/Bcc support up to 50 explicit comma-separated addresses. Drafts preserve
unfinished input, but submission rejects invalid syntax and shared-limit overflow.
Domain normalization occurs before SMTP, including IDNA; local-part case remains
unchanged. Envelope deduplication does not put Bcc in MIME or Reply all. Shared
drafts retain the existing mailbox authorization; delivery results are visible
only to their authorized initiating sender through Outgoing.

Independent `/root/draft_review` identified partial SMTP rejection and truncated
Reply-all metadata. Both are fixed and re-reviewed: `partially_sent` is terminal,
with exact accepted/rejected addresses and Sent-copy status; no automatic retry.
Original address completeness is recorded and old metadata upgraded in bounded
polls; incomplete lists require manual recipient selection. Fixtures cover mixed
SMTP acceptance (including international domains), Bcc privacy, overflow,
invalid input, exact saved recipient groups, partial-delivery UI and scope.

Migrations 0014–0015 are additive except widening the outbox state constraint.
Rollback retains schema; keep the compatible worker or pause delivery while
pending multi-recipient messages exist. Older workers would omit Cc/Bcc and
cannot interpret partial outcomes. Live multiple-recipient release was pending at that checkpoint.
Provider Drafts mirroring and complete thread workflows remain open in W19.

### W39 — Recipient release activation

[PR #37](https://github.com/millsbrandon/ai-webmail/pull/37), commit
`886bd4b0557c23a801df2a58dad9928e2a8c8e2b`, passed exact-commit
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52527800611).
Verified backups, Linux builds and service-user access preceded migrations
0014–0015 and activation. Public/loopback health and both services pass.
The live check used one owned address repeated across To/Cc/Bcc. Saved/reopened
recipient fields and duplicate send requests produced one received copy; SMTP,
threading and byte-exact attachment download passed. The temporary session was
revoked and remote script removed. Distinct-recipient delivery, Bcc privacy and
partial rejection are qualified by synthetic SMTP tests, not that live self-test.

Older G2–G5 descriptions above are reconciled against later explicit test-host
authorization and actual deployed evidence. Their historical no-provider/no-send
statements are not the current test-host state. This correction does not grant
customer-mail access or imply physical-device, AI, WhatsApp or release completion.


### Next sequence — W16 live conversation navigation

W19 returns to review with provider draft mirroring still open. Continue the
older W16 gap before collaboration features: mailbox-scoped related-message
navigation from original Message-ID/References across authorized folders,
including sent copies, with bounded work and explicit incomplete-state handling.
Preserve per-message attachment/recipient actions and cache/session isolation.
Do not merge mailboxes or infer a conversation from subject text alone. Test
out-of-order replies, missing parents, duplicate IDs, cycles, scope/revocation,
long identifiers and late responses. Add narrow-screen and freshness checks,
independent review and an evidence-backed deployment checkpoint. W16 is the
only in-progress implementation item; this does not complete W19 or the project.

### W16 — Bounded related-message navigation

Implementation on `feat/W16-live-conversations` follows stored wire Message-ID
and References across folders within the authorized mailbox. Folder copies remain
separate; no subject-only grouping or cross-mailbox joins. Related metadata is
fetched only while expanded and revalidated after the session/mailbox catalog.
The response excludes bodies, attachments and raw headers. Scope denial clears
private UI; source-ID and abort guards reject late results after navigation.

Work is capped at 50 rows, 200 reference identifiers and four expansion rounds,
with an explicit limited-result notice. SQL statements each have a three-second
limit; this is not a three-second whole-request guarantee. Client requests time
out after 15 seconds. Unavailable metadata and offline/error states are explicit.
JSONB GIN expression indexes avoid long identifier B-tree entry limits; PostgreSQL
[documents JSONB expression indexing](https://www.postgresql.org/docs/16/datatype-json.html)
and [hashes overlong GIN entries with exact rechecks](https://doxygen.postgresql.org/jsonb_8h_source.html).
Migration 0016 is index-only and was verified in a fresh isolated empty database;
no live schema change has occurred for this task yet.

Independent source review found no blocking authorization/traversal issue and
identified per-statement timeout and refresh-cost qualification limits; loading
is now restricted to the expanded section. Final browser/review/regression and
performance evidence remain pending before checkpoint and deployment. This is
related-message navigation, not full inbox conversation grouping or provider
Drafts mirroring; those broader acceptance gaps remain tracked.

W16 local checkpoint evidence: 56 unit, 48 integration and 24 Chromium browser
tests pass (opt-in production performance test skipped). Lint/typecheck,
web/worker builds and zero-vulnerability audit pass. The focused browser test
was rerun after final selected-message styling. An initial offline assertion
looked for the catalog notice, which is not shown in the mobile reader; it now
asserts the actual related-message unavailable notice and passes.

Fresh empty-database migration succeeds; integration fixtures verify out-of-order
parents, absent parents, cycles, duplicate wire IDs/folder copies, long multibyte
identifiers, row/key/depth bounds and revoked/wrong-mailbox denial. Browser tests
verify zero collapsed requests, cross-folder navigation, external reply refresh,
late-response rejection, offline feedback, revocation, 280/320/390px containment
and axe. Screenshots cover both 320px themes in `evidence/W16-related/`.
One small synthetic local-dev measurement recorded 333ms expansion, 87ms refresh
and 574bytes for the related response. This is not a production or large-mailbox
benchmark; existing broader W34 measurements remain separately qualified.

Independent `/root/draft_review` reviewed source, lifecycle changes and final
screenshots with no remaining blockers in this scope. Reviewer ran no tests.
Source checkpoint and authorized deployment follow; retain index migration 0016
on rollback, which requires no data or worker downgrade. Broader grouped-inbox
threading and provider Drafts mirroring remain open.


### W39 — Related-message release activation

[PR #39](https://github.com/millsbrandon/ai-webmail/pull/39), commit
`425a90d5904e255dc753a85f29ecf94b4f527f31`, passed exact-commit
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52579515158).
Verified backups, Linux builds and service-user access preceded migration0016
and activation. Public/loopback health and both services pass. Authenticated
public HTTPS catalog, scoped detail and bounded related-message response passed;
no mail was sent. The temporary session was revoked and remote script removed.

### W20 — Internal activity and assignment

Continue from the W16 release on `feat/W20-internal-activity`. W16 returns to
review for broader conversation grouping. W20 is the sole active task. Add a
clearly separate internal activity area with author/time, plain-text notes and
versioned assignment to active authorized mailbox members. Viewers may read;
only existing notes/assign capabilities may write. Assignment must never grant
access. Keep activity out of drafts, quoted text, MIME, AI learning and external
notifications. Validate source scope, mutation idempotency, optimistic conflicts,
revocation and unsaved-input handling. Retain internal history when provider
copies disappear; no retention deletion or customer-mail access is authorized.
Use synthetic fixtures and independent security/UI review before deployment.

W20 local acceptance: 56 unit, 49 PostgreSQL integration and 25 Chromium tests
pass (the opt-in performance test is skipped). Lint/typecheck, web/worker builds
and dependency audit pass with zero vulnerabilities. Synthetic fixtures cover
scope/revocation, active assignees, idempotent notes, assignment version conflicts,
50-item pagination, retained history after provider deletion and content-free
audit events. Notes never enter outgoing drafts or quoted text.

Independent `/root/draft_review` identified transient mark/download failures that
could dismiss unsaved notes and uncertain saves that could reuse a key for edited
content. Both are fixed and re-reviewed: transient errors preserve the editor,
confirmed access denial clears private UI, and uncertain saves freeze the exact
payload until confirmation retry. Browser regressions exercise a committed save
whose response is lost, without duplicating notes, and a provider-deleted source
while editing. An initial browser assertion failed because it omitted reopening
the collapsed activity section after discarding a reply; corrected test passes.
Type inference errors in the integration assertions were fixed before typecheck.

Both 320px themes pass overflow and axe checks. Independent screenshot review
found no blocking issues in the scrolled editor/history captures under
`evidence/W20-activity/`; these do not prove physical keyboard/safe-area behavior.
The current reader cannot reopen a deleted provider copy from the inbox after it
is closed, although its scoped internal history is retained in storage/API.
This checkpoint implements per-message assignment, not a grouped conversation
assignment dashboard. Broader workflow acceptance remains open.

Migration 0017 adds activity/assignment tables and audit actions. Retain it on
rollback; preceding app/worker remains compatible. No live migration or deployment
has occurred for this checkpoint yet. Final fresh-migration and secret checks
precede publication and authorized activation.

### W39 — Internal activity release activation

[PR #40](https://github.com/millsbrandon/ai-webmail/pull/40), commit
`2efd4980913c8467dcfe659f7acf6c5ee915dde0`, passed exact-commit
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52583242589).
All 18 migrations also passed in a fresh empty local database. Verified backups,
Linux builds and service-user access preceded migration 0017 and activation.
Public/loopback health and both services pass. Authenticated public HTTPS checks
verify catalog, scoped detail, related messages and internal activity. No mail
was sent or internal activity written by this live check; its temporary session
was revoked and the remote verification script removed.

Continue W20 on `feat/W20-assigned-filter`: make assignment actionable from the
mail list with an explicit current-folder assigned-to-me filter. Scope counts
and results to the active actor and mailbox; revalidate after assignment changes,
retain search/unread combinations, deny revoked access and preserve narrow layouts.
No new provider operation or customer-mail access is involved.

Assigned-filter local evidence: 56 unit, 49 integration and 25 Chromium tests
pass, plus a focused rerun with active-filter screenshots/axe in both themes.
Typecheck and lint pass. Counts and rows use the identical actor/org/mailbox
predicate, combined with current folder, search and personal unread state.
Fixtures verify other-user, other-mailbox and revoked access; browser tests
verify external reassignment refresh and containment at 280/320/390px.
Independent source review found no blocking issue. The filter intentionally
adds a row on narrow screens; its current-folder scope is visible in helper text.
A new accessibility screenshot initially sampled an unfinished theme transition;
it now waits for browser animations to finish before auditing the settled theme.
Dedicated evidence is in `evidence/W20-assigned/`; W33 inbox captures refreshed.
No schema migration or provider write is needed for this increment.

Final independent light/dark active-filter screenshot review found no clipping
or unreadable controls. Web/worker production builds pass. Staged/history secret
scans pass; release activation follows exact-commit CI and verified backup.

### W39 — Assigned-mail release activation

[PR #41](https://github.com/millsbrandon/ai-webmail/pull/41), commit
`2582a517ceca676f3a6a2e841277de26bd2d47ae`, passed exact-commit
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52584602488).
Verified backups, Linux builds and service-user access preceded activation;
no new migration was required. Both services and public/loopback health pass.
Authenticated public HTTPS verifies internal activity and assigned-filter counts
against scoped database assignments. No mail was sent or activity written.
Temporary verification session revoked; remote verification script removed.

W20 returns to review with per-message internal activity and assigned filtering
available on the public test host. W18 becomes the sole active implementation
item: persistent mailbox-scoped labels, safe naming and bounded membership,
backend capability enforcement, list filtering and narrow-screen controls.
Labels are shared application metadata; provider keyword interoperability,
provider moves and broader W18 acceptance remain separately open. No customer
mail or additional live provider mutations are authorized by this sequence.

### W18 — Shared mailbox labels

Implementation on `feat/W18-mailbox-labels` adds mailbox-scoped shared labels,
create/rename/delete controls, message membership and current-folder label
filtering combined with search, unread and assignment. Names normalize NFKC,
collapse spaces and reject controls; the limit is 64 characters and 100 labels
per mailbox. Serialized writes enforce concurrent limits and name uniqueness.
Viewers read; label capability is required for every write. Composite foreign
keys prevent cross-mailbox links; provider-copy deletion removes its label links.
Labels are application metadata, not provider keyword/folder changes.

Successful mutation receipts preserve operation identity, actor, scope and exact
payload. A lost response can be confirmed without replaying a change after a
teammate's later edit. Rename/delete uses a frozen version; refreshed or deleted
labels cannot silently change the target or switch rename into creation. Internal
label names remain out of the content-free audit trail and outgoing mail.
Receipt rows contain scoped private operation metadata; retain them with the
mailbox until a deliberate retention/idempotency policy is implemented.

Independent `/root/draft_review` found the refreshed rename-version and uncertain
membership replay issues. Both are fixed and re-reviewed without blockers.
Synthetic tests cover concurrent naming/caps, scope/revocation, composite keys,
version conflicts, idempotent receipts after opposing changes and no mail sends.
Browser tests verify committed-response loss, rename/deletion during editing,
create/apply/filter/rename/delete, 280/320/390px containment and both-theme axe.
Screenshots: `evidence/W18-labels/`; existing UI evidence refreshed.

Local validation: 56 unit, 50 integration and 26 Chromium tests pass (dedicated
performance test skipped); typecheck/lint and zero-vulnerability audit pass.
All 20 migrations succeed in a fresh empty test database. The initially generated
0018 FK order was corrected before publication; local migration was initially
blocked by generated duplicate Next type files and then the FK order, not by
production data. A browser checkbox assertion was corrected to await the server-
confirmed controlled state. The final cancellation notice clears obsolete errors.
Migrations 0018–0019 are additive; retain them on rollback. No live label change
or migration has occurred yet. Broader provider move/keyword interoperability
and remaining W18 acceptance are still open.

Final visual inspection caught a legacy flex-basis enlarging the narrow label
selector. Its height is now explicitly 44px with a browser regression assertion;
the full 26-test browser suite passes again. Web/worker production builds and
secret checks are required before this checkpoint is activated.

### W39 — Mailbox label release activation

[PR #43](https://github.com/millsbrandon/ai-webmail/pull/43), commit
`a8ed36c16495b14512444509a1ecdc71e9e09067`, passed exact-commit
[push CI](https://github.com/millsbrandon/ai-webmail/actions/runs/52661238406).
Verified backups, Linux builds and service-user checks preceded migrations
0018–0019 and activation. Public/loopback health and both services pass.
Authenticated public HTTPS checks verify the label catalog, scoped message labels
and empty unknown-label filter. No mail was sent or metadata written during the
live check. Temporary session revoked and remote verification script removed.

Continue W18 with explicit folder moves using durable intents, exact UIDVALIDITY/
UID identity, capability checks immediately before provider mutation and no blind
retry after uncertain completion. Initial safety design requires native MOVE;
[ImapFlow documents](https://imapflow.com/docs/guides/mailbox-management/) a
COPY/Deleted/EXPUNGE fallback, which this app must not invoke unintentionally.
Require tested UID mapping before transferring local labels/read state/activity.
Use synthetic transport fixtures first; owned mailbox capability discovery may
be read-only. No customer mail, automatic moves or permanent expunge are in scope.

### W18 — Disabled folder-move backend checkpoint

Continue on `feat/W18-folder-moves`. Read-only discovery on the owned test
mailbox confirms native MOVE and UIDPLUS, with five selectable folders; it did
not fetch mail bodies or mutate provider data, and its remote script was removed.
The adapter refuses fallback COPY/STORE/EXPUNGE, validates source UIDVALIDITY/UID
and destination identity, and returns unknown after an uncertain submission.

Durable intents require the existing explicit mailbox delete capability, even
for a folder move. Cancellation succeeds only before submission. Final worker
checks revalidate current grants, mailbox binding, source identity and destination
UIDVALIDITY. It shares the poll advisory lock. Mapped results are first persisted
in `reconcile`; local reconciliation retains the message UUID and metadata.
A local failure preserves the exact mapping and retries only local work, never
MOVE. One reconciliation attempt plus one queued intent per cycle prevents an
unresolved conflict from starving other requests.

Independent review found and verified fixes for two activation blockers: sync
could prune an uncertain source and its metadata, and a local rollback could lose
a confirmed destination mapping. Unresolved source rows and folders now survive
normal removal, folder disappearance and UIDVALIDITY reset; prior inventory
excludes retained rows from an older UIDVALIDITY. Unknown identities are never
matched by subject or guessed. A failed local identity collision preserves data
for review. Worker crash recovery never resubmits a submitting intent.

Synthetic tests cover exact move mapping, missing capabilities, stale/missing
sources, cancelled/revoked grants, response loss, worker interruption, local
transaction failure with retained mapping, subsequent source/destination polls,
folder disappearance/UID resets and queue fairness. No live MOVE was performed.
All 22 migrations pass in a fresh isolated database. This backend remains behind
`MAIL_MOVES_ENABLED`, unset by default, and has no public API/UI wiring yet.
Independent source re-review finds no remaining backend blocker for that disabled
checkpoint. Unresolved-copy status UI and explicit operator reconciliation are
required before activation; W18 is not complete.

Rollback: keep schema migrations 0020–0021. Once move processing is enabled,
retain the compatible poll worker while unresolved intents exist; an older worker
would prune protected source copies. Do not discard intent/mapping evidence or
repeat uncertain provider operations. The deployed app remains the label release.

Checkpoint validation: 62 unit, 51 integration and 26 Chromium tests pass
(dedicated performance test skipped), plus lint/typecheck and fresh migrations.
Web/worker release builds and dependency/secret checks precede publication.


### W18 — Shared move status and guarded controls

Backend checkpoint `708926db0d12c9605d50824b98ddb5e0b0ed6bf7` is in PR45;
exact push CI `52664000050` passed. Continue on `feat/W18-move-controls`.
Authorized readers now see shared queued/submitting/uncertain/reconciliation
status in message lists, detail and per-message move history. A retained cached
copy is explicitly identified; status never implies that an uncertain provider
operation succeeded. All history queries remain organization/mailbox scoped.

The HTTP queue route stays disabled unless `MAIL_MOVES_ENABLED=true`; production
configuration is unchanged. New moves require the existing delete capability.
Only the initiating actor with current rights may cancel a queued request, even
when new queueing is disabled. Readers cannot cancel another actor's request.
The folder selector excludes the current folder. A frozen request ID/payload is
reused after connection failure, and dirty selection/confirmation protects
navigation. Independent review caught a missing-detail unmount that could erase
pending confirmation; the component now stays mounted for the selected message,
disables new moves without a source and retains the same request until confirmed.

Validation: `npm run lint`, `npm run typecheck`, `npm run test:unit` (62),
`npm run test:integration` (52), and Chromium `--workers=2` (27 passed, dedicated
performance test skipped). New real HTTP fixtures cover disabled queueing, CSRF,
validation, disabled users, owner-without-grant denial, viewer shared status,
actor-only cancellation, exact repeated requests and uncertain list/detail state.
Browser coverage includes lost post-commit response, source deletion during
confirmation, same-payload retry, queued cancellation, refresh, revoked access,
and long destination names at 280/320/360/375/390/414/430/768/1280px in both themes.
Both-theme axe checks pass. Web/worker release builds pass; dependency audit
reports zero vulnerabilities. Staged/history secret scans pass (71 commits). Screenshots: `docs/evidence/W18-move-controls/`.
Independent source/screenshot re-review found no remaining blocker for this
**disabled checkpoint**. No provider move or customer-mail operation occurred.

Next: explicit owner recovery with fresh provider identity evidence, preserving
local history and avoiding repeated MOVE. This is still the sole active W18 task;
controls are not release acceptance and do not complete W18. Retain the compatible
worker/schema on rollback while any unresolved intent exists. The deployed app
remains the label release until recovery and activation checks pass.


### W18 — Owner recovery and local reconciliation

PR46 controls checkpoint `17f73e499a9951db9709ce2c259351e9c4eba561` passed local
checks, but exact push CI `52665318139` found a test configuration mismatch:
the session fixture used the isolated test DB while the HTTP handler used the
runner's default DB. Fix `818ffb88158fe47a33c7858cdd3b76ff924a2755` explicitly
binds/restores the fixture DB and passes with an intentionally different initial
DATABASE_URL. This is a test isolation fix; no production authentication change.

Continue W18 on `feat/W18-move-recovery`. New moves require fully synced original
content and save its hash/size plus destination UIDVALIDITY/UIDNEXT before MOVE.
Owner recovery requires explicit mailbox delete permission, repeated immediately
before and after bounded read-only provider verification. It supports verifying
an unchanged original with no matching new destination copy, or an explicitly
owner-selected, byte-verified destination with the original absent. The latter
is not reconstructed UIDPLUS proof. Both-copy ambiguity, epoch changes,
missing evidence and exceeded limits remain blocked. No provider mutation is
part of recovery, and no uncertain MOVE is repeated.

Recovery requests are durable/idempotent, capped at 20/mailbox/hour, one pending
per move, with content-free audit attribution. Restarting a read-only check is
safe. Local reconciliation preserves the original UUID; it consolidates only an
exact mapped identical-byte cache duplicate without independent internal history.
A concurrent metadata writer is protected by row locks. Independent destination
history is retained for explicit operator review, not discarded. Operational
instructions and limitations are in `docs/MOVE_RECOVERY.md`.

Validation: 66 unit, 53 integration and 28 Chromium tests pass (opt-in performance
case skipped), plus lint/typecheck, web/worker builds and zero-vulnerability audit.
New tests cover missing/changed evidence, source-plus-destination ambiguity,
exact bytes, network failure, bounded ranges, owner isolation, revoked rights
during verification, restarted checks, no repeated provider move, source history
preservation, changed destination epoch, and a real concurrent row-lock/metadata
race. Browser tests exercise owner review, selection cancellation, lost-response
same-request confirmation, blocked status, role revocation, both-theme axe and
280/320/360/375/390/414/430/768/1280px containment. Full selected-copy identity is
shown outside the native selector so narrow-screen truncation cannot hide it.
Screenshots: `docs/evidence/W18-move-recovery/`.

Migrations 0022–0025 add original snapshots, scoped recovery requests, history
index and audit actions. The generated composite foreign-key ordering was
corrected before publication. Production remains the label release; this work
is not yet deployed or live-provider qualified. W18 remains in progress, with
live activation and wider provider flag/workflow acceptance still open.

Fresh isolated migration check: all 26 migrations apply; scratch database removed.
Independent recovery source, screenshot and runbook review reports no remaining
blocking finding for this scope. Exceptional independent-history combination
remains explicitly manual/unimplemented; activation is still pending.


### W39 — Folder-move and owner-recovery activation

Published PR47 commit `cc03a875b0fbd9fddd68fdb882aa9d4254a26fe8` and verified
exact push CI `52667333100` success. PR46 fixture-isolation correction
`818ffb88158fe47a33c7858cdd3b76ff924a2755` also passed exact push CI `52666958713`.
The source tree is deployed to the existing server; all 26 migrations applied.
A current private database backup and pre-switch backup passed archive listing.
Linux web/worker builds passed before switching the active units. Public and
loopback health checks passed and both services are active. Native move processing
is explicitly enabled on web and worker; AI/WhatsApp/SMS gates are unchanged.

Owned-mailbox qualification appended one uniquely identified synthetic MIME
fixture directly to the owned test Inbox (no SMTP send), moved it to the existing
Sent folder and back, and verified fresh provider source absence/destination
presence after each move. Repeated identical HTTP queue requests produced one
intent per move. The app UUID and raw-message hash remained stable. Authenticated
public HTTPS checks verified a byte-exact 48-byte attachment, shared label,
internal note and personal unread marker after both moves. The fixture remains
in Inbox for inspection; no provider message was expunged. Temporary scoped
member/session/grants and synthetic label/note were removed; audit and completed
move evidence remain. The remote verification script was removed. No temporary
SSH key was added, and no customer mailbox was accessed.

Activation does not resolve exceptional independent-history combination or
physical-device/large-mailbox acceptance. W18 remains the sole active task while
provider flag/freshness qualification and remaining workflow checks continue.
Moving requires explicit mailbox delete permission; owner status alone does not
bypass it. Recovery additionally requires owner role. Retain the current compatible
worker/schema on rollback while unresolved moves exist, as documented in
`docs/MOVE_RECOVERY.md`.


### W18 — Synced provider stars and combined filters

The inbox and reader now display the synced provider Flagged state. A Starred
filter composes with folder, search, personal unread, assignment and label filters;
rows and counts use the same scoped predicate. This is a read-only provider-state
view; personal read markers retain their separate semantics. The interface states
that provider changes appear after sync. Existing authorization and cache
revocation paths apply, with no persistent private-mail cache introduced.

Validation: lint, typecheck, 66 unit, 54 integration and 29 Chromium tests pass
(the opt-in performance case is skipped), web and worker builds pass, and npm
audit reports zero vulnerabilities. Tests cover combined filter/count accuracy,
provider unflagging, independent personal read overrides, owner-without-grant
isolation, disabled users and revocation. Browser checks include both-theme axe
and 280/320/360/375/390/414/430/768/1280px containment. New screenshots are under
`docs/evidence/W18-provider-flags/`. Independent source and screenshot review
reported no blocking findings; the reviewer did not run tests.

No migration is required. Live remains the preceding move/recovery release until
this checkpoint passes exact-commit CI and activation. Owned-fixture provider
flag-change latency qualification is prepared but not yet run. W18 remains the
sole active task; this increment does not establish broad provider or physical
device acceptance. Rollback retains the existing compatible move worker/schema.


### W39 — Provider-star release and freshness qualification

PR49 commit `424ac39f85e51ae90996c7ae995c18167256bca2` passed exact push CI
`52669440868` and is deployed. Private pre-build and pre-switch database backups
passed archive listing. Linux web/worker builds and public/loopback health checks
passed; both services are active with existing move gates preserved. No schema
change was needed (26 migrations). Observed service memory was approximately
57.4 MiB web and 43.8 MiB worker, with 25 GiB free disk before the build.

Owned-fixture qualification changed only Seen/Flagged on the earlier synthetic
move-roundtrip message, with exact folder UIDVALIDITY/UID guards. The ordinary
worker poll exposed the star/unseen change through authenticated public HTTPS
after 18,199 ms; restoration appeared after 60,265 ms. Starred plus unread counts
and the subject filter matched. A temporary viewer's personal read override
remained independent of the provider flags. Original flags were restored, and
temporary session/principal/grant/read marker were removed. No SMTP send or
customer mailbox access occurred. These are two observations on one small owned
mailbox, not a percentile or large-mailbox freshness guarantee.

Independent scope review recommends W18 review rather than done. Keep dedicated
search/bookmarkable filter routes and unified/all-view information architecture
explicitly open; exceptional independent-history move recovery remains manual.
W15 retains broader external-action/large-mailbox qualification; W16 retains
conversation aggregation; W33/W34 retain physical-device and load acceptance.

W19 provider Drafts mirroring is now the sole active implementation task. Start
with bounded tracked-copy protocol operations and synthetic tests, then durable
version snapshots, conflict/recovery state, user-visible status and owned-mailbox
qualification. PostgreSQL remains the draft authority. Never remove unknown
provider drafts or replay an uncertain APPEND. No AI or notification gate changes.

### W19 — Append-only provider draft protocol checkpoint

Continue on `feat/W19-draft-provider-protocol`. The new disconnected adapter
checks the exact selectable Drafts path, UIDPLUS, folder epoch/UIDNEXT and any
tracked original's bytes, size and Draft/not-Deleted flags before one APPEND.
It clones MIME and original identity before asynchronous work, requires a durable
preflight callback, and checkpoints a valid APPENDUID before verifying the new
copy. Unknown responses are not replayed. Verification failure retains the exact
acknowledged identity as pending; neither pending nor unknown allows retirement.
Each copy is capped at 40 MiB, with at most two bounded raw fetches. No SMTP,
STORE, COPY, DELETE or EXPUNGE seam is exposed, and old copies remain untouched.

Independent review identified loss of acknowledged mapping on verification
failure; that is fixed with a required checkpoint callback and pending result.
Re-review found no remaining blocker for this disconnected increment. Tests cover
lost acceptance responses, changed/absent originals, invalid mappings, missing
Draft flags, callback failure, mutable provider cursors, caller byte/identity
mutation, invalid paths/identities and size limits. Lint, typecheck, 73 unit and
54 integration tests and worker build pass. Duplicate cloud-synced generated
Next type files were quarantined before the final successful typecheck. Web/UI
code is unchanged; browser tests and web build were not rerun for this adapter.

`docs/DRAFT_PROVIDER_SYNC.md` records the protocol and remaining durable queue,
MIME, conflict/recovery, targeted retirement, UI and owned-mailbox acceptance.
No schema or live-worker wiring is included; production remains PR49. W19 stays
in progress. Source and staged secret scans precede publication.

### W19 — Shared validation and local draft MIME snapshots

PR51 `51780328ac1358a4c4b49114e2dfb77f56980dae` passed exact push CI
`52670986199`. Continue on `feat/W19-draft-snapshots`: existing MailDraft and
attachment validators now live in the domain package, with web compatibility
exports and unchanged validation. The worker can serialize a bounded private
MIME snapshot locally, retaining Bcc, Unicode, reply references and byte-exact
attachments. Blank-recipient drafts work; incomplete recipients remain local
without silent rewriting. Reply source authorization/binding stays the caller's
responsibility, separate from optional wire threading headers.

Independent review caught valid replies without a usable Message-ID being
rejected. The serializer now accepts verified app sources without inventing
threading headers, with a dedicated regression test. Re-review found no remaining
blocker. Validation: lint/typecheck, 77 unit tests (including the final targeted
worker rerun), 54 integration and 29 Chromium tests pass (one opt-in performance
case skipped), web/worker builds pass, and npm audit reports zero vulnerabilities.
The original SMTP Bcc/attachment checks still pass. No new UI screenshots are
needed for this nonvisual change. Source/staged secret scans precede publication.

This remains disconnected preparation: no migration, provider mutation, live
activation or completed Drafts interoperability claim. Next is the durable head
and immutable attempt history, with consistent lock order, generation fencing,
atomic send/discard tombstones and separate cleanup state. Production stays PR49.

### W19 — Durable mirror ledger foundation

PR52 `357c3a92061300ccfd227ab2c05efa9bdcabb18f` passed exact push CI
`52671658799`. Continue on `feat/W19-draft-mirror-ledger` with separate desired
heads and immutable provider attempts. Draft deletion does not cascade away
provider evidence. Heads cannot regress or resurrect removed drafts; attempts
retain actor/version/bytes/target and write-once submission evidence. Initial
creation requires queued state, matching scope/path and current desired append
actor/version. Retirement can target only a verified completed app copy.

Independent review identified initial-state/path gaps and JSON numeric formatting
bypassing a text uniqueness key. Creation guards and canonical numeric indexes
now close those gaps, with regressions. Re-review found no remaining blocker for
this disconnected foundation. Database tests cover concurrent queue creation,
cross-scope rejection, altered evidence, malformed/null/fractional identities,
wrong mapping, durable tombstones, source draft deletion, transition/replay
rejection, untracked/duplicate retirement and numeric identity equivalence.

Migrations 0026–0029 passed on the existing isolated test DB and from scratch in
a separate temporary DB (all 30 migrations); scratch DB removed. A generated
expression-index parenthesis error was fixed before successful migration and
publication. Schema generation reports no drift. Lint/typecheck, 77 unit and
55 integration tests and both builds pass. Browser tests were not repeated for
this nonvisual, disconnected schema increment; PR52's full suite is recorded
above. Source/staged secret scans precede publication.

No live schema change or worker/web hook is included. Next: scoped bounded
services, atomic save/send/discard integration, exact-attempt fencing, recovery
and visible status before enabling provider drafts. Production remains PR49
with 26 migrations; W19 is still the sole active implementation task.

### W19 — Atomic app draft/mirror transactions

PR53 `1a20f79009db3d08963ec8eb286c10ff878d65aa` passed exact push CI
`52673003874`. Continue on `feat/W19-draft-mirror-transactions`. Existing mirror
heads now follow save/send/discard transactions even while provider processing
is paused. Saves advance desired version/actor and cancel only unsubmitted
appends. Submitted evidence and queued retirement survive. Sending blocks on
submitting/pending/uncertain/conflicted sync, then records outbox and removal
state atomically. Discard retains uncertain evidence, and late saves cannot
resurrect removed/missing mirrored drafts.

Independent review found an exact lost-response discard retry returning a false
conflict. A scoped removed-head check now precedes absent-row version comparison;
the original ID/version retry succeeds without modifying evidence. Re-review
found no remaining blocker. Integration covers two editors, viewer/owner-without-
grant and cross-mailbox denial, immutable earlier attempts, paused-workflow
removal, repeat sends/discards, preserved retirement and a concurrent save/send
race. Lint/typecheck, 77 unit, 56 integration and 29 Chromium tests pass (one
opt-in performance case skipped), and both builds pass. Numbered cloud-sync
copies of generated Next type files caused repeated duplicate declarations;
a narrowly scoped TypeScript exclusion now leaves canonical types and source
checked, and builds pass with those duplicate files present.

No new mirrors are registered and provider processing remains disconnected.
No migration is added in this increment. Production remains PR49; before a
future deployment this code requires the ledger migrations from PR53. Next:
bounded registration/attempt preparation and worker callbacks, followed by
recovery/status UI and owned-provider qualification. Source/staged secret scans
precede publication; W19 remains active.

### W19 — Bounded worker preparation and cleanup lifecycle

PR54 `2fcc74d39dd91fa8ae8035c695704a4dce236aaa` passed exact push CI
`52673845559`. Continue on `feat/W19-draft-mirror-worker`. Scoped preparation
captures immutable MIME/account/version/actor evidence, with quiet/rate/storage
limits. Pre-append callbacks recheck current rights and exact attempt identity;
late acknowledgements survive revocation/removal without authorizing new writes.

Independent review found discard-during-replacement cleanup and indefinite raw
retention gaps. A serialized continuation now drains every eligible verified copy,
and migration 0031 permits one-way reclamation only after safe terminal evidence.
A seven-day, 100-row bounded service preserves immutable receipts and unresolved
bytes. Limits count resident bytes, not reclaimed historical sizes. Seven-day
retention can still temporarily stop provider mirroring at capacity; documented
as a visible status requirement for the upcoming UI. Re-review found no remaining
blocker for this disconnected increment.

Migrations 0030–0031 pass on the isolated DB and all 32 migrations pass from scratch
in a temporary DB, subsequently removed. Schema generation reports no drift.
Lint, typecheck, 77 unit tests and both builds pass. Focused database regressions
cover concurrent registration, actor/account fencing, revocation, late completion,
exact receipts, removed-head preservation, two-copy retirement continuation and
safe reclamation/no byte restoration. All 57 integration tests pass. No UI behavior changed; browser tests were not repeated.
Source/staged secret scans precede publication. Production remains PR49 with 26
migrations; W19 remains active. Next: targeted retirement/reconciliation protocols,
worker scheduling, recovery/status UI and owned-provider interoperability.

### W19 — Targeted retirement and absence reconciliation

PR55 `aa21471163be6cf591d7034e943788176b998592` passed exact push CI
`52675361259`. Continue on `feat/W19-draft-retirement`: exact-copy inspection and
retirement now compose with durable current-rights/attempt checks, unknown-state
completion and atomic cleanup continuation. A pre-existing absent UID checkpoints
its no-write outcome so it can release the queue safely. Late completion can
survive mailbox disable; revoked actors do not continually regenerate cancelled
cleanup attempts.

Independent review caught a possible mailbox-wide EXPUNGE fallback inside pinned
ImapFlow when CAPABILITY changes during STORE. The app now uses an isolated,
validated single-UID command bridge with no broad fallback. A real local TLS
transcript test exercises normal cleanup and capability withdrawal, preserving an
unrelated Deleted message. The pinned internal executor is a documented dependency
upgrade risk requiring source review and wire regression. Review also caught the
queued already-missing outcome; actual protocol/ledger composition now covers
checkpoint, no deletion, unknown completion and idempotent continuation. Final
re-review found no remaining blocker for this disconnected increment.

Lint/typecheck, 82 unit and 58 integration tests, and both builds pass; the final
absence fix has an additional focused six-test rerun. No migration or web UI
change is included; browser tests were not repeated. Source/staged secret scans
precede publication. Production remains PR49, provider drafts disabled. W19 stays
active: next is bounded worker orchestration, recovery/status UI and owned-provider
interoperability before any live activation.

### W19 — Restart-safe bounded attempt processing

PR56 `0be19aa74d74cd9369d74405b51e608373464e19` is the remote base; its
push CI `52676430759` was still running at this checkpoint. Continue on
`feat/W19-draft-orchestration`. The disconnected worker queue composes append,
inspection, retirement and ledger callbacks under the existing mailbox advisory
lock. It handles one due attempt, durably schedules backoff before connecting,
and marks surviving submission checkpoints unknown after restart. No uncertain
write is replayed. Known identities are observed read-only; conflicts remain
active for manual review. Actor/account checks precede connection and current
write authority is rechecked by the ledger callbacks.

Independent source review found no blocker. A real-DB/synthetic-provider test
covers concurrent consumers, 120 idle cycles without provider calls, lost APPEND
and delete acknowledgements, pending verification recovery, restart uncertainty
and revoked access. Lint/typecheck, 82 unit and 59 integration tests plus worker
build pass. No web/schema changes; web build/browser tests were not repeated.
Source/staged secret scans precede publication. Main-loop registration, explicit
folder mapping, retention scheduling, visible status/recovery controls and owned-
provider acceptance remain open. Production stays PR49; W19 remains active.

### W19 — Version-aware composer sync status

PR56 `0be19aa74d74cd9369d74405b51e608373464e19` and PR57
`a766945a51d097c86e360a41891ca642613f820b` passed exact push CI
`52676430759` and `52676944829`. Continue on `feat/W19-draft-sync-controls`.
The composer now displays current scoped provider-copy status separately from
app saving, including a clear sending pause for unresolved sync. A metadata-only
status operation enforces compose grants and exposes no MIME/provider identities.
Visible/focus/online polling is bounded, abortable and does not reload body data.

Independent source/screenshot review found stale confirmations surviving another
device's edit. Save/reload now invalidates prior status, responses are fenced to
the requested version, and version mismatch preserves local input with an explicit
reload notice and send pause. Browser regression holds an old status response over
a new save, then simulates another device's save; no old confirmation or automatic
input replacement occurs. Final re-review found no remaining blocker for this UI
increment. Existing branding and compact mobile controls are retained.

Lint/typecheck, 82 unit, 59 integration and both builds pass. The final complete
Chromium rerun passes 30 tests (one opt-in performance case skipped), including
280/320/360/375/390/414/430/768/1280 containment, both themes, reduced motion and
axe checks. Screenshots: `docs/evidence/W19-draft-status/review-320-light.png`
and `review-320-dark.png`; unrelated regenerated evidence restored. Live public
health also returned status ok; no deployment occurred. Source/staged secret scans
precede publication. W19 remains active: folder mapping/registration, scheduling,
owner recovery and live owned-provider acceptance are still open.


### W19 — Explicit owner configuration and bounded scheduling

Continue on `feat/W19-draft-configuration`, based on PR58
`6e5d5424a0e4b85827a68e8457b268d39c573473`. Its exact push CI `52677973078`
failed only the new draft-status browser fixture: it used the main DATABASE_URL
while Playwright's app used webmail_test. Both new fixtures now explicitly select
webmail_test like the existing suite. A focused two-test rerun with DATABASE_URL
pointing to the non-test database passes; lint and typecheck pass again. This
corrects fixture isolation rather than weakening the UI assertion. The failed
base SHA is not release-qualified; the new checkpoint needs its own exact CI.

Migration 0032 adds default-off mailbox settings, selected folder, due cursor and
preparation state. Recent authenticated owners also need explicit compose access.
Configuration and processing share the mailbox lock. Existing unresolved mirrors
freeze folder changes; pause preserves data. The main worker gates bounded
preparation, reclamation and one-attempt processing on both global and mailbox
settings. UUID pagination progresses beyond incomplete drafts. No global flag
or production configuration has been enabled.

Independent review found that paused work could still look active in the UI.
Explicit paused/paused-review statuses now preserve the backend send block for
uncertain submissions. Re-review, including both 320px owner screenshots, found
no remaining blocker for this increment. Configuration, cursor fairness and
paused-worker zero-provider-call regressions pass. Existing local validation:
82 unit, 61 integration and 31 Chromium tests pass (one opt-in performance test
skipped), both builds pass; all 33 migrations pass from scratch and schema has
no drift. Screenshots cover owner configuration in both themes; browser checks
cover 280–1280px containment and axe. Source/staged scans precede publication.

Production remains PR49 with 26 migrations and provider drafts disabled. W19 is
still the sole active task: owner conflict recovery and owned-provider acceptance
remain before activation. This checkpoint does not complete the whole project.

### W19 — Permanent owner recovery without provider mutation

PR59 `d928a4cb6ec9c252995516af92995c494e00e709` passed exact push CI
`52680073190`. Continue on `feat/W19-draft-recovery`. Recent authenticated owners
with explicit compose access can permanently stop mirroring one reviewed draft,
retaining provider copies and immutable uncertainty evidence. The operation uses
the mailbox lock, exact version and idempotent request/actor binding. It never
sends or deletes mail. Detached heads are excluded from preparation, provider
processing and cleanup; late acknowledgements remain recordable without new
writes. App save/send retain normal authorization, version and outbox guards.

Migrations 0033–0034 add immutable detachment evidence, submission guards and an
audit action. Both pass locally; all 35 migrations pass in a fresh temporary DB,
subsequently removed. Schema generation reports no drift. The initial local
migration command lacked DATABASE_TEST_URL; rerunning with the explicit isolated
migrator connection succeeded. No production migration occurred.

Independent source and 320px light/dark screenshot review found no blocking
finding. The real-DB cross-web/worker regression covers unauthorized owners,
wrong scope, stale versions, busy mailbox lock, exact retry/changed-payload denial,
audit once, immutable metadata, zero provider calls, late receipt retention,
no retirement/reclamation of remaining copies, and exactly one reviewed outbox
intent. Browser tests cover explicit keyboard confirmation, persistent warnings,
unchanged draft text/provider evidence, axe and 280–1280px containment. Screenshots:
`docs/evidence/W19-draft-status/recovery-320-{light,dark}.png`.

Full regression exposed an older collaboration fixture racing the collaborator's
close/save against the stale editor. It now waits for close completion and the
actual persisted body before asserting a conflict (either proactive version notice
or save rejection). Three repeated focused runs pass. Final lint/typecheck,
82 unit, 62 integration, 31 Chromium tests (one opt-in skip) and both builds pass.
Unrelated regenerated screenshots restored; source/staged scans precede publication.

Live services remain active and health is ok, with 24 GiB available disk. Production
still runs PR49; provider drafts remain disabled. Keep the compatible web/worker
and schema after detachment or disable provider drafts on rollback. Unresolved
copies retain storage and may reach bounded capacity; folder remapping remains
conservatively frozen. W19 remains active for owned-provider interoperability,
external-edit handling and release activation. Whole-project acceptance is open.

The initial history scan encountered a space-suffixed duplicate Git reference
and scanned zero commits; that result was not accepted as validation. Preserved
the invalid reference in ignored private quarantine, then `git fsck` passed and
the repeated history scan examined 86 commits with no findings. Staged scan also
passed. Canonical branch references and history were not rewritten.

### W39/W19 — Draft controls and recovery deployed, provider gate off

PR60 `2870dec7c2651b8abd74befe0fd1750aa14edd02` passed exact push CI
`52681085932`. A private source archive was hash-verified on the existing server.
Pre-build and pre-switch database backups passed archive listing. The Linux
web/worker builds passed; all 35 migrations applied. Both services now run the
new release and public/loopback health checks pass. Observed memory was about
49 MB web and 45 MB worker, with 23 GiB free disk. No temporary SSH key was added.
Global provider draft processing remains off; no AI/notification gate changed.

Owned-provider qualification is deliberately isolated: stop the sole worker,
refuse unrelated draft attempts, name only the new synthetic draft, use exact
provider identities, restore settings conditionally under the mailbox lock, and
revoke temporary sessions. Independent script review caught a mailbox-wide queue
selection risk and concurrent-settings overwrite risk before execution; both
were addressed. DreamHost advertises UIDPLUS, IDLE and one special-use Drafts
folder. This capability observation does not establish an IDLE scheduler design.

The first synthetic provider APPEND completed and its exact copy was verified by
the ledger. The additional MIME assertion then failed: the fixture repeated the
same address across To/Cc/Bcc, while shared validation intentionally deduplicates
recipients across groups. The worker restarted, temporary principal was disabled,
session revoked and mailbox mirroring returned to disabled. Read-only inspection
confirmed one completed append with its receipt; no unknown operation was replayed.
The qualification will resume that exact verified fixture, use normalized recipient
expectations and distinct reserved test Cc/Bcc on its second draft revision. No SMTP
send has been performed during this qualification. Replacement/discard acceptance
is pending; provider draft mirroring is not yet release-enabled.

The exact-fixture resume passed: existing v1 MIME verified without re-appending;
v2 preserved distinct To/Cc/Bcc fields and byte-exact attachment; replacement
removed only the tracked old UID after verifying the new copy; app discard
retired the remaining tracked copy. Exact folder epoch/UID checks confirmed both
old copies absent. No SMTP sends occurred. Original mailbox settings were restored,
temporary session/principal/grants removed and durable receipts retained. The
worker restarted. Global provider draft processing remains disabled pending the
remaining external-edit/observation acceptance; this is not full W19 completion.


### W19 — Bounded read-only observation of completed provider drafts

Continue on `feat/W19-draft-observation`, based on release evidence PR61
`786bf2ad0a17815cdb29a33458c86f25308ae2a0`. One due current-version copy is
checked read-only per mailbox pass under the shared lock, with durable backoff,
explicit account/access checks and post-read version/actor/removal fencing.
Migration 0035 records observation identity/time and sticky conflicts. Missing or
changed exact copies and identity problems require owner review; transport failure
is distinct. No automatic append, retirement or deletion is authorized by absence.
Conflict guards cover preparation, final submissions, cleanup and manual sends.

The composer shows the last observation time, overdue checks after two minutes,
and unavailable checks. A successful observation is not continuous confirmation;
another client can change the provider before the next check. This cannot guarantee
atomic app/provider send consistency. Manual app sends remain available when only
overdue/unavailable, but detected conflicts block until explicit owner detachment.

Independent source review and actual light/dark 320px screenshot review found no
blocking finding. Regression covers matching, 120 idle scans without connection,
backoff, transport outage, body/flag changes, missing UID, epoch/folder mismatch,
sticky conflicts across saves, send blocking, newer save/send result fencing,
detached exclusion and revoked compose access. Browser checks cover timestamp,
overdue/unavailable transitions, both-theme axe and narrow containment. Evidence:
`docs/evidence/W19-draft-status/observation-320-{light,dark}.png`.

Lint/typecheck, 82 unit, 63 integration and 31 Chromium tests pass (one opt-in skip),
as do both builds. All 36 migrations pass from scratch in a removed temporary DB;
schema generation reports no drift. Unrelated regenerated screenshots restored.
Source/staged scans precede publication. Live remains PR60 with 35 migrations and
provider drafts disabled. Next: exact CI, deployment and owned external-edit
qualification before activation. W19 remains the sole active task.

### W39/W19 — External-edit observation deployed and owned-provider recovery verified

PR62 `70e53da1aac136d149e46cd79434df6f96a5140b` passed exact push CI
`52682829398`. The source archive was hash-verified on the existing server;
pre-build and pre-switch backups passed archive listing. Linux web/worker builds
passed and migration 0035 brought production to 36 migrations. Both services and
public/loopback health checks pass. Actual web/worker process environments were
checked without displaying secrets; provider draft processing remains off.

An independently reviewed isolated owned-provider test mirrored one new synthetic
draft and recorded a matching observation. It simulated an external client by
appending and byte-verifying a changed copy, retaining a private receipt, then
retiring only the exact original synthetic UID. The app's read-only observer
flagged the missing original; authenticated HTTPS send returned conflict and
created no outbox intent. The owner's exact detachment retry was idempotent.
Subsequent app edit/discard preserved the changed external copy byte-for-byte;
no replacement or cleanup authority was invented from its copied app headers.
No SMTP mail was sent in this test. One clearly named synthetic external draft
is intentionally retained in provider Drafts for inspection. Original settings
were restored, temporary principal/session/grants and remote script removed, and
normal worker operation resumed. Public health remains ok.

Mirrored sending, ordinary scheduled processing and activation are the remaining
W19 release checks. The next delivery check uses one reviewed owned-recipient
intent through public HTTPS and observes normal service delivery; it does not
invoke a mailbox-wide sender from the test script. Other users' normal queued
messages remain normal service operation, not test-selected work.

The mirrored-send check passed through normal service operation: one exact reviewed
owned-recipient intent was queued via two identical HTTPS requests, the worker
recorded SMTP acceptance/Sent storage, and normal polling exposed the received
message in Inbox. The provider draft preserved reply headers and the attachment;
public attachment download was byte-exact. Only its tracked draft copy was retired
after sending. The temporary owner session and remote script were removed; send
receipt and synthetic mail remain. No manual SMTP queue selector or blind retry
was used. Independently reviewed test changes removed that potential selector race
before execution.

Pre-activation inspection found zero enabled mailbox mirror settings and zero
saved app drafts in the owned test mailbox. The feature gate is now enabled on
both web and worker through explicit private service overrides; health checks pass.
Mailbox configuration remains separately gated. Scheduled owned-mailbox save and
discard qualification is next; no other mailbox is being enabled.


Normal scheduled processing passed with no direct queue/transport invocation:
the synthetic draft reached a verified provider copy after 64,496 ms and normal
scheduled discard cleanup completed after 60,786 ms. These are single observations
on one small owned mailbox, not percentiles or a large-mailbox freshness guarantee.
The explicit provider folder setting remains enabled for the owned test mailbox;
no other mailbox was enabled. Temporary owner session and remote script were
removed. Both services and HTTPS health remain good. The last qualification sent
no mail; the preceding mirrored-send qualification sent one owned test message.

Independent completion-scope review confirms W19 must stay in progress: the
playbook and earlier tracker evidence still require edit leases and conflict
comparison. Optimistic version rejection/reload preserves data but does not fulfill
those written controls. Continue W19 with lease acquisition/renewal/expiry,
competing editors/revocation/reconnect and an accessible comparison retaining local
edits. Keep version validation authoritative. W15 broader-provider/large-mailbox,
W33 physical-device and W24 actual owner review remain separate open acceptance.

### W19 — Shared editing reservations and conflict comparison (in validation)

Branch `feat/W19-draft-collaboration` builds the remaining written collaboration
controls on PR63's activated provider release. Migrations 0036–0037 add complete,
actor-bound hashed reservations; server-side scope/grant locks, database expiry,
fresh-generation reacquisition and existing optimistic versions fence writes.
The composer uses per-tab memory-only tokens, visible/online renewal, explicit
close release and a responsive comparison dialog retaining local inputs.

Independent review identified and resolved two races before publication: reusing
an expired token allowed delayed old requests to affect a new reservation; and
StrictMode duplicate initial reads could replace newly typed content. Fresh-token
reacquisition and initialization generation fencing address these. Reviewer
rechecked the changes and found no further source blocker; browser/source final
review and full regression results remain pending. The focused database lease
integration passes competing tabs, expiry, delayed write/release, stale versions,
revocation, scope isolation, lease constraints and idempotent reviewed send.
Initial browser failures exposed fixture ordering and navigation assumptions;
those fixtures now wait for the actual blocked state and close before navigating.
Do not interpret this in-validation entry as deployment or W19 completion.

A further reviewed ABA case now has a separate acquisition revision: an old
acquisition cannot reactivate after an intervening reservation was acquired and
released without a content edit. Database regression verifies this exact sequence.
The browser fixture also holds the obsolete initial read until after typing.
Long attachment filenames exposed background composer overflow at 280 px; wrapping
and constrained removal controls are included in this increment. Final runs pending.

Final collaboration validation passed: `npm run lint`, `npm run typecheck`,
`npm run test:unit` (82), `npm run test:integration` (64), full Chromium suite
(32 passed; one opt-in performance test skipped), `npm run build` and
`npm run worker:build`. The isolated scratch database applied all 38 migrations;
`npm run db:generate` reports no drift. No dependency change. Initial typecheck
raced Next's generated-type startup; final sequential run passed. Browser fixture
updates wait for completed close/release and computed theme color before audits;
the former duplicated editor fixture now lives in the dedicated collaboration test.

Independent reviewer inspected source and four actual light/dark screenshots in
`docs/evidence/W19-draft-collaboration/`; no remaining source/UI blocker. Coverage
includes delayed initial response preservation, outage recovery, competing tabs,
stale comparison rejection, exact attachment preservation, 280–1440px reflow,
320x430 keyboard decision reachability and zero axe violations in both themes.
Tracked unrelated regenerated screenshots were restored. Source/staged secret scans
precede publication. Production remains PR62 with 36 migrations until exact CI and
deployment. W19 remains the sole active task pending that live qualification.

Final scope review also identified the playbook's save-on-blur requirement.
It is now implemented through the existing guarded save path. Explicit button
intent is captured before pointer blur, including browsers with a null focus
transfer target; button actions retain their own save/discard sequence. Global
pointer-up/cancel and window-blur cleanup prevent a stuck intent. Browser tests
pause all timers and verify blur persists text before debounce can run, then
simulate a null-target blur followed by one Send click and verify exact queued
text. The final full browser suite again passed 32 with one opt-in skip; lint,
types and both builds passed after this change. AI approval-hash invalidation
remains explicitly gated under AI tasks; manual sends review the saved version.

### W19 — Bounded reservation result payload

Before activating PR64, review found that reservation acquire/renew/release read
the entire saved JSON document, including attachments. `feat/W19-lease-query`
projects only row identity/version and reservation metadata for those operations;
content-changing operations retain their full checks. Mail-format scope and row
locking remain enforced. A synthetic 1 MiB attachment regression records and
replays each actual locked acquire/renew/release SELECT and verifies every returned
row envelope stays under 2 KiB. This bounds PostgreSQL-to-application transfer;
PostgreSQL may still access/decompress the JSON for the format predicate.

Independent source review found no correctness blocker. Full integration (64),
focused owner/comparison browser checks (2), lint/types and both builds passed;
the expanded three-operation result-envelope check also passed. PR64's full
32-browser/82-unit evidence remains applicable to unchanged behavior; exact
follow-up CI must pass before deployment. No schema/dependency change in this fix.

### W39/W19 — Shared composer release deployed; manual W19 acceptance complete

PR64 `faefedf8e93ecd0e7361d27b116c3c1b17b0c457` passed exact push CI
`52692303237`. Follow-up PR65 `d57ba528a5c32b20500215af34bd463036b2c18a`
passed exact push CI `52692966491` and is the deployed release. The source archive
SHA-256 `a5f0af34334efbc2f905e7f04b5536f36b627ffdbffc03a8ef2ecf8865f32a8d`
matched on the server. Pre-build and pre-switch database backups passed archive
listing; Linux web/worker builds passed. Additive migrations 0036–0037 brought
production to 38 migrations. Existing provider draft and move gates were preserved.
Both services and public/loopback health pass. Observed service memory after
qualification was about 55.9 MiB web and 48.3 MiB worker; pre-build disk free was
23 GiB. Normal mail polling resumed after the bounded build pause.

An independently reviewed owned HTTPS smoke used two temporary sessions of the
existing explicitly granted owner and one synthetic app draft. Every version
retained an unfinished address, preventing provider snapshot preparation. Public
checks verified competing reservation/write rejection, release and new acquisition,
old acquisition replay rejection after an intervening reservation, exact reviewed
version saving and discard. No outbox intent or provider attempt was created;
SMTP sends and provider writes were both zero. Both temporary sessions were
revoked and the remote test script removed; a private metadata-only receipt remains.
No temporary SSH key was used. Refresh the browser to load the new controls.

Independent scope review reconciled the historical W19 gaps: persisted discovery,
attachments, exact versioned manual sends, provider mirroring/recovery, editing
reservations, comparison and blur saving now have implementation, regression,
review, pushed checkpoints and owned live evidence. W19 is done for this manual
composer scope. AI approval-hash invalidation remains explicitly gated under
W21/W27; W24 actual owner review and W33 physical-device evidence remain open.
Completion count is now 11/40, not complete project acceptance.

### Next sequence — W16 complete conversations

W16 becomes the sole active implementation task. It is the earlier unresolved
mail-storage dependency before W18's unified/bookmarkable view architecture.
Implement actual mailbox-scoped conversation identity, aggregation/presentation
and explicit audited split/merge controls, preserving per-message recipients,
attachments, source folders, personal read state and unknown external authors.
The existing bounded Related messages links are useful navigation, not completed
conversation aggregation. Test missing/duplicate IDs, out-of-order history,
ambiguous references, cycles, cross-mailbox/tenant isolation, revocation and
revalidation. Settle the conversation model before making unified list/counts
claim thread semantics. Keep all AI/notification and live-customer gates unchanged.

### W16 — Explicit-reference planning checkpoint

The first conversation-model increment adds a disconnected, deterministic
mailbox-scoped planner. Complete revision-fenced metadata is mandatory; incomplete
headers/inventories and exceeded budgets produce no proposals. Full-MIME hash and
size distinguish equivalent provider copies from colliding Message-IDs. Missing
ancestors connect siblings without subject guesses. Cycles and durable manual
separation bridges block whole components, preserving existing membership.
`CONVERSATION_MODEL.md` records loader, identity, alias and transaction requirements
before wiring. No provider/database/UI behavior changes in this increment.

Eight targeted tests pass, including aggregate count/byte limits. All 90 repository
unit tests, type checks and lint pass on the final increment. Public HTTPS health
returned `status: ok`. Independent review found no blocker in the isolated
planner and required persistence coverage for canonical reuse across blocked
components and substantiated header/inventory completeness. W16 remains the sole
active task, 11/40 done; deployment remains the previously qualified W19 release.

### W16 — Explicit header evidence checkpoint

The planner is pushed as `b4472c36dc0bcf5f647c55f8c77aef121e25a7bd` in
[PR #67](https://github.com/millsbrandon/ai-webmail/pull/67); its exact push CI is
[run 52697531383](https://github.com/millsbrandon/ai-webmail/actions/runs/52697531383)
(pending at this entry). Continue on `feat/W16-thread-header-evidence`.

New MIME imports preserve explicit wire parent independently of References,
including source/completeness/invalidity/truncation evidence. Duplicate fields,
unsupported syntax and exhausted bounds cannot assert complete evidence. Legacy
address backfill now preserves existing full references and thread evidence
instead of replacing them with an envelope's partial parent. Existing manual
reply fields and transport behavior remain unchanged. Historical full-header
backfill and actual conversation persistence/presentation remain open.

Final local checks: 94 unit and 65 integration tests pass, including MIME folded
headers/duplicates/malformed IDs and a no-body-download backfill preservation
fixture. Typecheck, lint, worker build and schema generation pass (no DDL change).
Independent review found an overly permissive identifier grammar; ASCII dot-atom
validation and malformed/unsupported-form tests resolved it, with no remaining
blocker on re-review. No deployment or complete W16 acceptance is claimed.

### W16 — Bounded historical header recovery checkpoint

PR #67 exact push CI passed. Header evidence is pushed as
`39e029f45ab9b9342ff321b4e43922015de4d3f6` in
[PR #68](https://github.com/millsbrandon/ai-webmail/pull/68), with exact push
[CI 52698032325](https://github.com/millsbrandon/ai-webmail/actions/runs/52698032325)
passed. Continue `feat/W16-header-backfill`: known stored messages missing thread
evidence now recover only their bounded top-level HEADER section. A shared cap of
20 reads across folders and the existing 100-update cap bound each poll. Sentinel,
UID and terminator checks distinguish incomplete evidence; recorded permanent
incompleteness is not retried endlessly. Manual reply fields remain preserved.

Local tests pass: 96 unit and 67 integration, including the actual pinned adapter
against a local TLS IMAP fixture asserting header-only PEEK, shared folder budgets,
restart behavior and incomplete response bounds. Typecheck, lint and worker build
pass after correcting a test-fixture-only type error. Independent review found no
blocking issue; persistent header transport failures can still abort a folder
read, so failure isolation is explicitly not claimed. No live mail, external sends
or provider writes were used. No deployment or W16 completion claimed.

### W16 — Header recovery deployment qualification

Historical recovery is pushed as `def9415c2fba959c7e773e338e6e4b78a5edf1da` in
[PR #69](https://github.com/millsbrandon/ai-webmail/pull/69). Exact push
[CI 52698705638](https://github.com/millsbrandon/ai-webmail/actions/runs/52698705638)
passed, including browser/accessibility checks and both builds.

The approved existing-server deployment is active at `mail-def9415`, with 38
migrations. Both pre-build and pre-switch database archives were verified by
listing; Linux builds passed before the switch, and the release archive SHA-256
matched locally/remotely. Existing provider/send gates and service drop-ins were
preserved. The worker resumed after build, both services are active, and public
HTTPS health returned `status: ok`.

An aggregate-only query restricted to the owned test mailbox found 20 stored and
downloaded messages, all 20 with complete thread evidence, zero incomplete and
zero pending. All its folders had succeeded within three minutes. Observed web
and worker memory were 50,868,224 and 45,293,568 bytes respectively (single readings,
not performance percentiles). Qualification performed no SMTP sends or provider
writes; ordinary scheduled recovery used header PEEK only. No temporary SSH key
was created. Private archive, backups and operator scripts remain outside Git.

Continue W16 conversation persistence/reader work. Stable full-MIME identities
will retain membership across folder moves; sealed manual groups will prevent
silent remerge. W16 stays in progress, 11/40 complete. This release does not claim
full conversations, unified thread counts or remaining project acceptance.

### W16 — Durable identity/reconciliation checkpoint (not activated)

Continue `feat/W16-conversation-persistence` from the live-release evidence in
[PR #70](https://github.com/millsbrandon/ai-webmail/pull/70), commit
`93cf58eff2a4ba7ba6ef838ecc77af7e70ad47b4`. Migration 0038 adds four scoped tables
for stable full-MIME identities, provider-copy links, conversations/aliases and
reconciliation state. The worker-only service validates folder revisions under
mailbox lock, bounds metadata before transfer, resumes 100-identity batches,
preserves memberships across moves/reimports and never infers automatic splits.
Sealed groups and transitive blocked-group protection prevent silent remerge.
No worker scheduling, API or reader calls this service yet.

Independent review found no unsafe merge/isolation blocker, but identified two
activation prerequisites: global unknown tombstones can remain pending indefinitely,
and the current 10,000-identity cap covers lifetime retained history. Both are
explicit in `CONVERSATION_MODEL.md`; regression tests retain the unknown identity
and demonstrate conditional recovery from an exact complete restored copy. No
silent eviction or guaranteed recovery is claimed. Next: component-scoped closure
and practical retained-history handling before wiring complete reader aggregation
and audited split/merge. W16 remains active, 11/40 done; production is still the
qualified 38-migration header-recovery release, not this 39-migration local schema.

Validation: all 100 unit and 74 integration tests pass, plus typecheck, lint and
worker build. Fresh scratch-database migration passed all 39 migrations; the local
isolated database was upgraded and schema generation reports no drift. Seven new
persistence integration tests and four merge-planning unit tests cover the behavior
above. Review is source-only by the independent agent; test execution is recorded
from the implementer's runs. Browser/UI behavior is unchanged and not newly claimed.

### W16 — Bounded active-inventory closure

Persistence is pushed as `b7c574b8798517fdf1679650114a5a627ddd022d` in
[PR #71](https://github.com/millsbrandon/ai-webmail/pull/71); exact push
[CI 52700613438](https://github.com/millsbrandon/ai-webmail/actions/runs/52700613438)
passed. Continue `feat/W16-conversation-closure`.

Migration 0039 indexes positive identifier evidence. The loader seeds active
content identities and expands all matching historical keys/duplicate owners and
full existing membership, with cumulative limits before any merge. Unrelated
unknown tombstones remain retained/quarantined instead of blocking active mail.
Matching incomplete history still produces pending; exhausted closure produces
limited. Completeness is explicitly available active inventory plus resolved
historical links, not recovery of all historical correspondence. A 10,001-identity
unrelated archive fixture now allows current grouping; linking that oversized
history correctly preserves membership and reports limited.

Final local checks: 101 unit and 77 integration tests, typecheck, lint and worker
build pass. Fresh scratch migration through 39, insertion of synthetic incomplete
historical evidence, then upgrade to 40 verifies positive-key retention; schema
generation reports no drift. Independent source review found no blocker and
required documenting that missing old identifiers cannot be reconstructed. The
loader uses final closure, not seed rows, for membership planning; regression
coverage caught and corrected that intermediate implementation error. No worker or
UI wiring/deployment yet. Next: scoped thread reader and revision-fenced manual
corrections; W16 remains active, 11/40 complete.

### W16 — Scoped conversation reader checkpoint

Continue `feat/W16-conversation-reader` from PR72, whose exact push CI passed.
Added a granted-mailbox reader with 50-message pages, bounded copy metadata,
on-demand bodies, recipient disclosures and per-copy attachments. Detail queries
exclude attachment bytes. Grouping/folder revision tokens fence pagination;
stale sync epochs show pending readiness. Refresh reconciles personal read state
without relying on a grouping-token change. Worker integration is off by default
under `MAIL_CONVERSATIONS_ENABLED`; manual split/merge remains required before
production activation. W16 is still the sole active task, 11/40 complete.

Independent source review found a preview/action-target ambiguity. Fixed by
synchronously controlling preview in the parent, disabling selected-message
actions while another message is expanded, and requiring explicit selection.
Visual review then found disabled reply controls looked active with the warning
scrolled away; controls now have consistent disabled styling and the preview
notice remains with the toolbar. Regression verifies the selected reply address,
quoted message marker and distinct forwarded attachment bytes, without sending.

Validation: 101 unit and 78 integration tests passed; full Chromium suite 32 passed,
one existing opt-in test skipped. After the visual fix, the focused reader test
passed again across 280, 320, 360, 375, 390, 414, 430, 768, 1024 and 1440px in both
themes, short viewport/landscape, axe, external-reply refresh, unchanged-token
personal-read refresh, stale response, offline and revocation checks. Typecheck,
lint, web/worker builds passed; clean scratch database applied 41 migrations and
schema generation reports no drift. Next production build also typechecks browser
fixtures; an inferred literal type in the fixture was corrected before its pass.
Screenshots and single-observation local timing evidence are in
`docs/evidence/W16-conversation-reader/`; these are not field performance claims.
No external SMTP, customer-mail access, paid AI, SMS or WhatsApp activation.

A further independent screenshot review caught a short-height usability issue:
the fixed toolbar consumed most of a 320×430 viewport. At heights up to 540px the
reader now scrolls its toolbar with the content. The browser regression explicitly
scrolls to an expanded message, its select control and attachment, and verifies
the toolbar no longer consumes the reading viewport.

### W16 — Manual correction implementation (in progress)

PR73 reader checkpoint `5be8cf3a76a60d7504e55e49e06d0acc623f290f` is pushed;
exact push CI 52708784916 passed. Independent final screenshot review found no
remaining reader blocker. Continue `feat/W16-conversation-corrections` with W16
still the only task in progress, 11/40 complete.

Added mailbox-manager split/merge service with locked grant recheck, grouping
and folder revision fencing, all-copy logical identity semantics, sealed boundaries,
alias redirection and atomic metadata-only audit/idempotency. Integration tests
pass for responder/owner denial, revocation while blocked on the mailbox lock,
concurrent same-revision changes, split surviving automatic reconciliation,
merging sealed groups with aliases, retries after later corrections and stale
folder revisions. Full unit/integration checks currently pass (101/79).

Manager UI and scoped subject picker are being qualified. Independent review
caught that a revision-keyed remount could lose an uncertain operation after a
refresh; the control now preserves its immutable retry payload through refreshed
revisions/aliases. Browser retry, split/merge, accessibility and screenshot evidence
remain under validation. No production activation yet.

Final correction qualification: the full browser suite passed (32 passed, one
existing opt-in skip), including committed-but-lost split and merge responses,
refresh through changed revisions/aliases, exact retries, and reconfirmation of
unsubmitted selections after an intervening folder revision. Full destination
subject/sender is readable outside the mobile select. Independent source review
found no remaining blocker after those fixes. Final screenshot review is recorded
in the release checkpoint. Fresh scratch install applied 42 migrations; schema
regeneration reports no drift. Backend unit/integration checks remain 101/79.

An initial full-suite run exposed a background-refresh race clearing an attachment
failure notice while internal edits were open. Action feedback is now independent
of detail-refresh status, retains unsaved edits, and clears on a new message/action.
The focus-refresh regression and final full suite passed. Development-only fixture
selector timeouts were corrected with explicit visible-label-matching select names;
interrupted/overlapping diagnostic runs are not counted as acceptance evidence.

Independent final source and screenshot review found no remaining blocker.
Final web build, typecheck and lint passed after the review fixes; worker build
passed for this checkpoint. Production activation awaits exact-commit CI and the
owned-mailbox release qualification, not a claim of whole-project completion.

### W39/W16 — Conversation release activation

PR74 `6646c3e7b82d6f5e5b0f5ec5fe23e12935a05f99` passed exact push CI
`52710998232` and is now deployed. The source archive SHA-256
`eb6ce66423629d7a102bf69747233bdb6818416be1c889fa2dc10fa7e36e2d1e`
matched on the server. Pre-build and pre-switch database backups passed archive
listing; Linux web/worker builds passed. Additive migrations 0038–0041 brought
production to 42 migrations. Activation verified the sole configured active
mailbox is the authorized owned test mailbox before enabling conversation
reconciliation. Existing send, move and provider draft gates were preserved.
Public/loopback health and both services passed after switching. Rollback restores
the previous compatible units and removes the conversation-worker override.

Post-switch aggregate check confirmed all 20 owned stored messages have complete
header evidence and recent folder sync. Initial grouping qualification is pending
the ordinary worker cycle; W16 is not closed by service health alone.


### W16 — Live conversation qualification complete

The ordinary worker reconciled all 20 owned test messages into 20 logical identities
and 18 canonical conversations, with recent grouping/folder timestamps. The
mailbox correctly reports ambiguous identifier evidence and preserves affected
membership; this is not a claim that every link or all historical mail is resolved.

An authenticated public HTTPS check selected an owned three-message reference-linked
fixture. Its logical count and full provider-copy set matched the bounded header
inventory/reference plan; canonical and alias lookups agreed. Expanding a
non-selected message returned its exact stored body, and its attachment download
matched the stored bytes. The manager destination picker passed explicit-grant
access. Expected grouping was derived from the production reference planner,
whose graph behavior has independent synthetic tests; the small fixture fits the
single-page/per-message-copy limits. The temporary verification session was revoked
and the remote script removed. Provider writes and SMTP sends were zero. No
customer mailbox, AI, WhatsApp or SMS was accessed/enabled. No temporary SSH key
was used.

Independent scope review accepted W16 based on the recorded implementation,
regressions, reviewed screenshots and reported owned-live evidence; the reviewer
did not independently rerun the live smoke. Preserve explicit limits for unsupported
header syntax, incomplete historical evidence, bounded reachable history and
conflicting identifiers. W16 is done for its agreed scope. Count is now 12/40.
W15/W34 broader provider/load, W33 physical-device and W24 owner acceptance remain
open rather than being inferred from this deployment.

### Next sequence — W18 unified views and bookmarkable navigation

W18 becomes the sole active implementation task. Build real authorized unified/all
views, consistent conversation-level counts and bookmarkable mailbox/filter/search
and reader routes over the accepted conversation model. Preserve per-copy actions,
per-user read marks, existing draft reservations/unsaved edits, scoped memory-only
cache, revocation and external-change revalidation. Keep synthetic preview routes
clearly separate. Continue with fixtures, browser back/forward/reload, direct-link
permission denial, narrow-width and independent review evidence before deploying
coherent increments. No provider/customer-data or paid integration gate changes.

### W18 — Bookmarkable inbox navigation checkpoint

Mailbox, folder, search, unread/starred/assigned filters, label, pagination,
selected provider message and Drafts/Outgoing views now round-trip through bounded
validated URLs. Reload and Back/Forward restore the view; search replaces the
current entry while deliberate selections push. Malformed routes fail closed,
message/label IDs require an explicit mailbox, and unavailable mailbox links show
an explicit choice rather than silently selecting another mailbox. Scoped API
grants remain authoritative. List/detail presentation is tied to its route key,
preventing an old body or filter result from flashing under a new selection.

Open composers, internal edits and unconfirmed conversation corrections block
navigation. Shared indexed app history preserves the original destination entry;
rapid queued Back traversals reconcile against the latest position. Restoration
also blocks new navigation after editor close, with a bounded retry budget and
explicit recovery notice if the browser refuses traversal. Full-document exits
retain beforeunload protection. Pre-existing unindexed entries and physical
browser behavior are not claimed qualified. No URL contains draft text/body or
attachments, and no persistent private-mail cache was added.

A mobile test exposed transient page overflow from the reader's 6px entry slide;
the animation now fades without horizontal movement. Synthetic 320px light/dark
screenshots and axe checks are in `docs/evidence/W18-inbox-routes/`. The full browser
suite passed 33 tests with one existing opt-in performance skip, including rapid
double/triple Back, Back/Forward, a refused restoration and close-during-recovery,
original owner-page history preservation, revocation, sending/attachments and
pending correction retry protection. Two older assertions were updated to the
intentional persisted Outgoing view and explicit unavailable-mailbox behavior.
Independent source and screenshot review found no remaining blocker after fixes;
the reviewer did not execute tests. Initial failing/diagnostic runs are not
acceptance evidence.

W18 remains the sole task in progress; completion stays 12/40. Next implement
canonical conversation/alias routes, authorized unified views and consistent
conversation-level list/count semantics. This checkpoint changes no provider,
customer-data, outbound-send or paid-integration gate and is not yet deployed.

Checkpoint validation: `npm run typecheck`, `npm run lint`, `npm run build`,
`npm run worker:build`, and `npm run test:unit` passed (103 unit tests). The
integration run passed 79 tests; no backend/schema changes followed that run.
`npm run test:e2e` passed 33 with one existing opt-in skip. No new migration or
dependency was introduced. Staged/tree and full-history secret scans are required
before the remote checkpoint.

### W18 — Stable conversation entry checkpoint

PR76 (`6ee7400115629dfc859067e5fd6d9fd5ddab7a33`) exact push CI 52716722524
passed. Its validated URL/history foundation is extended with mailbox-scoped
`conversation` URLs. Conflicting provider-message IDs and non-inbox view selectors
are rejected. Merged aliases replace the current URL with the canonical identity.
A paged logical-message entry allows an explicit message choice into the existing
reader; it does not silently choose a reply target or mark metadata-only views
read. The reader exposes the stable conversation link. Removal of a folder copy
still resolves the conversation and another available copy. Missing/revoked scopes
clear content; no persistent mail cache or new backend/migration was introduced.

The real-HTTP synthetic fixture covers 52-message pagination, stale-folder-token
409 recovery, alias replacement, duplicate-copy deletion, explicit selection,
foreign mailbox denial and revocation. Widths 280/320/390/768/1440 passed in both
themes with long content, no horizontal overflow, >=44px controls and 320px axe
checks/screenshots. Review caught an invalid empty first-page revision token and
undersized unthemed controls; both were fixed and tested. Full browser regression
passed 34 with one existing opt-in performance skip; the focused UI test passed
after the final styling change. Typecheck, lint, web/worker builds and 104 unit
tests passed. Existing 79-test integration evidence applies to unchanged backend
services; no new integration run is claimed. Evidence:
`docs/evidence/W18-conversation-routes/`.

W18 remains active, 12/40 complete. Next: unified authorized views, conversation
list/count semantics and sign-in return navigation, then release qualification.
These two navigation checkpoints are not yet deployed. No provider/customer-data,
external-send or paid integration gates changed.
Independent final source/screenshot review found no remaining blocker for this
increment; the reviewer did not rerun tests.

### W39/W18 — Navigation release live

PR77 `9c2bf9b334be520e312242ffc33caba21d6a1481`, including PR76, passed exact
push CI 52717893272. The committed archive was transferred with matching SHA-256
`7dc6d6eaaa4de0f254ec598a6c90b5bf262bd385543c1d96f35893c0b300d5ae`.
A verified database dump and unit-file rollback copies preceded the Linux build;
the old web service stayed available while the worker paused for build memory.
The current release is active for web and worker; public HTTPS health passed.
No migration or provider gate changed; exactly the owned test mailbox remains
configured. No temporary SSH key was used.

The first public qualification observed pending grouping after the worker pause;
its temporary session was revoked and that run is not acceptance. After the
ordinary poll refreshed, aggregate folder/grouping timestamps were recent.
The repeat authenticated HTTPS check passed three inbox/canonical/alias page
responses, exact owned three-message grouping, manager picker, canonical alias,
non-selected body and attachment-byte equality. The known conflicting identifier
evidence remains correctly ambiguous. Provider writes and SMTP sends were zero;
the temporary session was revoked and the remote verification script removed.
This verifies public routing/API behavior; interactive history was tested by the
synthetic browser suite, not claimed as a live physical-device check.

### W18 — Unified conversation views checkpoint

The mailbox picker adds All mailboxes; each folder offers Conversations. Unified
and scoped conversation views support Inbox/all synced folders, bounded search,
unread, stars, assignments, optional scoped label filters and URL-backed pages.
A shared authorization helper retains active account, active mailbox,
organization membership and explicit read-grant checks. Owner status supplies no
content grant. One repeatable-read query applies matching-copy filters before
both grouping and counts, deduplicates logical identities and preserves mailbox
boundaries. Ungrouped messages remain visible with an explicit pending count.
Rows contain metadata only; bodies/attachments remain separately authorized.

Client state is keyed by session, current grants and query, with aborted stale
requests and no persistent mail cache. Grouped rows open stable conversation
entry; ungrouped rows open the selected message. Folder counts now explicitly say
messages. All-folder scope includes Sent, Drafts and Trash. The 10,050-result
browse cap is explicit; totals remain accurate and prompt narrower search.
Offset pages are successive live snapshots, not revision-fenced pagination;
concurrent mail can shift boundaries. Counts describe matching logical messages
and copies, not complete historical thread membership.

Validation: 105 unit and 81 integration tests passed, including two-organization
scope/owner/revocation coverage and a 10,051-result boundary fixture (70 ms local
first-page sample, not a production performance claim). Full browser suite passed
34 with one existing opt-in skip; three affected count-label regressions passed
after final wording changes. Typecheck, lint and web/worker builds passed.
Independent source/screenshot review found no blocker. Evidence and limits are in
`docs/evidence/W18-unified-inbox/`. No schema/dependency change or live unified-view
activation yet. W18 remains active, 12/40 complete; sign-in return navigation and
final unified release qualification follow.

### W18 — Sign-in return and scope hardening checkpoint

Expired-session and Account links preserve the current validated inbox route in
`returnTo`. Password, passkey and recovery completion keep the existing explicit
Open inbox action, now pointing to that view. Only `/inbox` plus bounded supported
query fields is accepted and rebuilt canonically; external/protocol-relative,
malformed and duplicate return targets fall back to `/inbox`. Grants are checked
again after login; possession of a deep link grants no content access.

A focused review of the unified authorization helper also tightened its internal
scope selection: missing/empty organization IDs fail closed for single-org
callers, and only the explicit cross-org reader enables all-organization scope.
Integration assertions cover this boundary while preserving all mailbox grants.

Validation: 106 unit, 81 integration and 35 browser tests passed (one existing
opt-in performance skip). The real HTTP browser scenario uses a synthetic valid
eight-character password, restores a selected message after sign-in, expires its
session, removes its mailbox grant and verifies no content after reauthentication;
an external return target falls back locally. Existing passkey/recovery/session
browser tests pass. Typecheck, lint and web/worker builds passed. Independent
source review found no remaining blocker, including the explicit scope flag;
the reviewer did not rerun tests. No credential/authentication policy change,
automatic redirect, provider send, schema change or paid integration activation.
W18 stays active pending exact CI and the unified public release qualification.
PR78 `d96bafdd69622062fe62450291358a8d45bd6a0a` exact push CI 52719864379
passed before this follow-up checkpoint.

### W18 — Final route acceptance reconciliation

Independent acceptance review found no additional W18 implementation blocker
once exact CI, deployment and owned unified-count qualification pass. The
playbook now explicitly maps the real `/inbox?...` routes to its information
architecture. Restoration is URL-based (bookmarks/reload/history/sign-in return),
while a fresh bare `/inbox` selects the authorized default. No persistent
cross-session view preference or private search history is claimed. Waiting and
Needs reply remain W23 follow-up/lifecycle work, not completed W18 views.

Final browser coverage expands canonical/unified lists to widths
280/320/360/375/390/414/430/768/1440 in both themes. Unified controls also pass
568x320 and 844x390 landscape, 320x430 reduced viewport, simulated 20px side
insets and 200% root text sizing. Two real-HTTP browser scenarios passed with no
page overflow or off-screen horizontal controls. This emulation does not close
W33's physical keyboard/safe-area/passkey or 400% browser-zoom requirements.


### W39/W18 — Unified release qualification and task completion

PR79 `f7cd998abede80f0f19a64189dc8d8390f42bc9b` passed exact CI 52720731115,
including dependency audit, migration setup, unit/integration/browser checks and
web/worker builds. The committed archive matched SHA-256
`a1c81ffe85384d36ba22992bc4bd54b6d68883b38dd610e01d4ff084a5c50124` after transfer.
Verified database backups, rollback unit copies and Linux builds preceded
activation. Both services run this release and public/loopback health is healthy.
No migration/provider gate changed; only the owned test mailbox is configured.

An authenticated public HTTPS check compared scoped Inbox and all-folder
conversation counts against a bounded independent JavaScript grouping of stored
owned-message metadata. Totals, personal unread, logical-message/copy counts and
mailbox boundaries matched; responses contained metadata rather than bodies or
attachment bytes. Five public route responses, canonical/alias equality, owned
three-message membership, manager picker, non-selected body and byte-exact
attachment download also passed. Worker folder/grouping timestamps were recent;
the known conflicting identifier fixture remains explicitly ambiguous. SMTP sends
and provider writes were zero. The temporary verification session was revoked and
the remote script removed; no temporary SSH key was used.

Independent acceptance review found the W18 implementation covers its agreed
search/labels/folders/personal-read and unified/bookmarkable navigation scope once
this qualification passed. Route restoration and Waiting/Needs-reply boundaries
are explicitly reconciled above. W18 is done; count is 13/40. W33 physical-device,
W34 wider performance/freshness, W15 broader provider and W24 owner acceptance are
not inferred complete. W20 is now the sole active task: reconcile internal notes,
attribution, assignments and retained-history acceptance, address genuine gaps,
and qualify the owned workflow before continuing to follow-up scheduling.


### W20 — Internal workflow acceptance complete

Independent source/evidence assessment found the agreed W20 behavior implemented:
capability-scoped notes, author/time attribution, versioned per-message assignment,
active-assignee checks, immutable idempotent retries, conflict/revocation handling,
retained history and unsaved-input protection. Current 81 integration/35 browser
regressions include these workflows; deployed PR40/41 evidence remains applicable
and W18 extends Assigned to me into authorized unified views.

An owned-mailbox public HTTPS qualification on the deployed `f7cd998` release
created one clearly labelled internal release-verification note and repeated its
operation ID: one note and the correct actor attribution were recorded. It
assigned the test message to the existing authorized manager, repeated that exact
assignment request, verified Assigned to me, and restored the original unassigned
state with version checks. The generated reply seed excluded the internal note.
No email was sent, no provider write occurred, and no other mailbox was touched.
The labelled note and assignment audit history remain intentionally recorded;
the temporary verification session was revoked and remote script removed.

This closes the historical vague “broader workflow acceptance” for the agreed
per-message feature. Retained history remains available in scoped storage/API if
a provider copy disappears, but a deleted source is not discoverable from the UI
after closing the reader. A searchable activity archive and conversation-wide
assignment are not silently claimed; neither is required by the accepted
per-message scope. Conversation merges do not reassign internal notes or tasks.
Actual owner workflow acceptance stays W24, and physical-device/AI/notification
gates remain separate. W20 is done; total 14/40.

### Next sequence — W23 scheduling and follow-up safety

W23 is the sole active task. Existing ten-second undo-before-SMTP is qualified;
future scheduled sends and reply-aware follow-up cancellation are not yet
implemented. Build explicit reviewed scheduling over immutable send intents,
bounded dates/timezone display, cancellation before submission, authorization
rechecks, restart recovery and safe conditional follow-up state. Waiting/Needs
reply must derive from those lifecycle facts. Design and test with synthetic
mail/fake transport before any activation. Preserve current idempotency,
Sent-copy reconciliation and ambiguous-delivery no-retry behavior; do not enable
AI auto-replies, paid notifications or external test recipients.


### W23 reviewed manual scheduling increment — 30 December 2026

W23 remains the sole task in progress (14/40 done). Explicit scheduled manual
sending is implemented locally; conditional follow-ups, reply-driven
cancellation and Waiting/Needs reply are not yet complete. See
[evidence and rollback safeguards](evidence/W23-scheduled-send/README.md).

Immutable UTC schedules are bounded to 90 days; both direct and draft enqueue
paths compare retry identity before future validation. The composer resolves
DST gaps/repeated times and shows timezone/GMT/UTC before confirmation. Queued
cancellation, scoped Outgoing pagination, grant/account rechecks, ten-second
undo and separate submission-age recovery preserve manual-send safety. The
original 50-row cancellation visibility issue found by independent review was
fixed and verified with 51 newer records in database and browser tests. Review
of the final focused source/screenshots found no remaining blocker.

Fresh and upgraded isolated databases have all 43 migrations. The full browser
suite passed 36 tests with one existing skip; the final pagination scenario
passed separately. All 108 unit and 83 integration tests passed, as did
typecheck, lint and web/worker builds. No new live deployment or provider send is
claimed by this record. Activation must fence older workers that ignore future
schedules; rollback retains the migration and compatible worker, or stops
sending until queued schedules are safely reconciled.


### W23 scheduled-send deployment qualification — 30 December 2026

Published [PR82](https://github.com/millsbrandon/ai-webmail/pull/82), exact commit
`eb50b6497bb033398f1f637a8bfd979755861a98`. Its push
[CI run 52724594410](https://github.com/millsbrandon/ai-webmail/actions/runs/52724594410)
passed all dependency-audit, migration, lint/type, unit/integration/browser and
web/worker build checks before activation. PR81 records W20 acceptance; these
stacked PRs remain unmerged.

The matching archive checksum was verified on the existing server. A private
pre-build database archive and fresh pre-switch archive passed pg_restore list
validation. Linux locked install and web/worker builds completed with the old
web service available. The worker was paused during build and restarted on its
old release afterward; activation separately stopped it, applied all 43
migrations, and switched web and worker together. The failure path deliberately
leaves sending stopped rather than starting an older schedule-unaware worker.
Public and loopback health checks passed; both services are active on the new
release. Provider/AI gates and mailbox scope were preserved.

Owned-mailbox public HTTPS qualification created one explicitly labelled test
intent scheduled seven days ahead, retried the exact request, read its schedule
in Outgoing and cancelled it before submission. The database showed one
cancelled row, null submission-start timestamp and null delivery result. **Zero
SMTP sends and zero provider mutations.** The cancelled fixture remains in
Outgoing history. The temporary session was revoked/audited and the verification
script removed. No temporary SSH key was used or added for this deployment.

W23 remains in progress for conditional follow-ups and lifecycle views; 14/40
complete. Work continues with synthetic policy/persistence tests and independent
review. Scheduled manual sending is usable now; conditional dispatch is not
exposed or enabled by this release.


### W23 conditional follow-up increment — 30 December 2026

W23 remains the sole task in progress (14/40 done). Explicit manual scheduled
reply drafts now offer an off-by-default condition that cancels on observed
conversation changes. See [safety design](FOLLOWUP_SAFETY_DESIGN.md) and
[acceptance evidence](evidence/W23-conditional-followup/README.md).

Durable waiting intents retain exact reviewed content and bounded logical
baselines; older workers cannot claim them as ordinary queued sends. Successful
post-due provider/grouping proof is bound to current folder revisions and an
opaque encrypted-credential fingerprint. Missing/stale/limited/ambiguous,
gate-off, rotated credentials and unresolved moves hold dispatch. Reconciliation
and manual correction cancel changed conditions permanently before due time.
The mailbox lock fences authorization, cancellation and submission; ordinary
sends progress past held follow-ups. Cap: 100 armed conditions/mailbox and 1,000
logical members/baseline. No model calls, notifications or automatic AI replies.

Independent source/screenshot review caught and verified fixes for protected
move orphans, conversion leaving stale follow-up opt-in, and cancelled intents
showing waiting explanations. Added credential-rotation fencing and regressions
for in-flight and older-web changes. Final review found no remaining blocker.
All 113 unit / 84 integration tests and 37 browser tests passed (one existing
skip); typecheck, lint, both builds and fresh/upgraded 45-migration databases
passed. Final browser tests include real local HTTP retries, conversion, manual
cancellation, observed reply cancellation, both-theme axe checks and narrow /
landscape / keyboard-height / text-size / simulated safe-area cases.

This record is local qualification, not new production or SMTP evidence.
Waiting/Needs reply lifecycle views and cancelled-intent redraft UX remain
unfinished W23 work. Actual provider arrivals after the final poll can race
SMTP; complete/instant reply recognition is not claimed. Migration rollback
retains the waiting states/proof fields and compatible queue management; never
convert conditional work into ordinary queued sends.

### W23 conditional follow-up deployment qualification — 30 December 2026

[PR84](https://github.com/millsbrandon/ai-webmail/pull/84), exact commit
`b661b6cc7309d413b30c4f7ed450160ce1bca7f4`, passed push
[CI 52729934379](https://github.com/millsbrandon/ai-webmail/actions/runs/52729934379)
before activation. The committed archive matched SHA-256
`538cf7f56bf26d070ac22ce48e93658117146b925ea451f0ba0297cc09f7201a`
on the existing server. Verified pre-build/pre-switch database archives and unit
rollback copies preceded activation. Locked Linux install and web/worker builds
passed. Both services now run this release with 45 migrations; public and loopback
health passed. An initial SSH reset occurred before any deployment command ran;
a subsequent connection succeeded. Existing provider/AI gates remain unchanged.

The authenticated public owned-mailbox preview correctly returned 422 for the
known incomplete/ambiguous conversation evidence. This qualifies the deployed
fail-closed preview, not positive live conditional SMTP dispatch. Positive and
post-due dispatch coverage remains synthetic with fake transport. No SMTP send,
provider mutation, customer access or temporary SSH key occurred. The temporary
verification session was revoked/audited and the remote script removed. A later
service check confirmed both active on the new release (about 51/54 MiB current
web/worker memory, a snapshot rather than a sustained-load claim).

W23 remains the sole active task, 14/40 complete. Cancelled-intent redrafting and
Waiting/Needs reply lifecycle views continue; conditional follow-up scheduling is
available only after its scoped fresh-evidence checks pass.

### W23 cancelled-send restoration increment — 30 December 2026

W23 remains active (14/40 done). Outgoing now restores actor-owned cancelled
intents into fresh manually reviewed drafts, preserving exact recipients and
attachment bytes without copying schedule/condition/approval. Durable scoped
receipts prevent retry resurrection after discard/send; concurrent requests
reuse active restorations without resetting edits or reservations. Logical
source provenance permits verified copy replacement; otherwise the UI explicitly
explains unthreaded restoration, including lost-response retries. See
[evidence](evidence/W23-cancelled-redrafts/README.md).

Independent review found lost-response disclosure and late-response navigation
hazards. Both were addressed with content-derived notices and abort/context
fencing. Two database scenarios and real-HTTP browser coverage exercise these
boundaries. Local unit/integration suites passed 113/86; typecheck, lint and both
builds passed. Fresh/upgraded isolated databases have 46 migrations. Final browser
regression and final independent review are recorded at the checkpoint below.
This increment has not yet been deployed. Waiting/Needs reply lifecycle views
remain unfinished; provider/customer/AI gates are unchanged.

Final checkpoint checks: the browser regression passed the other 37 scenarios
with one existing skip. The new delayed-response harness initially missed Back
to inbox before Compose; after correcting that path, its targeted scenario passed
including intervening typing and pending-request grant revocation/reload. This
is 38 passing scenarios across those runs, not a claimed all-green initial run.
Independent final source/screenshot review found no remaining blocker. Historical
screenshots generated by regression tests were restored; only new synthetic
redraft evidence is included. No live send or provider mutation was used.

### W23 cancelled-send restoration live qualification — 30 December 2026

[PR85](https://github.com/millsbrandon/ai-webmail/pull/85), exact commit
`66543e54ce8fb931cf7acd4fad481c91a4a4f6f2`, passed push
[CI 52732983804](https://github.com/millsbrandon/ai-webmail/actions/runs/52732983804),
including the complete browser suite, before activation. Archive SHA-256
`3da9dbd97be73eb3066ad35b86a59f50900cd48950f22554103c6624fd98bad5`
matched after transfer. Verified pre-build/pre-switch database archives, rollback
units and locked Linux builds preceded switching both services. All 46 migrations
applied; public and loopback health passed. Provider/AI gates remained unchanged.

Authenticated owned-mailbox public HTTPS qualification restored the previously
cancelled labelled scheduling fixture into a fresh draft, repeated the exact
request, and confirmed one identity and exact recipients/subject/body with empty
attachments. The draft had no schedule/condition. It was discarded through the
API; the source stayed cancelled with no submission timestamp and no outbox
intent existed for the new draft. Worker execution was paused during this check
and resumed afterward to prevent incidental provider Drafts mirroring. **Zero
SMTP sends and zero provider writes.** The operation receipt remains; the test
session was revoked/audited and verification script removed. No temporary SSH key
was used. Existing byte-exact nonempty attachment coverage remains synthetic.

W23 remains the sole active task, 14/40 done. Waiting/Needs reply implementation
is underway. Independent design review clarified that explicit staff work states
may apply to exact stored canonical membership even when synchronization/grouping
is pending or ambiguous: manual split seals groups while contradictory original
headers can remain ambiguous. The UI must disclose the snapshot and affected
count; unchanged membership hash, current grants, bounded all-or-nothing writes,
copy anchoring, version history and exact receipts remain required. New arrivals
stay unset. This does not relax conditional-dispatch proof or infer customer intent.

### W23 manual Waiting/Needs reply implementation — 30 December 2026

W23 remains the sole active task (14/40 done). Explicit staff work state is bound
to logical members, preserving split/merge history, copy replacement and exact
reimport. Needs reply is manual; Waiting distinguishes manual state from the
current actor's armed follow-ups. Clear never changes send state. Unified/scoped
filter URLs share count/list authorization. See [evidence](evidence/W23-work-views/README.md).

Immutable operation receipts now include affected-member versions/states and
resolved canonical identity. Current grants precede replay; membership/version
hashes and a 1,000-member atomic bound fence mutations. Pending/ambiguous sync is
visible, but manual organization of exact stored members does not claim provider
presence or weaken conditional-send proof. New arrivals remain unset.

Independent review found pending retry identity could be lost on alias changes
or parent refresh errors, and background refresh could silently expand an
unsubmitted selection. Stable original-payload ownership, navigation protection
and explicit scope reconfirmation fixed both. The real-HTTP browser regression
passes those cases, including a merge and failed parent refresh during an
uncertain request. Final focused source and upper/lower screenshot review found
no remaining blocker. All 114 unit and 87 integration tests, lint/typecheck and
web/worker builds passed; fresh/upgraded isolated databases have 48 migrations.
Final browser regression, exact CI and live qualification follow before any
completion claim. No customer data, SMTP, provider mutation or paid integration
was used by this increment.

Final local browser regression passed 39 with one existing opt-in skip. Both
review fixes are covered in the passing real-HTTP scenario; lower controls are
captured in both themes. Historical screenshot churn was restored. Independent
scope assessment found no further substantive W23 feature gap once exact CI and
owned public work-state qualification pass, while retaining conditional delivery's
fake-transport positive evidence and polling-race limits. This is not W24 owner
acceptance or closure of W21/W22's broader approval gates.

### W23 work views live qualification and completion — 30 December 2026

[PR87](https://github.com/millsbrandon/ai-webmail/pull/87), exact commit
`987ed41004c958f5b8f2e8c1cf2490b523465d2a`, passed all exact push
[CI checks](https://github.com/millsbrandon/ai-webmail/actions/runs/52736932636).
Archive SHA-256 `d2822f9e4eb94a70043d6e0906ba0c9d675ec9b5f8b790f296ddab77e39aef9c`
matched on the existing server. Verified pre-build/pre-switch database archives,
unit rollback copies and locked Linux builds preceded activation. Both services
are active on this release with all 48 migrations; loopback/public health passed.

Authenticated public HTTPS qualification selected one untouched conversation in
the owned test mailbox, marked its one stored member Needs reply, repeated the
exact operation, verified one receipt and the scoped filtered list, then cleared
the exact resulting revision. Existing send states and armed count were unchanged.
Worker processing was paused for this check and resumed afterward. Zero SMTP
sends and zero provider writes; clear/history rows remain intentionally. The
temporary session was revoked/audited and remote script removed. No temporary
SSH key was added or used.

Independent final source/screenshot review and completion-scope review found no
remaining substantive W23 gap. W23 is done: 15/40. Positive conditional dispatch
remains fake-transport evidence; live preview proves fail-closed handling and
provider arrivals after the last poll can race SMTP. This does not close W21/W22
AI-approval scope, W24 actual owner acceptance or physical-device gates.

### W24 review packet and independent W25 sequence — 30 December 2026

[Owner review checklist](OWNER_REVIEW.md) consolidates prior live delivery and
attachment evidence, synthetic multi-user isolation tests, actual owner actions
and the missing second isolated mailbox scenario. Metadata-only inspection
verified one active owner with a manager grant on the configured owned test
mailbox. No account or grant was changed. The owner guide's obsolete draft/move
claims were corrected; independent documentation review found no blocker.
W24 remains blocked on the owner's actual review outcome and second approved
isolated mailbox/identity scenario. These are specific evidence gaps, not a
request for ceremonial deployment permission.

D022: Under the owner's continued autonomous implementation direction and
explicit K01–K05 requirements, permit local synthetic W25 engineering while W24
awaits those inputs. G5 exit remains open. The first increment is bounded
plain-text FAQ/template records and deterministic scoped retrieval, source
approval/revision metadata, stale/revoked exclusion, current-policy precedence
and isolation tests. No live ingestion/customer data, external URL fetching,
model calls, billing, auto-send or knowledge-feature activation. Real sources
and SSRF-safe ingestion remain separate acceptance work. Independent reviewer
accepted this narrow sequence; only W25 is in progress.

### W25 disconnected manual knowledge foundation — 30 December 2026

W25 is the sole active task under D022; completion remains 15/40. Added scoped
FAQ/template source revisions, explicit owner approval/expiry, attributable
rollback/revocation, exact operation receipts and deterministic bounded literal
retrieval. No route/UI/worker, external URL, real mail, model or send integration
is connected. See [foundation contract and limits](KNOWLEDGE_FOUNDATION.md).

Independent review requested scoped approved-revision FK, retained approval
expiry and blocked-mutation permission tests. All were added. The tests observe
an actual mailbox lock before owner demotion or grant removal and confirm denial
after release. Current access precedes receipt replay. Synthetic tests cover
candidate/approved separation, same-source replacement, rollback, expiry/future
without fallback, source revocation, isolation, concurrency, wrong-source FK,
literal wildcards, ten-result truncation and retained-history capacity. History
survives normal changes but cascades with source/mailbox deletion; retention
policy and full K01/K02 learning/conditional reasoning remain unfinished.

Fresh/upgraded isolated databases have 50 migrations. Migrations 0048/0049 must
ship together before any data is populated; production remains W23/48. Initial
lint rejected generated snapshot formatting; formatting was corrected before
the final check. Final full regression/build and checkpoint results follow.

Final checkpoint validation: 115 unit tests, 88 integration tests and 39 browser
scenarios passed (one existing opt-in skip). Lint/typecheck, web/worker builds
and all 50 fresh/upgraded migrations passed. Added valid-target past/over-90-day
approval checks also passed in the final focused database run. Independent final
review found no remaining blocker. Historical screenshot churn was restored;
this backend-only increment adds no UI. Source/history and staged secret scans
precede publication. Production remains the qualified W23 release; no new live
knowledge ingestion or activation is claimed. Next: disconnected structured
fact/schedule selection with the explicitly requested synthetic K02 cases,
complete-input guards and provenance, preserving the same D022 boundaries.

### W25 conditional policy selector — 30 December 2026

PR89 `ac9bac03ecf40378294890a96d302a489377ff6b` passed exact push
[CI 52739593095](https://github.com/millsbrandon/ai-webmail/actions/runs/52739593095).
It remains disconnected; no live knowledge deployment/activation is claimed.

The next pure component evaluates complete trusted scoped facts/schedules with
explicit same-condition supersession, approved-authority evidence, exact minor
units and default/event/occurrence-override precedence. Unknown/conflicting/
stale/private/unauthorized input requires review. Venue calendar cutoffs handle
overnight dates without assuming 24-hour days; missing/repeated DST cutoff wall
times fail closed. See [precise semantics](POLICY_SELECTION.md), particularly
whole-trading-date event pricing and the one-occurrence bound.

Independent review caught stale approval allowing a cheaper fallback and extreme
calendar years throwing. Both were fixed and regression-tested. Final focused
review found no remaining blocker. All 122 unit tests, lint and typecheck passed.
No schema, browser route, worker wiring or live integration changed; the preceding
PR89 full database/browser/build CI remains the baseline and exact new CI will
run after publication. W25 remains active, total 15/40. K01 learning, persisted
structured fact review and real schedule/draft integration are not claimed done.

### W25 learning evidence and category prerequisite — 30 December 2026

PR90 `c7228c204180c4fb61bad49cb62c172bbe0fef4d` passed exact push
[CI 52740798186](https://github.com/millsbrandon/ai-webmail/actions/runs/52740798186).
The next disconnected pure contract distinguishes inbound evidence, excluded
contexts and potential candidates from exact human-reviewed actually accepted
replies. Existing outbox rows lack separate review/acceptance-time proof; no
historical eligibility is inferred. See [contract](LEARNING_EVIDENCE.md).

It requires complete trusted snapshots, separate read/learning grants, one fresh
customer context decision, current scoped rules with deny precedence, an allowed
human reviewer and exact final payload/source/revision/time evidence. Private,
business/legal/uncertain, autonomous, unreviewed, partial or ambiguous outcomes
never become shared-policy candidates. Candidate eligibility is not promotion or
permission to call a model/send. Actual classification and durable capture are
not wired.

Independent review found malformed deny targets could disappear, snapshot
completeness was unstated and permit provenance included unrelated reviewers.
All were fixed and tested. Canonical source/revision deduplication also prevents
a new event ID from recapturing the same evidence. Nine grouped new scenarios
and all 131 unit tests pass, as do lint/typecheck. Final focused review found no
remaining blocker. No schema/UI/worker/live change; exact new CI follows
publication. W25 stays active, 15/40. Trusted repository assembly, transactional
persistence/uniqueness, retention and downstream revocation remain next work.

### W25 durable evidence-only observations — 30 December 2026

PR91 `dba286d22725a0e692a9de1d8d6c8df0bb13aef9` passed exact push
[CI 52742069775](https://github.com/millsbrandon/ai-webmail/actions/runs/52742069775).
The next disconnected ledger captures only source-derived digests and bounded
private metadata. Current mailbox grants precede receipt replay; outbox evidence
also requires the original sender. Canonical snapshots deduplicate while each
requester retains their own receipt attribution. Source cache deletion preserves
history; new observations of missing sources fail. Every row remains constrained
to evidence_only, with human review/sender/acceptance-time facts explicitly unknown.
See [ledger contract](LEARNING_OBSERVATIONS.md).

Independent review found transaction-start timestamps could precede the source
state read after a lock wait. Actual insertion-clock defaults/service values and
a held-lock source-transition test fix this. Metadata caps now precede hashing;
source locks preserve preflight consistency. Final focused review found no
remaining blocker. Initial typecheck caught a widened role string in the test
fixture; literal typing corrected it. Fresh/upgraded isolated databases have
52 migrations; production remains W23/48. Final full checks follow before the
published checkpoint. W25 remains active, 15/40; no runtime learning is enabled.

Final ledger validation: all 131 unit, 89 integration and 39 browser scenarios
passed (one existing opt-in skip). Typecheck/lint, web/worker builds and all 52
fresh/upgraded migrations passed. Source/history and staged secret scans precede
publication. Historical screenshot churn was restored; no new UI claim applies.
Independent final review accepted the insertion-clock fix and guarded metadata
inputs. The next prerequisite is durable trusted review/acceptance/source-rule
proof handling; this ledger alone never establishes candidate eligibility.

### W25 atomic manual-review provenance — 30 December 2026

PR92 `e7ecd2366174322f93a340da9d152d590271cad7` passed exact push
[CI 52743858157](https://github.com/millsbrandon/ai-webmail/actions/runs/52743858157).
The disconnected constructor creates a new immediate manual intent and its exact
review proof atomically. It never backfills legacy rows, renews evidence on replay
or recreates a deleted source. Current send grant/session checks precede replay;
attachment identities come from validated actual bytes. Reply headers remain in
the fingerprint when logical context is unknown, without making that context
eligible for learning. See [proof contract](REVIEW_AND_ACCEPTANCE_PROOFS.md).

Independent review found three related concurrency issues: transaction IDs do not
prove insertion ownership; session expiry can occur during unique-conflict waits;
and creation timestamps evaluated before a wait shorten the undo window. The
constructor now owns INSERT RETURNING, throws/rolls back on post-insert expiry,
and timestamps only a newly inserted intent after contention. Actual held-lock
regressions cover all three, plus exact concurrent retries, original timestamp
preservation, outer rollback, grant loss and session/source cleanup. The initial
wait-test observer used transaction-cached activity data; switching to actual
pg_locks verifies that the intended conflict path ran. Final independent review
found no remaining blocker in this disconnected component.

Fresh isolated migration checks passed all 53 migrations. Production remains the
qualified W23 release with 48 migrations. No route, worker, SMTP operation, live
mail ingestion or model call uses this constructor. W25 remains the sole active
task, 15/40 complete. Submission-attempt and adapter acknowledgement proof remain
next prerequisites; full learning/classification/source authority are unfinished.
Final regression and publication evidence follows.

Final validation: 131 unit tests, 90 integration tests and 39 browser scenarios
passed (one existing opt-in skip). Lint/typecheck, web/worker builds and all 53
fresh/upgraded migrations passed. Final post-review integration/build checks
passed; an intermediate formatter failure was corrected. Historical screenshot
churn was restored because this increment changes no UI. History scan passed
119 commits; staged scan and exact remote tree verification precede publication.
Independent final review found no remaining blocker. Next: immutable prepared
submission and exact adapter acknowledgement evidence, still synthetic and
unreachable from live transport until integration review.


### W25 prepared submission and acknowledgement evidence — 30 December 2026

PR93 `20f2701afd5f2a4b2c7890cd98ba22c0eedc6d2e` passed exact push
[CI 52747118222](https://github.com/millsbrandon/ai-webmail/actions/runs/52747118222).
The next disconnected worker helpers bind one immutable immediate-manual attempt
to the exact reviewed payload, rendered MIME, configured sender and complete
envelope. Current grants/credentials and undo/proof validity are rechecked;
scheduled/conditional paths remain excluded. Only a newly committed attempt
returns raw bytes; retries/crashes never authorize another submission.

The acknowledgement recorder accepts internal adapter evidence against that
attempt, requires complete disjoint accepted/rejected coverage and original local
observation time, and distinguishes full/partial/rejected results. Conflicting
receipts cannot overwrite history. Late recording after session/grant/credential
changes or source deletion documents a past action without granting send access.
Sent reconciliation and delivery remain separate. No actual SMTP hook is wired.

Independent review found a nested-transaction boundary: a savepoint could return
bytes before the outer commit. Preparation now requires a root PostgreSQL pool,
constructs its own transaction and rejects transaction handles. Cheap initial
time checks plus a final post-render check prevent expired claims. A test-only
pool proxy pauses the final real clock query until expiry; tests confirm no claim
or attempt is created. Final independent review found no remaining blocker.

Synthetic tests cover racing claims, exact MIME identity and Bcc privacy,
malformed/missing/overlapping acknowledgement recipients, scope/time/hash errors,
exact/conflicting retries, cancellation/schedule/content/proof guards, logout
versus grant loss, late recording after deletion/rotation and simulated proof
storage rollback without resubmission. All 54 fresh/upgraded migrations pass.
W25 remains the sole active task, 15/40; production remains W23/48 migrations.
Real adapter wiring and runtime acceptance are not implied. Final validation
and publication evidence follows.

Final validation: 131 unit tests, 92 integration tests and 39 browser scenarios
passed (one existing opt-in skip). Lint/typecheck, web/worker builds and all 54
fresh/upgraded migrations passed. Historical screenshots were restored; no UI
change is claimed. History secret scan passed 120 commits; staged scan and exact
remote tree verification precede publication. Independent final review is clear.
Next: persisted learning authorization/rules and exact-context category decisions,
with bounded complete snapshots and immediate revocation semantics. Manual review
provenance must remain distinct from an unsupported claim of human authorship.

### W25 persisted learning authorization — 30 December 2026

PR94 `a6eae3476df48d738812e9e1f77b829d17bfa6c3` passed exact push
[CI 52749855702](https://github.com/millsbrandon/ai-webmail/actions/runs/52749855702).
Owner-managed configuration now has disconnected immutable whole-set revisions:
explicit learner/reviewer grants, enabled state, bounded allow/deny rules, expiry,
actor/reason and exact receipts. Current owner plus mailbox read access precedes
changes/replay; current learner read and reviewer send grants constrain loading.
No owner content/learning bypass or source-policy activation is introduced.
See [authorization contract](LEARNING_AUTHORIZATION.md).

Whole-set version fencing prevents concurrent replacement loss; no rule truncation
or stale-policy fallback is allowed. Expired deny rules block rather than vanish.
A historical receipt never restores old grants. The loader's rulesComplete flag
covers only this policy, not full eligibility; future candidate persistence must
retain its transaction locks/version fences. Manual-review action is now explicit
provenance, without relabelling unknown authorship as human.

Independent review found the ordinary 1,000-revision cap could prevent disabling
learning. One terminal disabled revision 1,001 is now reserved; it cannot be
re-enabled and old receipts cannot revive it. Synthetic capacity/disable tests
pass. Other tests cover owner without mailbox grant, implicit learning denial,
current learner/reviewer removal, simultaneous replacements and retries, expired
denies, malformed/oversized configurations, UUID canonicalization, and actual
owner demotion during a mailbox lock wait. Final focused review found no blocker.

Fresh/upgraded isolated databases have 55 migrations; production stays W23/48.
No runtime caller/model/network integration exists. W25 remains active, 15/40.
Exact-context category decisions and complete trusted repository assembly remain
next prerequisites; this policy snapshot alone cannot authorize a candidate.
Final regression and publication results follow.

Final validation: 131 unit tests, 93 integration tests and 39 browser scenarios
passed (one existing opt-in skip). Lint/typecheck, web/worker builds and all 55
fresh/upgraded migrations passed. Initial formatter control-character complaints
were corrected before final checks. Historical screenshot churn was restored;
there is no UI change. History secret scan passed 121 commits; staged scan and
exact remote tree verification precede publication. Independent final review is
clear, including the documented terminal capacity boundary. Next: exact observed
logical-context evidence and versioned category decisions, without inferring
inbound direction or eligibility for an entire conversation.

### W25 exact observed-context category decisions — 30 December 2026

PR95 `18b1d18458cc7311703ae9ed26807b15aa296ce7` passed exact push
[CI 52751555695](https://github.com/millsbrandon/ai-webmail/actions/runs/52751555695).
The next disconnected reader fingerprints bounded complete cached representations
of one observed logical message. It preserves exact copy/move identity while
rejecting inconsistent/incomplete sources, old UID namespaces and unresolved
moves. It never infers inbound direction or whole-conversation eligibility.
See [evidence and category contract](CONTEXT_CATEGORY_DECISIONS.md).

Owner decisions bind exact evidence and a separate decision version, with expiry,
reason, actor and immutable receipts. Current owner/read access precedes replay;
latest-only loading never falls back after expiry, revocation or source change.
Unavailable source evidence does not prevent revocation. Per-context/mailbox
history limits reserve one terminal revoke per existing context.

Independent review highlighted that filtering pure category records by an old
source version could hide newer legal or revoked decisions. The evaluator now
checks all scoped-context records before requiring the sole current decision and
matching contextEvidenceDigest/contextDecisionVersion. Regressions cover newer
active legal, newer inactive revoked and conflicting latest records. Final focused
review found no remaining blocker after actual global-cap and lock-wait grant
revocation tests were added. Initial PostgreSQL FOR SHARE syntax required an
explicit unqualified table alias; it was corrected before the passing tests.

Fresh/upgraded isolated databases have 56 migrations; production remains W23/48.
No real classifier, ingestion, model, candidate promotion or send route is enabled.
W25 remains the sole active task, 15/40 complete. Full trusted evidence assembly
and transactional candidate persistence remain next. Final regression/publication
results follow.

Final validation: 132 unit tests, 94 integration tests and 39 browser scenarios
passed (one existing opt-in skip). Lint/typecheck, web/worker builds and all 56
fresh/upgraded migrations passed. Historical screenshot churn was restored;
no UI change is claimed. History secret scan passed 122 commits; staged scan and
exact remote tree verification precede publication. Final independent review is
clear. Next prerequisite: explicit source privacy assessment and authorized
sharing of selected content, preserving sender-private outbox boundaries before
trusted snapshot assembly and candidate persistence. SMTP acceptance alone must
never establish shared-policy suitability.


### W25 source privacy assessment and selected sharing — 30 December 2026

PR96 `c848d96c7dd65e87a185224f03b142446cdd9bb7` passed exact push
[CI 52754064758](https://github.com/millsbrandon/ai-webmail/actions/runs/52754064758).
Original senders can now explicitly assess an exact reviewed and fully accepted
reply, selecting a bounded Unicode fragment. Separate owner sharing defaults off;
current owner plus mailbox access exposes only that fragment and minimal provenance.
Owner status never permits reading another sender's private outbox. See the
[source privacy contract](SOURCE_PRIVACY_ASSESSMENT.md).

Current policy/category identities, final payload, review, submission attempt and
complete acknowledgement bind each assessment. Sharing uses the latest revision
and current permission/evidence/expiry checks. Withdrawal survives learning/send
permission loss, expired policy and source deletion; both history limits reserve
a terminal withdrawal. Old receipts do not restore sharing. Selected text is an
authorized privacy judgement, not proof of factual authority or absence of PII.

Independent reviewer found no remaining blocker after the bounded source preflight
and actual lock-wait/capacity tests. Tests revoke owner role and mailbox grants
while a request waits, exercise both terminal limits and verify default-private,
exact Unicode selection, source change, partial acceptance, replacement bindings,
expired assessment and source loss. Generated migration foreign keys initially
preceded prerequisite unique constraints; ordering was corrected before applying
0056. Generated JSON formatting and an unsupported TypeScript string API were
also corrected before final validation.

W25 remains sole active task, 15/40 complete. Production remains W23/48 migrations.
No runtime learning, extraction, candidate promotion, model call or live send is
activated. Next: complete trusted evidence assembly and transactional candidate
capture, retaining current source privacy and authorization checks. Final
regression/publication results follow.

Final validation: 133 unit tests, 95 integration tests and 39 browser scenarios
passed (one existing opt-in skip). Lint/typecheck, web/worker builds and all 57
fresh/upgraded migrations passed. Historical screenshot churn was restored; no UI
change is claimed. History secret scan passed 123 commits; staged scan and exact
remote tree verification precede publication. Independent final review is clear.
Next increment combines trusted assembly and capture in one transaction, avoiding
a transferable stale eligibility snapshot; candidate revisions must bind exact
assessment/fragment identities and never gain authority merely by capture.


### W25 reviewed candidate capture — 30 December 2026

PR97 `36aed63f27a6e8650c3a62d6064ee78e752a262f` passed exact push
[CI 52757953104](https://github.com/millsbrandon/ai-webmail/actions/runs/52757953104).
Trusted assembly and explicit capture now share one mailbox transaction, keeping
permission/proof locks through storage. Canonical accepted-send events retain
exact payload/review/attempt/acknowledgement and evidence-only observation links.
Only selected text and bounded provenance enter pending candidate revisions.
See [capture contract](REVIEWED_CANDIDATE_CAPTURE.md).

Each candidate revision binds an exact assessment/fragment. Sharing B hides old
candidate A until B is explicitly captured under the same canonical event. Old
receipts return identifiers without restoring visibility. Current owner/read and
exact latest sharing bindings gate owner reads. Source-private capture is allowed
only to the original authorized sender and never appears in the owner queue.
The pure evaluator now checks current eligibility before a duplicate outcome.

Tests cover actual grant/withdrawal lock waits, racing exact captures, A→B fragment
revision identity, source deletion, policy/category changes, both seeded capture
limits and privacy withdrawal, and a storage wait crossing expiry. The latter
rolls back observation/event/revision/receipt together. Retention tests exposed
NO ACTION ordering during organization cleanup; migration0058 adds cascades from
retained assessment/observation to their derived records. Applied0057 was not
rewritten. Source-only deletion retains explicit evidence. Independent final
review found no remaining blocker after these concrete regressions.

Fresh/upgraded isolated databases have 59 migrations; production remains W23/48.
No runtime learning, model/extraction, factual promotion or outbound send is
activated. W25 remains the sole active task, 15/40 complete. Structured fact
extraction/review, authority/scoping and promotion/history remain next; a pending
fragment is neither a policy nor an accepted price. Final regression/publication
results follow.

Final validation: 133 unit tests, 95 integration tests and 39 browser scenarios
passed (one existing opt-in skip). Lint/typecheck, web/worker builds and all 59
fresh/upgraded migrations passed. A second formatter pass corrected generated
layout in the expanded test before the final lint pass. Historical screenshots
were restored; no UI change is claimed. History secret scan passed 124 commits;
staged scan and exact remote tree verification precede publication. Independent
final review is clear. Next: bounded structured fact proposals and exact evidence
quotes, preserving uncertainty, audience/venue scope, exceptions and source
withdrawal without silently promoting selected text into factual authority.


### W25 structured fact proposals — 30 December 2026

PR98 `7d1a6af63b46976e5d7de7b7fd133e2296cbcc6c` passed exact push
[CI 52760099800](https://github.com/millsbrandon/ai-webmail/actions/runs/52760099800).
Bounded manual extraction proposals now quote exact selected candidate evidence
and preserve typed exact money/ranges/unknowns, subject, venue, audience, unit,
conditions, temporal uncertainty, statement kind and attribution. Every result
remains pending; authority, interpretation and scope are unverified. The pure
policy selector now includes audience to prevent public/staff price crossover.
See [structured proposal contract](STRUCTURED_FACT_PROPOSALS.md).

Owner plus mailbox read access is required; proposal revisions bind the exact
current candidate, source sharing and quote. Source authorship remains unknown;
manual reviewer, accepted-send time and proposer stay separate. Old receipts
return identifiers only. Current source replacement hides stale proposals;
withdrawal remains possible after source loss and reserves capacity at both
limits. No approval or implicit permanent adoption is introduced.

Six new pure tests cover quotations/offers, exact/range/unknown values, source
instructions, Unicode quotes, scope and unresolved tonight/DST references; an
additional policy test verifies audience isolation. Integration covers racing
proposal updates, stale exact receipts, owner role/mailbox-grant removal during
actual lock waits, and an INSERT wait crossing candidate expiry with complete
rollback. Candidate A deletion preserves newer valid B proposal history; current
evidence deletion hides derived proposals without exposing stale withdrawn text.
Both proposal limits preserve terminal withdrawal. Initial retention testing
correctly removed an old capture receipt; its expected retry was corrected to
conflict rather than pretending deleted history still exists. Independent review
found no remaining blocker subject to the final checks.

Migration0059 adds scoped pending/withdrawn proposal revisions; isolated databases
now have 60 migrations. Production remains W23/48. No live learning, model call,
factual approval/promotion or outbound send is activated. W25 remains sole active
task, 15/40 complete. Explicit scoped authority and approval/supersession remain
next; extraction and factual adoption are separate decisions. Final regression
and publication results follow.

Final validation: 140 unit tests, 95 integration tests and 39 browser scenarios
passed (one existing opt-in skip). Lint/typecheck, web/worker builds and all 60
fresh/upgraded migrations passed. A second formatter pass corrected expanded test
layout before final lint. Historical screenshot churn was restored; no UI change
is claimed. History secret scan passed 125 commits; staged scan and exact remote
tree verification precede publication. Independent final review is clear, including
the subsequently passing mailbox-grant wait case. Next prerequisite is explicit
scoped decision-authority configuration; factual approval must remain separate
until selection can enforce current authority, source sharing, exact qualifiers,
resolved conditions and supersession without stale-price fallback.


### W25 scoped decision authority — 30 December 2026

PR99 `10166710e37dd5c1091737ce45d3427192a6cefc` passed exact push
[CI 52762177405](https://github.com/millsbrandon/ai-webmail/actions/runs/52762177405).
Owner-administered delegation now separates configuration administration from
explicit approver and source-reviewer sets. Full scope includes venue, audience,
subject, unit, currency/minor convention, tax, quantity and condition kind. Missing,
expired, replaced, disabled or terminal configurations cannot fall back. See the
[decision-authority contract](DECISION_AUTHORITY.md).

The loader rechecks current owner/read, explicit approver/source membership and
the source's current learning/reviewer permission, with bounded combined expiry.
It remains a transactional delegation check, not factual approval or a reusable
permission token. Both ordinary history limits reserve a terminal disable that
does not require renewing expired source grants/configuration. Old receipts cannot
restore old authority. Selected pure-policy results now retain tax, quantity and
minor-unit convention; incompatible price bases fail scope checks.

Tests cover exact scope variants, administrator without approval permission,
source learning/send removal, actual owner/mailbox/source lock-wait revocation,
expired/disabled histories, both capacity shutdowns and an actual INSERT wait
crossing expiry. The latter fixture isolates its foreign-key parents and clears
PostgreSQL's transaction-local statistics snapshot before checking the waiting
statement. Initial fixture versions correctly failed before INSERT or inspected
cached query text; only the corrected actual insertion wait supports the final
expiry claim. A malformed unknown-currency/null-convention equality was found
and corrected; its regression fails closed. Independent final review is clear.

Migration0060 adds scoped authority revisions; isolated databases have 61 migrations.
Production remains W23/48. No approval, runtime policy loading, model, live learning
or send integration is enabled. W25 remains sole active task, 15/40 complete.
Before approval persistence, selection must safely retain historical ancestry while
checking current authorization only for applicable decision evidence, and must not
expose revoked historical prices or silently fall through after loss of authority.
Final regression/publication results follow.

Final validation: 141 unit tests, 96 integration tests and 39 browser scenarios
passed (one existing opt-in skip). Lint/typecheck, web/worker builds and all 61
fresh/upgraded migrations passed. Historical screenshot churn was restored; no UI
change is claimed. History secret scan passed 126 commits; staged scan and exact
remote tree verification precede publication. Independent final review is clear.
Next: separate immutable policy-history metadata from currently eligible values
so revoked/superseded source data is not unnecessarily loaded or returned, while
future/effective successors and unavailable applicable exceptions cannot revive
old or cheaper prices. Shared derived-policy use also needs explicit source consent;
existing owner-only fragment sharing does not silently authorize staff-facing facts.


### W25 policy history and current eligibility — 30 December 2026

PR100 `7286753493a31cab821bd43b5c16da4cdff46e4e` passed exact push
[CI 52764061586](https://github.com/millsbrandon/ai-webmail/actions/runs/52764061586).
The pure selector now separates immutable historical identity/validity/supersession
from currently eligible prices/provenance. Historical and unavailable records reject
amounts, quotes and private proof fields. A valid successor can select using only
its ancestor metadata; historical source withdrawal does not require loading old
prices and cannot resurrect superseded values. See [selection contract](POLICY_SELECTION.md).

Metadata-only planning identifies relevant nodes; final selection recomputes the
plan and checks every applicable unsuperseded node. Current authorization expiry
(`eligibleUntil`) is distinct from declared policy validity (`validUntil`). Future
successors leave predecessors subject to independent current authorization; an
effective unavailable successor or applicable exception requires review. An
exception's declared validity end can permit lower-tier fallback without reviving
a superseded price. Irrelevant old occurrence evidence is no longer required.

Eight new direct grouped tests cover private historical values, future/effective
and multi-hop successors, withdrawn/expired/revoked evidence, past exceptions,
missing/cyclic/cross-condition ancestry, current declaration binding, metadata
planning and non-disclosing errors. Nine existing grouped date/price scenarios
remain covered through test-only fixture construction of the new input shape.
All seventeen focused groups and typecheck pass. Independent final review is clear.
Repository callers must retain a consistent snapshot/locks across planning, proof
loading and selection; a plan alone conveys no permission.

No database migration or runtime integration is introduced; local schema remains 61
and production W23/48. W25 remains sole active task, 15/40 complete. Scoped derived-
policy source consent is a separate prerequisite before persisted approval or
staff-facing facts/drafts; owner-only fragment sharing is insufficient. Final
regression/publication evidence follows.

Validation: `npm run test:unit` passed 149 tests; `npm run test:integration`
passed 96. Lint, typecheck, web build and worker build passed. The single-worker
Chromium suite passed 39 tests with one existing skip. Generated historical
screenshots were restored because this increment changes no UI. No migration
was added or fresh-migration check rerun. History secret scan (127 commits) and staged secret scan found no leaks.
Publication is the next checkpoint; this increment remains disconnected.


### W25 scoped source consent — in progress

Policy-history checkpoint PR101 is published as
`167b2b4319ea859aa70fa17005a08a734a8c280d`; exact push [CI 52766104565](https://github.com/millsbrandon/ai-webmail/actions/runs/52766104565) passed.
Continue W25 with separate original-sender consent for derived structured policy
use. Default absence denies use. Exact assessment, fragment and decision scope
bindings do not grant factual authority, model processing, quotes to staff or
automatic sending. Stable consent heads prevent partial revision retention from
reviving a historical grant. Independent design review requires current source
proof, withdrawal after evidence loss, final expiry checks and concurrent
revocation/retention tests. No runtime or production activation.

Implemented [scoped source consent](SOURCE_CONSENT.md), stable heads and immutable
revisions in migration 0061 (local 62 migrations; production remains 48). Grant
verification includes current sender permissions, recipient rules and complete
unchanged submission evidence. Owner reads expose metadata only; changed source
assessment, expiry, missing revision and withdrawn permission fail closed.
Withdrawal survives source/proof retention with current sender read access.
Concurrent expected-version fencing, capacity terminal withdrawal and real
storage-wait expiry rollback are regression-tested. Independent final review
found no remaining blocker. Full regression checks are running; no activation.

Validation: 149 unit and 96 integration tests passed; 39 Chromium tests passed
with one existing skip. Lint, full typecheck, web/worker builds and fresh isolated
62-migration restore passed. Strict read-scope parsing was added afterward and
the focused source integration, domain typecheck and lint passed again. No UI
change is claimed; generated historical screenshots were restored. Independent
review is clear. Next is default-only explicit fact approval, followed by scoped
authoritative calendar evidence and a transactional selection adapter. Missing
calendar evidence will never mean “no event.” W25 remains sole active task;
15/40 complete. Production remains W23/48; no sends or model calls occurred.


### W25 default-only explicit fact approval — in progress

Consent checkpoint PR102 is published as
`d9a29fc76301625301205dd29f7f68932b32de71`; exact push
[CI 52767901720](https://github.com/millsbrandon/ai-webmail/actions/runs/52767901720) passed.
Continue W25 with explicit interpretation/scope/validity/source-authority
confirmation, current proposal/consent/delegation bindings, immutable ancestry
and separate private approval values. Metadata heads and permanent node
revocation tombstones prevent retention from restoring permission. This is
disconnected default-policy approval only; event calendar and transactional
selection remain separate prerequisites. Migration 0062 is applied locally
(63 total), not production. Focused validation and independent review follow.

[Default approval contract](DEFAULT_APPROVAL.md) now documents the implementation
and retention boundaries. Three new grouped pure tests and the extended synthetic
accepted-send integration pass, including actual owner revocation/storage expiry
waits, evidence replacement, history gaps, future successors and cap-preserving
revocation. Full typecheck passed. Independent final review found no remaining
blocker within disconnected default approval and owner review. Broad regression,
fresh migration and publication checks are running.

Validation: `npm run test:unit` passed 152 tests; `npm run test:integration`
passed 96; single-worker Chromium passed 39 with one existing skip. Lint,
full typecheck, web/worker builds and a fresh isolated 63-migration restore
passed. No UI changed; generated historical screenshots were restored. Final
independent review is clear. W25 remains sole active task, 15/40 complete;
production stays W23/48. Next is owner-attested authoritative calendar coverage
with explicit no-event dates, bounded freshness and current attester permission.
No model requests, provider writes, external sends or production changes.


### W25 owner-attested calendar evidence — in progress

Default approval PR103 `e04a4d3af4c9d97b4d19020329b1e2cfb86bdc00` passed
exact push [CI 52769868398](https://github.com/millsbrandon/ai-webmail/actions/runs/52769868398).
Calendar records now require explicit owner venue-authority and complete-coverage
attestations, current mailbox read access, bounded 24-hour freshness and separate
observation/review times. Each covered trading date states either no events or
its full occurrence list; omitted dates stay unknown. Intervals must fit the
venue timezone/cutoff, including overnight and DST boundaries. Overlap is
rejected; multiple non-overlapping occurrences remain review-required in selection.

Stable venue heads prevent expired, disabled or deleted current revisions from
falling back to old coverage. Original attester authority is rechecked. Owner
readers receive manual-attestation status, never a claim of independently verified
source evidence. References are inert; no URL fetch, model or worker is enabled.
The shared trading-calendar helper now memoizes boundaries only within one call.

Migration 0063 was applied locally before independent review found the initial
64-character venue limit incompatible with existing 128-character policy scopes.
Additive migration 0064 aligns that limit; occurrence IDs retain their separate
64-character bound. Local schema now has 65 migrations, production remains 48.
Eight new grouped pure tests plus all seventeen existing policy/history groups
and the synthetic calendar integration pass. The integration exercises actual
read/attester/receipt lock waits, post-proof storage expiry rollback, replacements,
partial retention, capacity shutdown and 128-character stored venue identities.
Independent final review is clear; broad regression and publication follow.

Validation: 160 unit and 97 integration tests passed; single-worker Chromium
passed 39 with one existing skip. Lint, full typecheck, web/worker builds and
fresh isolated 65-migration restore passed. Generated historical screenshots
were restored; no UI change is claimed. [Calendar contract](CALENDAR_EVIDENCE.md)
records the manual-authority, coverage, freshness and retention limits. Final
independent review is clear. W25 remains sole active task, 15/40 complete;
production remains W23/48. Next is owner-only transactional default selection
restricted to explicit no-event dates; occurrence dates remain review-required
until event/override approvals and exact calendar bindings exist.


### W25 transactional no-event default selection — in progress

Calendar checkpoint PR104 `66dc3e8733597285565fb0b673858eb0d37d2ed0` is
published; exact push [CI 52771736164](https://github.com/millsbrandon/ai-webmail/actions/runs/52771736164) passed. The new disconnected owner-only adapter
loads complete metadata history and current calendar coverage, plans applicability,
then checks source/approval/consent/authority bindings before reading retained
prices. Only explicit no-event dates permit positive selection. Any occurrence,
unknown coverage or timezone/cutoff mismatch requires review. Database time and
applicability are recomputed after proof waits; successor activation cannot return
an old price. Snapshot expiry includes proof, declared validity, next effective
revision and trading-day boundaries. Retained prices now use an explicit
proof-first column read, with SQL query logging in synthetic tests confirming
withdrawn/expired prices are not fetched. No migration or runtime integration.

[No-event selection contract](NO_EVENT_SELECTION.md) records the checked-snapshot
limitation: revocation can invalidate a result before its temporal expiry.
Two deterministic cutoff/coverage groups and the expanded accepted-send
integration pass. Actual PostgreSQL waits cross source proof expiry, calendar
expiry and future activation; deterministic cutoff fixtures separately exercise
next-day event/unknown coverage. Independent final review is clear. Broad
regression/publication checks are running; no database migration is introduced.

Validation: 162 unit and 97 integration tests passed; single-worker Chromium
passed 39 with one existing skip. Lint, full typecheck and web/worker builds
passed. There is no migration; fresh migration validation was not repeated.
Local schema remains 65 and production W23/48. Historical screenshots were
restored because no UI changed. Independent final review is clear. W25 remains
sole active task, 15/40 complete. Next is exact-date event/override approval
with separate delegation/history identities and current calendar bindings.
No runtime selection, model calls, provider writes or live sends were enabled.


### W25 exact conditional interpretation contract — in progress

No-event selection PR105 `e24cb472adda282f751f8f70a0e9f3900c7bbfb5` passed
exact push [CI 52773737985](https://github.com/millsbrandon/ai-webmail/actions/runs/52773737985).
The next coherent prerequisite is the pure [conditional contract](CONDITIONAL_POLICY.md):
separate exact-date/occurrence/null history identities, event/override statement
gates and full trading-window calendar validation. Default history hashes and
default-approval checks remain compatible; common exact-price validation is
extracted without changing its criteria. Eight new grouped pure tests plus the
three default groups pass. Independent review is clear. No schema change,
persisted conditional approval, event selection, model call or runtime activation
is introduced. The same W25 task remains active while broad checks run.

Validation: 170 unit and 97 integration tests passed; single-worker Chromium
passed 39 with one existing skip. Lint, full typecheck and web/worker builds
passed. No migration was added and fresh migration validation was not repeated;
local schema remains 65, production W23/48. Generated historical screenshots
were restored because no UI changed. Independent review is clear. W25 remains
sole active task, 15/40 complete. Next is persisted condition/calendar binding
using this contract; conditional storage and event selection remain unfinished.

### W25 default approval boundary prerequisite — 2026-12-30

Conditional contract PR106 `061b574f9203c0db3471fd21d1bb9aff6b22d71d` passed
exact push [CI 52775176133](https://github.com/millsbrandon/ai-webmail/actions/runs/52775176133).
Preparing the shared ledger exposed a boundary gap: default head validation
followed receipt/revocation handling. The default service now checks original
scope shape, condition kind and digest before all mutation and receipt paths;
readers share this strict check. Hidden default-condition qualifiers are rejected.
Synthetic integration cases verify invalid/event/override/extra-qualified heads
cannot replay, supersede, revoke or reveal values and leave ledger state unchanged.
Fixed approve/revoke serialization tests protect historical receipt compatibility.
Independent review found no blocker. Conditional storage is still unfinished;
this is its necessary default-path prerequisite, not a new completed scope item.
W25 remains the sole in-progress task, 15/40 complete. Production remains W23;
no deployment, live mail, model call or schema migration was performed.

Validation: 172 unit and 97 integration tests passed. Chromium passed 39 with
one existing skip. Lint, full typecheck, web build and worker build passed.
No migration was added; local schema remains 65 and production remains 48.
Generated historical browser artifacts were restored because no UI changed.
History secret scan passed across 133 commits and the staged scan passed.
Independent review is clear. Next: add the exact condition and
calendar revision fields with shared conditional approval/read/revoke checks,
then test current-proof loss and full-window expiry without runtime activation.

### W25 recorded conditional approval — 2026-12-30

Default boundary PR107 `f277ab5cf4691002f76f67d4c998bf146158ffb1` passed
exact push [CI 52778058937](https://github.com/millsbrandon/ai-webmail/actions/runs/52778058937).
The shared approval ledger now stores exact conditional history and calendar
revision identity, with explicit calendar confirmation and all current scoped
source/consent/decision proofs. Default receipt serialization remains compatible;
all shared paths enforce their mode. Proof-first reads, immutable ancestry,
reserved revocation capacity and final post-storage clock checks are preserved.
See [recorded conditional approval](CONDITIONAL_APPROVAL.md) for boundaries and
synthetic scenarios. Event-aware selection is not implemented by this checkpoint.

Migration 0065 adds condition/calendar fields. Independent review identified the
SQL nullable-kind CHECK gap after local application; additive 0066 closes it and
direct DB regressions reject missing/null kinds. No applied migration was rewritten.
Local schema is 67; live remains W23/48. Targeted synthetic integration and all
173 unit / 97 integration tests passed. Chromium passed 39 with one existing skip.
Lint, full typecheck, web build and worker build passed. A fresh isolated database
applied all 67 migrations successfully. Independent review of the source, fixtures
and final real expiry wait is clear. Historical browser artifacts were restored
because no UI changed. W25 remains sole in-progress task, 15/40 complete; no
deployment or live/provider/model call. Next is event-aware selection over complete
conditional histories with post-wait reconciliation; owner review/storage alone
does not establish runtime eligibility.
History secret scan passed across 134 commits; staged secret scan passed.

### W25 current reviewed condition selection — 2026-12-30

Conditional approval PR108 `ad70938b55a649fb1a682caebcbadca8bbbd52db` passed
exact push [CI 52781191638](https://github.com/millsbrandon/ai-webmail/actions/runs/52781191638).
Added complete bounded price-scope metadata across all condition histories and
shared transactional default/event/override evaluation. Retained prices are loaded
only after current applicable proofs; final database-time planning and eligibility
checks prevent stale selection after waits. The synthetic accepted-reply fixture
explicitly names the hypothetical 15/20 scenarios; recorded-service tests establish
ordinary revision, event exception and expressly reviewed override behavior.

Independent review found that the legacy default adapter could omit null overrides.
Both entrypoints now load complete metadata, and the legacy path refuses applicable
conditional nodes at both planning passes. Approved/revoked null-override and
cutoff activation regressions cover the fix. A real PostgreSQL wait confirms an
already-loaded proof cannot be used after expiry while a later proof blocks.
Independent final review is clear. See
[reviewed selection](REVIEWED_SELECTION.md). No new migration or live activation;
W25 remains sole active task, 15/40 complete, local schema 67 / production W23/48.

Validation: 174 unit and 97 integration tests passed; Chromium passed 39 with one
existing skip. Lint, full typecheck, web build and worker build passed. No migration
was added and fresh-migration validation was not repeated; local schema remains
67. Historical browser artifacts were restored because no UI changed. The history
secret scan passed across 135 commits; staged secret scan passed. Remaining
foundation documentation now distinguishes implemented disconnected provenance/
approval/selection from unfinished extraction, promotion integration, retention,
backfill and live-source gates. Next is bounded deduplicated deterministic candidate
extraction within W25; draft UI and model integration remain later gated tasks.

### W25 deterministic extraction preview — 2026-12-30

Reviewed selection PR109 `e4eb0b023bcb98913b02d18b2a45b256cbef9648` passed
exact push [CI 52783861163](https://github.com/millsbrandon/ai-webmail/actions/runs/52783861163).
Added a bounded lexical money-hint first pass and exact-current-candidate owner
preview. Hints remain zero-confidence/unverified/unresolved and cannot directly
enter factual approval. Explicit ISO decimals retain literal minor units;
ambiguous symbols, ranges and unsupported formats remain unknown. Only selected
shared source text is scanned. Stable scoped identities are not persistent job
deduplication; preview rechecks current proofs and stores nothing.

Independent review found asymmetric suffix-range/alternative handling; conservative
whole-line numeric checks and regressions resolve it. The API uses `scanComplete`
only for absence of scan truncation, never complete facts. Synthetic tests cover
stale/foreign/unshared requests and real permission/expiry waits. An initial
fixture used the invalid role spelling `admin`; it was corrected to the actual
`administrator` role before full regression. No schema or live activation change;
W25 remains sole active task, 15/40 complete, production W23/48 / local67.
See [preview contract and remaining work](EXTRACTION_PREVIEW.md).

Final validation: 181 unit / 97 integration tests and Chromium 39 passed with one
existing skip. Lint, full typecheck and web/worker builds passed. Independent final
source/test/documentation review is clear after the spaced trailing-qualifier
regressions. No migration was added; local67/live48, fresh migration checks were
not repeated. Historical browser artifacts were restored because no UI changed.
History secret scan passed across 136 commits; staged secret scan passed.
Next: persisted bounded extraction attempts/results, scoped idempotency and
retained review/withdrawal barriers. Preview identity alone is not durable dedupe
or automatic learning; W25 remains active and no live/model route is enabled.

### W25 retained deterministic extraction — 2026-12-30

Preview PR110 `280c9486c23aff4e2e179588db3312d75e1a14ac` passed
exact push [CI 52786793034](https://github.com/millsbrandon/ai-webmail/actions/runs/52786793034).
Added synchronous retained capture identity and exact private hint rows, not a
model queue. Current source preview, original expiry, canonical output integrity
and scope are checked before retained output fetch and again after waits. Retries
cannot repair deleted output or extend expiry. Concurrent captures deduplicate;
empty results persist once. Terminal withdrawal deletes hints but retains exact
identity and operation evidence, remains available at both capacity limits and
after source loss, and blocks recapture of that candidate/algorithm run.

Migration 0067 was independently reviewed before application. Local schema is 68;
a fresh isolated database applied all 68 migrations. Source review prompted the
explicit min(original,current) expiry check before retained-hint queries. Actual
INSERT and source-permission waits exercise expiry/rollback/privacy behavior.
The fixture's overloaded Pool.connect type was corrected to PoolClient before
validation. All 183 unit and 97 integration tests passed; Chromium passed 39
with one existing skip. Lint, full typecheck and web/worker builds passed.
Independent final code/test/documentation review is clear. See
[retained record contract](EXTRACTION_RECORDS.md). W25 remains sole active task,
15/40 complete; production stays W23/48, with no live/model/provider activation.

Historical browser artifacts were restored because no UI changed. History secret
scan passed across 137 commits; staged secret scan passed. Next is explicit
review/dismissal and extraction-to-proposal linkage with current-proof and retained
withdrawal checks. No automatic promotion, scheduling, model or live activation
is established by this retained capture checkpoint.


### W25 terminal extraction hint dismissal — 2026-12-30

Retained extraction PR111 `fe7a319bdbcdb262d638aaf4823a6cee354f0162` passed
exact push [CI 52789906197](https://github.com/millsbrandon/ai-webmail/actions/runs/52789906197).
Added strict terminal per-hint review decisions, current owner/read authorization,
source-independent metadata-only dismissal, exact operation retry and bounded
identity membership. An independent run count detects deleted dismissal metadata;
reads validate complete canonical output before suppressing dismissed hints and
return original count/scan completeness separately. Capture retry cannot revive
hints. Whole-run withdrawal deletes payload while preserving dismissal receipts.

Independent design review required the count deletion barrier. Source review also
found a possible expiry crossing during the new dismissal metadata query; a clock
check now precedes retained payload fetch after that query, with an actual
PostgreSQL lock-wait regression. Migration 0068 was reviewed before application;
local schema is 69, production remains W23/48. See [contract and linkage design](EXTRACTION_DISMISSAL.md).
W25 remains sole active task, 15/40 complete. No deployment, provider/model call,
source permission change or automatic factual promotion.

Further review identified that a deleted run could otherwise receive a fresh
capture identity despite retained dismissals. Captures now reject orphan dismissal
metadata in the scoped mailbox; a synthetic lost-head regression verifies no
recapture. Run deletion is unsupported retention; surviving receipts are audit
recovery only, and no automatic repair is implied.

Validation: 184 unit and 97 integration tests passed, along with lint, full
typecheck, web build and worker build. A fresh isolated database applied all 69
migrations. Independent final source/test/documentation review has no remaining
blocker. The first Chromium run returned 401 in the existing cancelled-redraft
response-loss scenario (38 passed, one failed, one existing skip) while integration
was also running. Cause is not established. The sequential full browser rerun passed all 39
active tests with one existing skip, including the failed scenario. Historical
browser artifacts were restored because no UI changed. History secret scan passed
across 138 commits; staged secret scan passed.

Next is extraction-to-proposal linkage with a permanent
independent origin discriminator, current proof/quote checks and downstream
approval/selection invalidation; dismissal alone does not establish that linkage.


### W25 explicit extraction-to-proposal origins — 2026-12-30

Dismissal PR112 `2d94626b3ad739327e79300f4935736941ac4ee7` passed exact push
[CI 52793154617](https://github.com/millsbrandon/ai-webmail/actions/runs/52793154617).
Added an optional explicit human interpretation link on existing proposal commands,
preserving manual request serialization and separate consent/authority/approval.
Current exact hint quote, source/run validity and dismissal precede private
proposal retrieval. Independent paired revision markers and retained origins
prevent stripping/grafting provenance or reusing a lost linked history.
Review found a partial latest-history deletion path; the origin now also retains
the current revision ID/version/disposition, updated atomically with the linked
proposal. The encoded-size rejection precedes origin insertion. Migration
0069 was regenerated and reviewed before application, local schema 70.
Synthetic tests cover linked/manual isolation, missing origins/history,
deleted latest pending/withdrawn revisions, and conditional approval and selection
invalidation. The initial targeted run exposed synthetic fixture interference from
a withdrawn run identity; explicit test-owned cleanup now separates the scenarios,
and the targeted test passed. See [origin contract](EXTRACTION_ORIGINS.md).

Final review required explicit legacy JSON serialization, concurrent creation
and competing revisions, and actual origin-head UPDATE blocking across run expiry.
Added those regressions; expiration rolls back the pending revision and head
update. The final fixture restores the stored run expiry precisely. Independent
final review found no remaining blocker.

All 184 unit and 97 integration tests passed, including the new concurrency and
expiry wait, with a final targeted source-privacy test after the teardown
refinement. Lint, full typecheck, web and worker builds passed. Fresh database
applied all 70 migrations. Sequential Chromium passed 39 with one existing skip.
Historical browser artifacts were restored because no UI changed. History secret
scan passed across 139 commits; staged secret scan passed.

W25 remains the sole active task, 15/40 complete. Production W23/48, no
model/provider call or deployment. Next: source-learning retention contract and
terminal source barrier, followed by bounded transactional derived-payload
erasure preserving metadata and approval ancestry. Historical backfill and
approved source ingestion remain tracked; no guessed live retention deadlines.


### W25 permanent source-learning block — 2026-12-30

PR113 `dc057d07ea8407c4b8ac4c5547895c5cab95be7e` published after independent
review and full local validation. Exact push [CI 52797089431](https://github.com/millsbrandon/ai-webmail/actions/runs/52797089431) passed. Added an explicit terminal source-learning
eligibility decision for a trusted original sender with current mailbox read
access, including recovery of sender identity from consistent retained consent
heads after proof loss. The scoped retained decision survives source deletion,
and exact operation retry returns metadata. Current source reads and capture,
assessment and consent grants deny before retained content fetch; derived
approval/selection inherit denial. The block supersedes privacy withdrawal but
does not erase payloads, and consent/proposal/factual withdrawal remain separate.
Observation/manual send proof recording remains independent.

Migration 0070 was independently reviewed before application. Local schema 71,
production remains W23/48. First targeted synthetic source test passed; added
conflicting sender, actual mailbox permission wait and concurrent capture/block
regressions. All 184 unit and 97 integration tests passed, alongside lint, full typecheck,
web and worker builds. Fresh isolated database applied all 71 migrations.
Sequential Chromium passed 39 with one existing skip; generated historical
browser artifacts were restored because no UI changed. Independent final
source/test/documentation review is clear. History secret scan passed across
140 commits; staged secret scan passed. See the
[source retention contract](SOURCE_LEARNING_RETENTION.md). W25 remains sole
in-progress task, 15/40 complete. Next is bounded payload inventory and scoped
transactional erasure; no automatic deletion or guessed live retention deadline.


### W25 bounded source-retention inventory — 2026-12-30

Permanent source-block PR114 `78733a97eaefa1a98c672c8bb5205ea518faaa94` was
published after local validation; exact push [CI 52798134147](https://github.com/millsbrandon/ai-webmail/actions/runs/52798134147) passed. Added original-sender-only, current mailbox
read-scoped metadata counts under the mailbox lock, over historical source
assessments, observations/events, candidate and receipt records, extraction
runs/hints/dismissals, proposal origins/revisions, consent and approval records.
Counts are bounded with explicit overflow and cannot certify completeness or
erasure. Missing parent identities can prevent attribution; the next purge
contract must preserve approval source associations before deleting values.
Inventory makes no private-content projections to the caller and has no write
or deployment path. See [source retention contract](SOURCE_LEARNING_RETENTION.md).

Targeted synthetic tests initially expected four retained consent revisions, but
the existing fixture intentionally deletes one older revision. Corrected the
expected historical count to three. Added actual cap and mailbox access wait
regressions plus downstream approval inventory. Final targeted synthetic test
passed. Independent final review is clear. All 184 unit and 97 integration tests,
lint, full typecheck and web/worker builds passed; sequential Chromium passed
39 with one existing skip. Historical browser artifacts were restored because no
UI changed. No migration was added; fresh migration validation was not repeated.
History secret scan passed across 141 commits; staged secret scan passed.
Next is bounded transactional attributable-payload erasure, with paired erasure
constraints, retained approval association and independent exact receipt.
W25 remains sole active task, 15/40 complete, production W23/48 / local71.


### W25 attributable source-payload erasure — 2026-12-30

Inventory PR115 `9a2ed16c4146f0efa75920c75cb818ae23d22c23` was published after
independent review and full local validation; exact push [CI 52799378683](https://github.com/millsbrandon/ai-webmail/actions/runs/52799378683) passed. Added explicit sender-authorized
erasure after a permanent learning block, using a bounded inventory and exact
row-count-checked mailbox transaction with terminal receipt recorded last.
Migration 0071 introduces paired erased markers on source assessments,
candidate revisions, proposals, retained approval values and reason-bearing
records. Selected text, proposal JSON/quote, monetary value/confidence and
private hints are removed; source-linked free-text reasons are fixed redactions.
Original identities, digests, scopes, decision states, approval ancestry,
source associations and receipts survive. Source-specific later withdrawal
operations sanitize reason fields. The service reports attributable payload
erasure with complete:false, preserving explicit orphan/backup/original-mail
limitations. See [retention contract](SOURCE_LEARNING_RETENTION.md).

Migration was independently reviewed before application; fresh isolated 72
migrations passed. Initial targeted synthetic regression passed after real
nested database rollback at each injected write stage, preserved history and
post-erasure withdrawal tests. Added paired CHECK counterexamples, partial
receipt rejection, second-source isolation, actual mailbox permission wait for
both erasure and receipt replay, and direct early-row equality after late
injected failures. PostgreSQL constraint counterexamples assert SQLSTATE 23514.
All 184 unit and 97 integration tests passed, followed by final targeted
source-privacy regression with the precise SQLSTATE assertions. Lint, full
typecheck, web and worker builds passed. Independent final review is clear.
History secret scan passed across 142 commits; staged secret scan passed.
Sequential Chromium passed 39 with one existing skip, generated historical
browser artifacts restored because no UI changed. Next is bounded sender-scoped
historical backfill preview and explicit capture. W25 remains sole active
task, 15/40 complete, production W23/48, local72. No live deletion or activation.


### W25 explicit historical backfill preview and capture — 2026-12-30

Attributed payload erasure PR116 `ecdb0ee6d64c55a7e6598566307589e54db07b14`
published after independent review and full local validation; exact push
[CI 52801191280](https://github.com/millsbrandon/ai-webmail/actions/runs/52801191280) passed. Added sender-only
accepted-evidence preview across explicit UTC windows of up to 31 days and
maximum five entries/page. UUID keyset order is deterministic but not a frozen
or chronological historical inventory. Current source/user/accepted-send
proofs and owner sharing are rechecked; blocked, withdrawn, unavailable or
inconsistent retained history cannot be captured. Only metadata leaves the
reader. Explicit one-entry capture rechecks its current page and independently
uses the existing capture service, with exact canonical receipt acknowledgment
for already-captured results and a final post-write expiry check.

Initial synthetic preview and combined capture targets passed. Added actual
later-source lock wait crossing earlier expiry, access revocation at the
mailbox lock, concurrent exact retry and distinct competing operation,
stale page/assessment/terminal-block rejection, and test-only final-clock
delay after nested capture writes. Independent source review found no blocker.
All 184 unit and 97 integration tests passed, including final wrapper expiry
and real database rollback. Lint, full typecheck, web and worker builds passed.
Sequential Chromium passed 39 with one existing skip; generated historical
browser artifacts were restored since no UI changed. History secret scan passed
across 143 commits; staged scan flagged ordinary slash-separated documentation
text as a generic key. Rephrased the sentence, and the staged rerun passed. Independent final source review
clear. See [historical backfill contract](HISTORICAL_BACKFILL.md).
Next: approved URL-source and SSRF boundary with synthetic transport and no
unapproved live source fetch. No migration added; fresh validation not repeated.
W25 remains sole active task, 15/40 complete, local72/live48. No migration,
historical send, provider/model call or live activation. Explicit historical
capture does not authorize facts or broader legacy recovery.


### W25 approved URL transport boundary — 2026-12-30

Historical backfill PR117 `2db88237a301733694a1d2288f67717336d7971d` published
after local validation; exact push [CI 52802880473](https://github.com/millsbrandon/ai-webmail/actions/runs/52802880473) passed. Added exact canonical HTTPS source URL policy, explicit
approval expiry, conservative public IPv4/IPv6 matching, both-family DNS checks,
pinned Node TLS/HTTP identity settings, byte/header/encoding/response and absolute
deadline bounds. OWASP, IANA and Node reference research is recorded in
[URL boundary](KNOWLEDGE_URL_BOUNDARY.md). No live approved URL list exists;
all verification uses fake transport. Seven grouped focused unit tests passed,
including late response closure and deadline bounds. The initial full integration
run failed in the prior backfill fixture because the exclusive acceptance end
could equal the just-recorded acknowledgement millisecond. The fixture now
reads the database clock after a short advance; all 97 integration tests then
passed. Initial typecheck caught optional response inference; the explicit
generic resolved it. All 191 unit tests, lint, full typecheck and web/worker
builds passed. Independent final source review is clear. Sequential Chromium
passed 39 with one existing skip; generated historical browser artifacts were
restored as no UI changed. History secret scan passed across 144 commits;
staged secret scan passed. No schema change; fresh migrations not repeated.
 Actual synthetic
TLS wire qualification, scoped URL configuration and retention/current-approval
integration remain next. W25 remains sole active task, 15/40 complete, local72/live48.


### W25 synthetic pinned TLS wire qualification — 2026-12-30

URL boundary PR118 `426e8a0cc39bf0df70be6d9fa5dcad66487a4200` published after
independent review and full local validation. Added an internal request-factory
test seam with unchanged default direct Node HTTPS request. A temporary
synthetic loopback TLS server validates actual SNI/Host, normal hostname
verification, proxy environment isolation, credential absence, no redirect/retry,
duplicate headers, oversized/truncated body, stalled TLS/body and socket closure.
Pinned public IP and port options are asserted before substituting the loopback
test destination and temporary CA. No real public routing or DNS resolution
is claimed. First raw stalled server fixture did not consume TLS bytes/FIN;
resuming the socket makes peer-observed closure testable. The truncated response
now flushes headers and sends partial data before closing. Targeted wire test
passed. Independent final review is clear. All 192 unit and 97 integration tests,
lint, typecheck and web/worker builds passed. No application entrypoint, UI or
schema changed, so the previous 39-test Chromium and fresh-migration evidence
were not repeated. History secret scan passed across 145 commits; staged scan
passed. See [URL boundary and wire evidence](KNOWLEDGE_URL_BOUNDARY.md).
W25 remains sole active task, 15/40 complete, local72/live48. No live fetch,
model, provider or deployment. Next: scoped URL approval/configuration revisions,
durable fetch reservation and current-proof pending snapshot retention.
