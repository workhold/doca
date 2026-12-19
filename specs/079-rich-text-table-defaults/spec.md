# Rich-text table creation and background palette

**Level**: standard
**Status**: verified
**Created**: 2026-12-19
**Decision**: Start new rich-text tables with blank, unstyled cells and show the background color choices on multiple rows. Add four more preset colors. Publish the Slate patch first and then release Doca with the exact npm dependency.

## Scope

Rich-text table creation in the Doca toolbar and Slate slash and block menus. This changes interactive defaults and palette layout within the existing table model. The release baseline is Doca 0.3.30 with Slate 0.4.39. Slate 0.4.40 contains the initial fix. The targets for the expanded palette are Slate 0.4.41 and Doca 0.3.31.

## Acceptance

- **AC-001**: Creating a table from the toolbar, slash menu, or block menu gives the requested dimensions and every cell starts blank, with no background or generated column label.
- **AC-002**: The cell background palette keeps the preset, clear, and custom controls inside the popover on multiple rows. Selecting or clearing a color updates the selected cells.
- **AC-003**: Tables with authored first-row text and fills open with those values intact.
- **AC-004**: Teal, orange, pink, and indigo are available as preset cell background colors.

## Architecture and compatibility

[The editor integration contract](../../docs/editor-integration.md) assigns native creation and formatting to Slate. The creation paths use Slate's existing blank table constructor. The headless factory, imports, and stored table and collaboration formats are outside this change. No compatibility decision is needed because creation uses the same cells and fields and existing tables keep their current read and write paths.

## Design

The native table command and both insertion menus create the blank model directly. The background popover uses a four-column grid for ten presets, the clear action, and the custom color control. Preset, clear, and custom selections use the existing cell formatting command.

## Tasks

- [x] T001 Update the native interactive creation paths in Slate. AC-001, AC-003.
- [x] T002 Lay out the native palette swatches across rows. AC-002.
- [x] T003 Verify the three behaviors in an isolated Doca browser session. AC-001, AC-002, AC-003.
- [x] T004 Pin the official npm artifact and run Doca integration checks. AC-001, AC-002, AC-003.
- [x] T005 Add and verify the four presets and pin the updated Slate release. AC-002, AC-004.

## Validation

**Result**: passed

The candidate and official archive for Slate 0.4.41 match byte for byte.

| Acceptance | Evidence |
| --- | --- |
| AC-001 | Chromium and WebKit each saved a blank 2 × 3 table from the Doca toolbar, Slate slash menu, and Slate block add menu. All six cells had empty text and no background field. |
| AC-002 | Both engines showed all twelve controls on three aligned rows at desktop width and at 390 px and 320 px. Preset, clear, and custom selections saved the expected fill. |
| AC-003 | Both engines reopened a saved cell with its authored text and fill. A separate fixture created with Slate 0.4.39 retained the original labels, fills, and authored heading when opened. |
| AC-004 | Both engines applied and saved the four new preset fills to a synthetic table. |

The browser runs used the Doca production Web build with the official Slate 0.4.41 npm package and isolated SQLite documents. Slate 0.4.40 and 0.4.41 each passed type checking, 278 tests, the library build, and Node ESM imports. Slate 0.4.40 also passed the 60-second collaboration idle check. The 98 declarations and codec, headless, Yjs, and conversion entry files matched byte for byte across 0.4.39, 0.4.40, and 0.4.41.

Doca with Slate 0.4.41 passed `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm typecheck`, `pnpm sdd:check`, and `pnpm docs:check`. The targeted editor-package-upgrade, document-integration, and collaboration suites passed 61 tests. The Redis-backed case was skipped because the test Redis URL was unset. Documentation and SDD tooling passed 19 tests. Raw browser captures and logs are under `artifacts/verification/rich-text-table-defaults/palette-expansion/`.

[Slate table fix](https://github.com/smartdoca/slate/pull/30) · [Expanded background palette](https://github.com/smartdoca/slate/pull/31)
