# Compact workspace browsing in Harness and on mobile

> The selection of the compact layout and the narrow document header were later changed by [029-compact-layout-narrow-viewport](../029-compact-layout-narrow-viewport/spec.md): a phone-sized viewport is compact by default, so the scope line and the final clause of AC-001 ("a new unmarked tab stays regular") no longer hold for such a viewport — the explicit opt-out marker of AC-001 still works — and the narrow layout of AC-002 is described by 029. The coverage of the workspace routes is unchanged. The later [mobile app release](../032-mobile-app-mvp/spec.md) uses native bottom tabs on narrow screens and the browse rail on wider screens.

**Level**: standard
**Status**: implemented
**Created**: 2026-11-29
**Decision**: Keep Doca in its narrow layout while browsing inside DeepSeek Harness and use the same compact browsing model in the Android and iOS app.

## Scope

On the Doca 0.3.1 source baseline at `4497c83`, the compact layout is only used for Documents, Libraries and resource pages. Visiting another section can render the regular layout and drop the per-tab selection. Extend compact presentation to the existing signed-in workspace and settings views, including pages loaded by plugins. Keep the regular layout for an unmarked, unselected browser tab. In the native Expo app, move browse navigation from the bottom bar and account drawer to a left icon rail with the content beside it. Native browsing and editing stay native where already supported; clearly labelled web-only destinations open Doca in the system browser without a credential handoff.

Authentication, public views, access checks, router destinations owned by plugins, editor integration, collaboration, storage, and deployment are outside the change. Dedicated connection, invitation and native WebView screens retain their existing markup and access rules.

## Acceptance

- **AC-001**: A DSH-marked tab remains compact across internal navigation, including a visit to a non-list section and a return to a document, back/forward and reload. Entering or leaving a standalone flow does not clear the selection. An explicit noncompact layout/source in a workspace hash clears it; a new unmarked tab stays regular.
- **AC-002**: Documents, libraries, home, AI, knowledge books, folders, shared folders, groups, public resources, trash, tickets and reachable settings retain the compact chrome or their narrow standalone presentation at 280–560 CSS pixels. The common controls and row actions are usable without page-wide horizontal scrolling. Wide, inherently two-dimensional views can scroll within their own bounds.
- **AC-003**: On Android and iOS, the document feed, libraries, folders, search, pinned documents and AI are reachable from the left rail or its More view. Browse detail and extension screens retain the rail; login, document editing and AI conversation detail remain full width. Existing native navigation contributions and the AI session list stay reachable. The visible web-only sections have a labelled browser action and do not change native authentication or make a plugin eligible for native execution.
- **AC-004**: Ordinary desktop browsing, the DSH entry URL formats, the sign-in return destinations, and the mobile editor/plugin route allowlists are unchanged.

## Architecture and contracts

[Web workspace](../../apps/web/src/app/app.tsx), [Expo app](../../apps/mobile) and their private presentation helpers consume the existing navigation layout. No SDK, HTTP, database, credential or deployment interface changes. Update the user guide and link this spec from the [module index](../../docs/sdd-module-index.md). The earlier [site-view spec](../023-dsh-doca-site-view/spec.md) records the original compact coverage; this spec replaces its web layout scope and AC-006, not the historical validation or the plugin lifecycle behavior.

## Compatibility decision

None. Use the existing URL markers and per-tab presentation flag in the same format. No adapters, conversion, dual state, or migrations. The existing session, account, cache, settings, and plugin container formats are not changed.

## Design

Keep compact selection independent of destination and evaluate it before rendering either signed-in shell. Retain the existing compact header and site navigation in the web view; compact rules adjust the same content rather than duplicating authorization or page logic. The native rail reads the resolved mobile placements; More retains secondary placements and uses the same-origin built-in web paths for web-only destinations. Search and pins use the existing native search and resource list. Retain full canvases for authentication, editing and conversation detail.

## Tasks

- [x] T001 Keep and render compact mode on workspace destinations; cover transitions (AC-001, AC-004).
- [x] T002 Fit the menus and existing page controls/rows in narrow web views (AC-002).
- [x] T003 Install native browse rail and preserve existing destinations and boundaries (AC-003, AC-004).
- [x] T004 Update current guidance, verify routes, run typechecks and record browser/device coverage (AC-001–AC-004).

## Validation

**Result**: partial

Web behavior verified in a real browser and live in a real Harness Dev Electron webview (isolated throwaway DSH home and fixture site serving this branch's web build: compact entry, 更多-menu section switches, back/forward, `#/m/r` preserving the selection, `layout=normal` opt-out, library contents overlay); mobile verified by typecheck and code review only, with no Android/iOS device or simulator run in this environment. Branch: `codex/compact-workspace-browsing`.

AC-001: with a disposable SQLite database, a synthetic administrator account and the worktree dev build, a tab that entered `#/documents?from=dsh&layout=compact` stayed compact (`data-workspace-layout="compact"` plus the `doca.dsh-compact` flag) on `#/home`, `#/files`, `#/groups`, `#/tickets`, `#/ai`, `#/knowledge-books`, `#/trash`, `#/discover`, `#/shared-files`, `#/account`, `#/preferences` and `#/mcp`, across an unmarked `#/documents`/`#/libraries` return, a full reload on `#/files`, and back/forward between library documents. `#/m/r/<uuid>` rendered the existing mobile editor shell while preserving the selection. `#/documents?layout=normal` and `#/libraries?from=web&layout=compact` cleared the flag and returned the ordinary layout. Route classifier cases: `tests/compact-workspace-route.test.ts` 76/76.

AC-002: at 280, 390 and 560 CSS pixels no page-level horizontal scrolling appeared on the sections above; the files, shared-folder, groups and ticket tables stay usable with wide tables scrolling in their own bounds. A library created through the compact create menu opened in the compact shell; the header 目录 control opened the library sidebar body as a bounded overlay (document tree, favorite, library settings, new-document action), closed on Escape, scrim click and navigation — including the library-settings link — and blank-document creation from the overlay landed on the editor still compact. A review round over the diff found the overlay's tree was initially hidden by the pre-existing ≤1200px icon-rail rules and the overlay could inherit a persisted collapsed-sidebar preference; after restoring the labelled presentation and scoping the collapse rule, the overlay's tree, heading and labels were re-verified visible by computed style and box height at 280 px, 390 px and with the collapse preference at 1280 px, and the files list header was aligned with its rows' name track.

AC-003: the native rail and More page changes typecheck (`pnpm --dir apps/mobile typecheck`); `mobile.bottom` and `mobile.account` render icon-only in the rail, detail routes (`/document/`, `/plugin/`, `/ai/`, login, scan) stay full width, and the More page lists web-only sections with a labelled same-origin browser open. After the review round the rail no longer mounts the `mobile.more` slot (the More page owns it), the account/session drawer moved to the root layout so its scrim covers the rail, labelled rows keep left alignment, text-only placements still show an icon in the rail, the More entry navigates instead of stacking, and the shared resource list pads past the home-indicator inset. Native behavior on a real Android/iOS device is not verified in this environment.

AC-004: `pnpm typecheck`, `pnpm sdd:check`, `pnpm docs:check`, `tests/i18n-coverage.test.ts` and the compact route tests pass on the branch. The DSH entry URL formats, sign-in return destinations and the mobile editor/plugin route allowlists are unchanged in the diff.
