# Mobile webmail design and acceptance

Owner direction, 28 December 2026: make the live app mobile-first, using the
native iPhone Gmail interaction pattern as a reference, with original branding,
assets and implementation. This is required release work, not optional polish.

## Reviewed skill sources

Repository statistics were read from GitHub's public repository API on
28 December 2026. Stars describe reach, not verified quality or security; there
is no comparable independent rating across these skills. Reviewed source text
before installation, pinned revisions, and did not run third-party bootstrap CLIs.

| Candidate | Maintenance and reach observed | License and decision |
| --- | --- | --- |
| [Vercel React best practices](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/react-best-practices) | Repo 36,472 stars; last push Dec 11; skill 1.0.0 | MIT declared in skill and repo README. Installed pinned text guidance; direct fit for React/Next, request deduplication, small payloads and cheap renders. |
| [Vercel web interface guidelines](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/web-design-guidelines) | Same maintained repo; skill 1.1.0 includes pinned bundled rules | Repo README declares MIT. Installed for semantic controls, focus, reflow, safe areas, reduced motion and error recovery. |
| [Anthropic frontend design](https://github.com/anthropics/skills/tree/719bc4d770751e89b8937629f83a2f87bcdef070/skills/frontend-design) | Repo 213,045 stars; last push Dec 22 | Per-skill Apache-2.0 license. Installed pinned guidance for deliberate hierarchy, restrained motion, coherent copy and rendered critique. |
| [Impeccable](https://github.com/pbakaus/impeccable/tree/4216d6b1d942f86182a098b63badabaff4019138) | Repo 132,054 stars; last push Dec 28; skill 4.13.21 | Apache-2.0. Reviewed its Operate/Read approach and audit scope. Not installed: it introduces a broader launcher/context workflow that has not been fully audited. |
| [Vercel React view transitions](https://github.com/vercel-labs/agent-skills/tree/18e8440f8e9eebe072fe1617bf19af957e942a97/skills/react-view-transitions) | Same maintained repo; skill 1.0.0 | MIT declared. Considered, not installed: simple CSS feedback meets the current interaction need without changing rendering APIs. |

## Synthesis and conflicts

Use familiar mail navigation and dense, readable rows. The task is an operational
inbox, not a marketing hero. Preserve the established neutral/blue theme and
system typography; distinctive branding must not override predictable controls.
Use sentence case consistently despite conflicting title-case guidance. Native
buttons already provide keyboard behavior; do not add redundant key handlers.
Use scoped, component-owned ephemeral caches and revalidate authorization;
generic cross-request LRU/localStorage recommendations are inappropriate for
private mail. Keep page reflow correct by sizing/wrapping content, rather than
hiding broken controls with global overflow clipping. Motion explains a user
action, never every poll or background refresh. No new animation dependency.

References: [Gmail iPhone listing](https://apps.apple.com/us/app/gmail-email-by-google/id422689480),
[WCAG reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html),
[Core Web Vitals](https://web.dev/articles/vitals). Gmail's code, artwork, logo
and proprietary assets are not copied. Screenshot references are research only.

## Visual plan

System UI type, left-aligned sender/subject and content, tabular dates/counts.
Existing palette: canvas `#F8FAFC`, surface `#FFFFFF`, text `#0F172A`, muted
`#475569`, accent `#1D4ED8`; corresponding dark tokens stay in the CSS system.
Compact search and folder/account controls sit above the list. Compose is a
clear primary action; drafts and outgoing status stay reachable. Reading and
composing replace the list on phones, with a visible back/close action. Desktop
uses two panes. Toolbars and forms wrap at narrow widths; scrollable content
stays inside its pane. Safe-area space protects bottom actions.

## Required acceptance matrix

- Widths: 280, 320, 360, 375, 390, 414, 430, phone landscape, tablets, desktop.
- Both themes; reduced motion; keyboard and screen-reader semantics; visible
  focus; usable touch targets; no unintended horizontal page scroll or clipping.
- Long subjects, names, addresses and URLs; wide HTML source remains inert/plain
  text until an independently validated safe renderer exists; attachment chips.
- Text zoom/reflow, short viewport and keyboard-sized viewport, safe-area CSS.
  Emulation does not establish real iOS keyboard or physical-device acceptance.
- Loading, empty, offline, error, recovery and permission-revocation behavior.
- New mail, external sends/replies, provider flags/moves/deletes and counts;
  bounded polling fallback and observed freshness. Never infer IMAP IDLE support.
- Ephemeral cache scope includes identity/mailbox; stale requests cannot overwrite
  newer data; logout/revocation clears access; no persistent private-mail cache.
- Measure cold/warm loads, interaction/update latency, network/payload/bundle,
  slow CPU/network and five-user workload while sync runs. Lab measurements are
  not field Core Web Vitals or proof of every user's network performance.
- Playwright screenshots, axe audits and an independent diff/rendered review;
  address findings and repeat affected regression/security/sync tests.

This document adds acceptance requirements. It does not mark them passed.
