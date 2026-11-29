# Doca workbench in DeepSeek Harness

**Level**: standard
**Status**: superseded
**Created**: 2026-11-27
**Decision**: The user chose the real Doca website with a compact layout in Harness, rather than a second implementation of Doca inside the plugin. This changes presentation and navigation only.

## Scope

Extend `@smartdoca/dsh-doca` dev.8 for Harness Desktop 0.2.2-rc.2 and the Doca Web 0.3.1 source baseline. On supported Desktop configurations, the conversation Doca action and the left Doca panel's website links open the real Documents page in the existing Browser tab surface. Keep the left navigation, right Start card, quick search, read-only previews, and session activity. Do not change Harness, the Doca backend, authentication, document or plugin storage, editors, collaboration, or model tools.

## Acceptance

- **AC-001**: With a configured connection and a supported Desktop Browser, the conversation action opens the configured site's `#/documents?from=dsh&layout=compact`. The compact workbench shows accessible documents without a keyword and links to recent, favorites, and libraries.
- **AC-002**: A document opens in Doca's existing editor or read-only view as authorized. Creation, back to the list, and durable saves use existing Doca behavior; the compact layout does not create a separate editor or collaboration session.
- **AC-003**: The URL contains no credentials. Doca uses its own login. Without a site, open connection setup; Web, a disabled or unavailable Browser, or a global panel with no retained conversation surface offers an explicit ordinary-browser link when connected. A global panel with a retained conversation reveals that conversation and hosts the site in its Browser tab. Never create a conversation or weaken embedding restrictions.
- **AC-004**: Existing quick actions remain accessible. Repeated in-flight clicks, a change of conversation, or plugin unload do not send a stale open to another conversation; the plugin does not replace existing content tabs.
- **AC-005**: Compact document browsing fits a 390 px viewport, supports keyboard operation and existing locales and themes, and does not alter the ordinary site layout or its saved preferences.

## Design

Reuse the registered Harness Desktop `browser` page with `openTab` and scope the launch to the currently mounted conversation. The left Doca panel is a global panel without a session sidebar, so its `openTab` callback first returns to the retained conversation (`selectPanel(null)` — a synchronous store notification for user gestures) and only opens the Browser tab once a conversation surface is mounted; with none, the callback throws and the link keeps its ordinary external behavior. Doca consumes the exact, presentation-only hash marker; reuse the Documents and Libraries dashboards, the existing `GET /api/v1/resources` access filtering and native document routes. The compact layout uses existing translations, collapses repeated navigation and moves secondary controls out of the primary reading path. The [integration README](../../integrations/dsh-doca/README.md) describes the existing shortcuts and this workbench behavior.

## Superseded

This design was replaced before release by [023-dsh-doca-site-view](../023-dsh-doca-site-view/spec.md) and has no remaining user-visible part: the site is no longer hosted in a Browser tab but embedded in a main-column view and in the plugin's own right-sidebar tab, and the compact layout is no longer tied to the exact URL marker alone. The compact Documents and Libraries dashboards it introduced (AC-001, AC-002, AC-005) are still the basis of the narrow layout and are specified there. The login-return limitation recorded below was later lifted at the user's request (023 validation); that change to Doca's own login-return flow was excluded here pending a separate agreement, which the user gave on 2026-11-29 by choosing the current behaviour (recorded in 023). One use of the Browser tab this spec introduced remains: a reading tab's link to the full document. It opens a Browser tab only once the website session is confirmed; while the session is gone it shows the plugin's site view instead, so the Browser tab does not open on the site's login page ([023](../023-dsh-doca-site-view/spec.md), AC-003).

## Compatibility decision

No compatibility mechanism or data migration. Older Doca frontends already route `/documents` independently of hash query parameters; they use their ordinary layout, without a version check or adapter. Existing profile settings, credentials, and documents are untouched. Omitting the marker opens the ordinary view; reverting the new plugin leaves the existing profile usable.

## Tasks

- [x] T001 Add and cover the plugin's scoped Browser handoff, setup and external-browser path (AC-001, AC-003, AC-004).
- [x] T002 Add and cover the compact Documents and Libraries workbench in Doca Web (AC-001, AC-002, AC-005).
- [x] T003 Run isolated UI checks, record what was exercised, and package the plugin (AC-001, AC-002, AC-003, AC-004, AC-005).

## Validation

**Result**: partial

An adversarial review (3 lenses, 19 agents, every finding double-checked by independent skeptics) over the compact Web implementation and the plugin handoff produced 8 raw findings; 6 were refuted as intended behavior or unreachable. Two confirmed, both low:

- **Known limitation (accepted for this change)**: the first Doca website sign-in from the compact URL lands on the ordinary home layout, because Doca's login-return only remembers `#/r/<uuid>` deep links (pre-existing behavior for every non-document deep link). One click on the conversation action restores the workbench; the Browser tab's Back control also returns to it. Fixing it would touch Doca's login-return flow, which this spec excludes; recorded at the time as an optional follow-up requiring its own agreement (given on 2026-11-29, see Superseded).
- **Fixed in this change**: the workbench footer copy still described the old full-workspace target; the hints now describe the compact documents view.

The compact Doca Web implementation, route predicate tests (17 passing), and the DSH plugin's isolated evidence are present locally. The plugin's 140 unit tests and build pass for dev.8.

Desktop verification of dev.8 (installed from `artifacts/verification/dsh-doca-workbench/smartdoca-dsh-doca-0.1.0-dev.8.tgz`, sha256 `42440eb8…d6c70`, into the isolated Harness Dev profile; driven through the renderer inspector): with the right sidebar collapsed and no tabs, the left Doca panel's 「打开 Doca 文档」 click closed the panel, revealed the retained conversation, and hosted the real site in that conversation's Browser tab (`doca.heyphp.com` tab appeared and became active) — the pre-fix behavior opened the system browser instead. A second click opened a second Browser tab that loaded `#/documents?from=dsh&layout=compact` and stayed there, rendering the compact documents workbench (quick actions, access filters, 18 loaded items). Screenshots: `artifacts/verification/dsh-doca-workbench/panel-open-hosted.jpg`, `panel-open-compact.jpg`. The first navigation landed on `#/home` as the known limitation above predicts; the documented one-click workaround returned the compact view. Still pending user-side coverage: a first-time website sign-in inside the Browser tab, and editing/save behavior in the hosted website.
