# AI Webmail

An open-source, self-hosted shared-inbox webmail application for existing
IMAP/SMTP accounts. The intended stack and safety requirements are documented
in [`docs/AI_WEBMAIL_DESIGN_PLAYBOOK.md`](docs/AI_WEBMAIL_DESIGN_PLAYBOOK.md).

**Development preview · 10 of 40 tasks complete.** This branch builds on W18.
W19 adds Compose, Reply and Drafts to the fictional inbox, plus a separate
authenticated test editor with PostgreSQL version checks. Nothing is deployed. Provider sync, real mail and
outbound delivery remain gated. See the [work tracker](docs/AI_WEBMAIL_WORK_TRACKER.md).

### Try the inbox locally

With Node 24 and npm 11.16.0, run `npm ci --ignore-scripts` and
`npm run dev -- --hostname localhost`. Open
[the demo inbox](http://localhost:3000/mail/demo/inbox). This route uses
fictional data and needs no database or mail credentials. Try **Compose**,
enter `riley@example.invalid`, then **Save & close** and reopen **Drafts**.
Reloading clears this demo. Sending is disabled.
See [development instructions](docs/DEVELOPMENT.md) for the full environment.

## Project boundaries

- This is a standalone Next.js project. OpenClaw is not a runtime or dependency.
- It connects to existing IMAP/SMTP accounts; it is not a replacement mail
  server and does not require changing MX records.
- Mailbox access is explicitly scoped per user. AI and notifications must obey
  the same authorization boundaries as the inbox.
- AI and WhatsApp integrations remain disabled unless supported, policy-
  compliant, privacy-safe, and usable without additional paid services.
- Public examples and design documents contain no real mailbox credentials,
  customer mail, private server inventory, or staff mailbox mapping.

## Documents

- [Design and implementation playbook](docs/AI_WEBMAIL_DESIGN_PLAYBOOK.md)
- [Gated work tracker](docs/AI_WEBMAIL_WORK_TRACKER.md)
- [Feature research](docs/EMAIL_SYSTEM_FEATURE_RESEARCH.md)
- [Design validation](docs/AI_WEBMAIL_DESIGN_VALIDATION.md)
- [Repository structure](docs/REPOSITORY_STRUCTURE.md)
- [Threat model](docs/THREAT_MODEL.md)
- [Dependency/license inventory](docs/DEPENDENCY_INVENTORY.md)
- [Architecture decision record](docs/decisions/ADR-0001-initial-architecture.md)
- [Local development setup](docs/DEVELOPMENT.md)

## License

AGPL-3.0-only. See [`LICENSE`](LICENSE).

Owner administration and the integrated mail test release are documented in [Owner and mail testing](docs/OWNER_AND_MAIL.md). See the work tracker for remaining acceptance gates.
