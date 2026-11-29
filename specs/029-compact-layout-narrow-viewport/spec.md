# Compact layout on phones and room in narrow panes

**Level**: standard
**Status**: implemented
**Created**: 2026-11-30
**Decision**: Make the compact layout the default for phone-sized browser viewports, and give each group of a narrow compact page a row of its own instead of squeezing tabs, title, marks and tools into one line.

## Scope

On the 0.3.3 source baseline at `467fbfe`, the compact layout of the web shell is selected only by the DSH URL marker, so a phone shows the ordinary layout unless its browser tab once opened a marked address. Where the layout is used in a narrow pane, the document header places the workspace tabs, the document title, its access tag, pin, favourite and history in one line, so a long title is cut to a few characters and the remaining controls wrap and run past the pane's edge; the rich-text page keeps its paper width and is cut off; opening comments squeezes the page; list filters hide their sorting behind a scroll without a bar.

Change what selects the layout for a tab, how the compact header arranges its groups, and how pages and comments fit a narrow pane, for widths from 320 px up to the point where the ordinary compact arrangement fits. Cover the decision logic with unit tests and keep the DSH entry URL formats.

The ordinary desktop layout, the DSH plugin, the native mobile app, the server, stored data and the editor packages are outside the change.

## Acceptance

- **AC-001**: A signed-in tab without a layout choice of its own shows the compact layout in a phone-sized viewport, which is at most 480 CSS pixels wide or a touch viewport at most 960 wide and 480 tall, and the ordinary layout in a wider window. The default follows the viewport while the tab is open, in the Chinese and the English interface.
- **AC-002**: A tab's choice still comes from its URL. On a list route or a document route a layout value names the display: `layout=compact` chooses the compact layout — with any source or none — and any other layout value, `layout=normal` above all, chooses the ordinary layout, also in a phone-sized viewport; the `from` value travels with it as the source of the request and does not decide. Either choice lasts for the tab across workspace navigation and a reload. Leaving the workspace routes ends the choice, so the viewport's default applies again, and a new tab starts without a choice. A sign-in returns to the marked route only for a layout that the marker chose. The DSH entry URL format is unchanged.
- **AC-003**: A compact document page narrower than 840 CSS pixels has a header of three rows: the workspace tabs with the account tools; the document's title with the way back for a personal document, its access tag, pin and favourite; and the document's actions, with presence at the left and find, share, mode switch and menu at the right. From 840 pixels the title joins the row of the tabs. No header control is cut off or covers another, and the title keeps the width that its row leaves.
- **AC-004**: At 480 CSS pixels and below no group of the header is split across rows: the groups keep to whole rows in the Chinese and the English interface, stacking when they do not fit beside each other. The language choice is an entry of the account menu, the contents control shows its icon only, and a document page leaves creating and searching the workspace to the lists, which the tabs reach in one tap.
- **AC-005**: In a compact pane a rich-text page wider than the room it has, which is its paper width with 40 pixels of margins, also while the comments area is open, fills that room instead of being cut off. A page that fits keeps its paper width, and a PDF export keeps the chosen paper width. The ordinary layout keeps its paper floor.
- **AC-006**: Below 720 CSS pixels the comments of a compact page no longer squeeze the page. For rich text the comments area is a sheet over the lower part of the pane that stays in place while the page scrolls. For Markdown, spreadsheet and canvas documents the toolbars stay above the document and the comments dock is a sheet below the document under 560 pixels, or a panel at its right from 560 pixels.
- **AC-007**: In a compact pane the filters of the documents, libraries and trash lists wrap instead of hiding the sorting behind a scroll that shows no bar; the buttons of a trash row stay inside the row; below 840 pixels the Markdown toolbar is one row that scrolls sideways with the view switcher first; the link form and the emoji palette of the rich-text toolbar open inside the pane; a search result ends with an ellipsis instead of running past the results, in the ordinary layout's search dialog as well.
- **AC-008**: The ordinary layout's header is unchanged: it keeps the account tools in the row of the document's actions and its header rules. The route, page layout and sign-in return tests, the typecheck and the DSH plugin's address tests pass.

## Architecture and contracts

The [web shell](../../apps/web/src/app/app.tsx) and its private helpers change: [the route helpers](../../apps/web/src/app/compact-workspace-route.ts) gain the viewport default and the tab's choice, [the page layout helper](../../apps/web/src/features/documents/document-page-layout.ts) decides whether a paper fits a room, and a [fit-pane context](../../apps/web/src/features/workspace/fit-pane.tsx) tells the rich-text editor that its pane cannot scroll sideways. The layout of the header in compact mode is a style concern of [workspace-density.css](../../apps/web/src/features/workspace/workspace-density.css); the page, comments and toolbar rules sit with the editor stylesheets they extend.

No SDK, HTTP, database, credential, navigation placement or deployment interface changes. The hash marker stays the private contract with the [DSH plugin](../../integrations/dsh-doca/README.md) in this repository and keeps its exact form. The [browsing spec](../025-compact-workspace-browsing/spec.md) keeps the coverage of compact browsing and the native rail; this spec replaces its statement about which tab is compact and describes the narrow layout. The [module index](../../docs/sdd-module-index.md) names this spec for the compact layout.

## Compatibility decision

None. The per-tab key `doca.dsh-compact` in session storage is not persisted data and its format does not change: `1` still means that the tab chose the compact layout, a missing key still means no choice, and `0`, which means that the tab chose the ordinary layout, is a value that no earlier build wrote. Nothing reads, converts or falls back for an older format.

The URL marker changes by agreed direction (the user, 2026-11-30): the display is named by the pair of source and layout, the layout value alone decides, and the source stays recorded for a future presentation of its own, since the DSH presentation and the phone presentation need not stay one set. `from=dsh&layout=compact` — the format the [DSH plugin](../../integrations/dsh-doca/README.md) writes, pinned by its address tests — keeps choosing the compact layout unchanged; bare `layout=compact` and any other source with it now do the same, a layout other than compact opts out, and a source alone names no display. Nothing reads, converts or falls back for an older reader; an older site build simply ignores the marker as before.

## Design

A tab has a layout choice, not a flag: compact, ordinary, or none, kept in the per-tab key. The choice comes from a URL marker on a list or document route, as before; the marker is the pair of source and layout, so a future source — the DSH plugin, a phone browser, another host — can be presented differently by branching on its `from` while sharing the recognition. A tab without a choice follows a media query for phone-sized viewports, read through `useSyncExternalStore`, so the first paint already has the right layout and a tab that crosses the width follows. A marker that names another layout is a choice and is remembered, including on a phone, where before it only removed a flag that the default would have replaced. Leaving the workspace routes only ends the choice.

In a compact document header the account tools join the tabs inside the title box, and the title box opens up (`display: contents`), so the header lays out its own children — tabs, account tools, title, and the document's actions last — as rows: the document's actions always own the last row; from 840 pixels the title sits between the tabs and the account tools, and below that the tools come right after the tabs and the title takes the next row. Keyboard focus and reading order follow the markup, which is the phone's row order; from 840 pixels the account tools are focused just before the title that renders beside them. A compact list header keeps its tools as the header's last child, matching its single row. The sign-in link and the ordinary layout keep the previous placement. The back control of a personal document moves into the title line, and the way back, the access tag and the quick marks stay with the title. The language switch is rendered inside the account menu for compact headers only.

A rich-text page in a pane that cannot scroll sideways uses the fluid page width whenever its paper, with margins, does not fit the room left beside the comments column; the chosen paper width is still what a PDF export uses. When the comments area is open below 720 pixels, the editor marks its columns so that the comments area becomes a sticky sheet: it is ordered before the page, pulled over the page by a negative margin and pinned to the bottom of the scroll box, so the page keeps the full width and scrolls behind it. The dock of the other editors keeps the document's column flow: toolbars, document, then the dock, which is a sheet under 560 pixels and an absolutely positioned panel from 560 pixels, with the other rows keeping their distance from it.

Narrow rules are scoped to the compact shell attribute and to the phone width where they hide or move something, so the ordinary layout and wide panes keep their previous rules. Two repairs apply wherever their component renders, the ordinary layout included: a search result ends with an ellipsis instead of running past the results, and an account menu taller than the window scrolls instead of being clipped.

## Tasks

- [x] T001 Tab choice, viewport default and sign-in return (AC-001, AC-002, AC-008).
- [x] T002 Header rows of a compact document page; account tools placement; language in the account menu (AC-003, AC-004, AC-008).
- [x] T003 Page fits its pane and keeps its paper for export (AC-005, AC-008).
- [x] T004 Comments sheet and comments dock in a narrow pane (AC-006).
- [x] T005 List filters, trash rows, Markdown toolbar, toolbar popups and search results (AC-007).
- [x] T006 Unit tests, spec records and browser verification at 320 to 1200 pixels (AC-001 to AC-008).

## Validation

**Result**: partial

Verified on the worktree dev build against a disposable SQLite database and a synthetic administrator account, in headless Chrome with device emulation (touch and mobile viewport at 320, 360, 390, 430 and 844 by 390 pixels; a desktop viewport at 481, 564, 740, 839, 840, 900, 1100 and 1280 pixels), with the Chinese interface throughout and the English interface for the header. A seeded document with a four-column table and a long code block was inspected at 390 pixels in the compact layout: the table scrolls inside its own bounds and the code block scrolls inside its block. Not verified: a physical phone or tablet, Safari and Firefox, a canvas document with its comments dock open, and several collaborators in the presence control.

AC-001, AC-002: `tests/compact-workspace-route.test.ts` covers the choice, the pair-named display (`layout=compact` alone, any source with it, a source alone naming nothing), the opt-outs — including one named in the address search, which the hash-silent marker also honours — the viewport query and the subscription; `tests/login-return.test.ts` passes with the compact-marked list route returning to itself. The DSH plugin's `site-address` suites pin its `from=dsh&layout=compact` addresses and pass unchanged. In the browser, unmarked routes rendered the compact shell at 320, 360, 390, 430 and in a touch viewport of 844 by 390 pixels, and the ordinary shell at 1280 pixels; `#/documents?layout=normal` at 390 pixels rendered the ordinary layout for that tab.

AC-003, AC-004: `AC-003` and `AC-004` were measured on library documents and on personal documents at each phone width and at 564, 740, 839, 840 and 900 pixels: three header rows below 840 pixels and two from 840 pixels, no header control outside the header or under 28 pixels, and one row per group at 360 pixels in Chinese and in English.

AC-005: `tests/document-page-layout.test.ts` pins the paper fit at 834 pixels for A4 and 1163 pixels for A3 and the unchanged paper floor of the ordinary layout. In the browser the page of an A4 document measured 366 pixels at 390, 540 at 564, 700 at 740 and its paper width of 794 at 900 and 1280 pixels. The PDF export width was checked in the code only.

AC-006: the comments sheet of a rich-text document stayed in place while the page scrolled at 390 pixels; the Markdown dock kept the toolbar above the document at 390 pixels and was a right-hand panel at 564 pixels; the spreadsheet's dock opened below the document at 390 pixels.

AC-007: the filter rows of the documents, libraries and trash lists wrapped at 320 and 390 pixels; trash rows were inspected at 564 pixels; the Markdown toolbar was one row at 320, 390 and 564 pixels, where the view switcher is visual-first by `order` alone and keeps its last place in the markup, so a keyboard user reaches it after the other tools; a search opened from the compact header at 320 and 390 pixels kept its results inside the dialog with an ellipsis on long titles; the link form and the emoji palette of the rich-text toolbar opened inside the pane at 740, 900 and 1100 pixels.

AC-008: `pnpm typecheck` passes; `tests/compact-workspace-route.test.ts` (86 cases), `tests/login-return.test.ts` and `tests/document-page-layout.test.ts` pass, as do the DSH plugin's `site-address` and `site-guest` suites (50 tests), whose one stale comment about the unmarked link was updated. The document, documents-list and preferences headers of the ordinary layout at 1280 pixels were measured box for box on this branch and on the baseline and are identical; the language switch is the last control of the ordinary header again. The search-hit ellipsis and the account-menu scroll clamp apply to the ordinary layout by design (see Design); neither was measured in an ordinary-layout browser run.
