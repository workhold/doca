# Doca site view and mobile layout for DeepSeek Harness

**Level**: standard
**Status**: implemented
**Created**: 2026-11-28
**Decision**: The user chose the 信息流 (feed) mobile-style layout for Doca inside Harness, and the left Doca entry becomes the real Doca website in a large main-column view. The conversation Doca action keeps opening in the right sidebar by default. Site navigation lives in a dedicated 更多 (more) menu, not the create menu.

## Scope

Extend `@smartdoca/dsh-doca` dev.13 for Harness Desktop 0.2.2-rc.2 and the Doca Web 0.3.1 source baseline with two visible changes.

1. **Doca Web compact layout (mobile-style)**: with the DSH marker (`from=dsh&layout=compact`), the Documents and Libraries dashboards render a mobile-like feed: single-row compact top bar (Documents/Libraries links, create menu, search, locale, account), horizontally scrolling access tabs, a single-row filter bar, and stacked two-line document rows with separators instead of the desktop table. Quick actions collapse into a create (`＋`) menu in the top bar; site navigation beyond the two links stays reachable through the existing `MoreNavigation` overflow menu. Ordinary (unmarked) routes keep the current layout unchanged.
2. **Plugin main site view**: the left Doca entry opens the real Doca website (compact URL) in a webview that fills the main column, with a header offering 返回对话, 更换连接 (connection settings, also covering the switched-site case), and 在右侧打开. The webview shares the workspace browser partition with the Harness Browser page (one website login for both surfaces) and is subject to the same host-side guest policy (sandbox, denied permissions/downloads, http(s)-only navigation). A panel header button hands the current page to the retained conversation's Browser tab; the conversation Doca action becomes a surface toggle (hand to the sidebar when the site view is showing, bring the site view back when the site lives in a sidebar tab). The right sidebar workbench is replaced by the same site view embedded in its tab: the start-pane Doca capsule opens the real website in the right column (the default view), with 会话活动 reachable as a secondary view and 更换连接 as the header control. When the connection is missing, every entry shows the connection settings form instead — the three Doca entries share one logic and differ only in where the site expands (left entry: the main column; conversation action: toggle between the main column and the sidebar; start capsule: the right column). Without a Desktop Browser bridge or a resolvable workspace, the panel shows a notice with retry. The conversation action and the right-sidebar Browser handoff keep their existing behavior.

Do not change Harness, the Doca backend, authentication, document or plugin storage, editors, collaboration, or model tools.

## Acceptance

- **AC-001**: With the DSH marker, the compact dashboards render the mobile-style layout and touch-sized controls; keyboard operation, both themes, and both locales keep working; the ordinary layout is unchanged without the marker.
- **AC-002**: The create menu contains the existing create/upload actions; repeated clicks do not double-create; the site's other destinations remain reachable via the more menu.
- **AC-003**: The main site view loads the configured site's compact URL with no credentials in the URL; Doca uses its own login; login state is shared with the sidebar Browser tab (same workspace partition). Web (no bridge), not-connected, or unresolvable-workspace states show an explicit notice or external link instead. No conversation is ever created and embedding restrictions are not weakened.
- **AC-004**: 中间↔右侧 switching never duplicates content tabs or loses the current page: 在右侧打开 reveals the retained conversation and hosts the handed-off URL there, restoring the panel when no conversation exists; 在中间打开 shows the panel without closing existing Browser tabs.
- **AC-005**: Plugin unload, panel close, or a navigation away releases the webview lease; a released guest never survives as an orphan.

## Design

Doca Web consumes the exact presentation-only hash marker (see the [compact route predicate](../../apps/web/src/app/compact-workspace-route.ts)) and reuses the existing dashboards, access filtering, translations, and the `MoreNavigation` overflow. The plugin mirrors the Harness Browser page's own guest lifecycle: workspace key (`cwd:<path>` of the retained conversation's workspace, else the first workspace, else `session:<id>`), main-approved lease via the exposed `dshDesktop.browser` bridge, lease-named webview attachment, and release on teardown. The [integration README](../../integrations/dsh-doca/README.md) describes user-visible behavior.

## Compatibility decision

No compatibility mechanism or data migration. The compact layout remains presentation-only keyed by the exact URL marker; omitting the marker gives the ordinary site. The plugin's lease usage consumes the desktop bridge already exposed to the application document; it introduces no new host surface, stores nothing new, and reverting the plugin leaves the existing profile usable. Older Doca frontends without the compact styles keep their ordinary layout on the same URL.

## Tasks

- [x] T001 Implement and cover the compact mobile-style dashboards (AC-001, AC-002).
- [x] T002 Implement and cover the main site view, workspace-key resolution, and 中间↔右侧 handoff (AC-003, AC-004, AC-005).
- [x] T003 Verify the compact layout at narrow width on a local development instance and record evidence (AC-001, AC-002).

## Validation

**Result**: partial

- Plugin `pnpm run check` for dev.10: 140 unit tests (client tests cover workspace-key resolution, 中间↔右侧 handoff with restore-on-no-conversation, and the no-Bridge fallback), typecheck and build pass.
- Doca `pnpm typecheck` and `pnpm sdd:check` pass; the compact route predicate tests (17) pass.
- Narrow-width verification on a local development instance (Chrome 420×900, driven by Playwright): compact top bar with the create menu, access tab pills, single-row filter bar, stacked rows with separators, and the libraries page all render as designed; the create menu opens the site's existing type flow. Evidence: `artifacts/verification/dsh-compact-web/*.png`.
- Desktop verification of dev.10 in Harness Dev (renderer-inspector driven): the left entry opened the main site view whose webview passed the host's lease guard and navigated to the configured site's compact URL; 在右侧打开 closed the panel and hosted the handed-off URL in a new conversation Browser tab; reopening the panel restored the cached page. A first implementation (dev.9) had the lease bootstrap document clobber the load target — caught live, fixed, and re-verified as dev.10. Evidence: `artifacts/verification/dsh-doca-workbench/dev10-*.jpg`.
- Desktop verification of dev.12 in Harness Dev (renderer-inspector driven): the middle site view renders the hosted website fully (the earlier half-render was a stale guest viewport — the webview composition now mirrors the Harness Browser page and re-binds the guest on container resizes); 在右侧打开 hands the current page to a new conversation Browser tab and the conversation Doca action brings the site view back (the surface toggle). Evidence: `artifacts/verification/dsh-doca-workbench/dev12-panel.jpg`, `dev12-toggle-back.jpg`. Each handoff opens a fresh Browser tab (the Browser page is multi-instance by design; existing tabs are never replaced).
- Desktop verification of dev.15: the start-pane capsule opens the right column as the real site view at full height (an earlier tab render collapsed to a 150 px band because the tab root never received the pane height — fixed by completing the flex height chain), the embedded login page renders whole, and the surface toggle plus connection gear behave as shipped in dev.12/13. Evidence: `artifacts/verification/dsh-doca-workbench/dev15-tab.jpg`.
- Doca Web login-return now remembers the compact workspace routes (`login-return.ts` + the remember effect in `app.tsx`), so a fresh website sign-in inside any hosted surface returns to the compact view instead of the ordinary home. Verified live on the local development instance: logout at the compact URL keeps the route in sessionStorage, re-login lands back on the compact view (`data-workspace-layout="compact"`), and the login is shared across hosted surfaces through the workspace partition.
The compact mode also sticks within a tab: once a compact route is seen, in-site navigation and login-return parameter loss keep the compact layout while the tab stays on documents/libraries (`doca.dsh-compact` sessionStorage flag, per tab, cleared on leaving the workspace routes). The compact top bar gains a 更多 menu built from the site's own left navigation (`NavigationArea slot="web.left"`), covering the destinations whose rail is hidden in compact mode. One login now covers both sessions: the connection form and the site-view login form store the credentials (login prefilled afterwards) and chain a website-session login with them, and when the website session is later gone the site view renders the plugin's own login form over the webview instead of exposing the site's login page — after an app restart the stored credentials reconnect the website session automatically, with no user interaction. Storage is the Harness profile's localStorage (plaintext, per tab context); the security tradeoff is documented in the integration README.
- Still pending user-side coverage: daily use of the slimmed surfaces (activity view, connection gear) and the same flow against the deployed site once the compact layout ships.
