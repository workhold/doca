# Formatted headings, library width, and file-first import

**Level**: standard

**Status**: verified

**Created**: 2026-12-16

**Decision**: Implement the workspace behavior requested in [issue #247](https://github.com/workhold/doca/issues/247) and discussions [#245](https://github.com/workhold/doca/discussions/245), [#250](https://github.com/workhold/doca/discussions/250), and [#249](https://github.com/workhold/doca/discussions/249).

The maintainer chose local Slate implementation and verification and deferred public npm publication. Doca's registry dependency is Slate 0.4.37. The isolated workspace build used the locally packed Slate 0.4.38.

## Scope

The baseline is Doca 0.3.23 with Slate 0.4.37. The work covers rich-text body headings, the expanded side-by-side library directory on Web and desktop, and the Web workspace's document creation and import actions, including the bundled desktop frontend. Each change uses the existing editor, layout, or import boundary.

## Acceptance

- **AC-001**: A body heading keeps its level and remains in the outline and section folding after adding a numbered list, bullet list, to-do, or quote through a supported editor shortcut. Setting the heading level after formatting also keeps that formatting. The editor's dedicated document title uses its existing title behavior.
- **AC-002**: Typing `1.` followed by space continues from the last numbered sibling heading of the same level and indentation within the current section. Body text and deeper headings may intervene. A higher heading or an unnumbered peer starts a new series. An explicit number above one starts from that number. The chosen order uses the existing list representation and survives a reload or another editor viewing the document.
- **AC-003**: An expanded side-by-side library directory can be widened or narrowed by dragging or using the arrow keys on its separator. Width stays bounded, survives reload via local storage, and leaves the existing collapsed and compact layouts available.
- **AC-004**: The local import action opens the system file picker directly. DOCX, XLSX, PPTX and supported images proceed with their single destination. MD, Markdown and PDF offer rich text or Markdown after a file is picked. Canceling before import creates no resource, and an unsupported filename gives localized feedback.
- **AC-005**: A selected import creates a document in the requested personal or library location through the existing converters and authorized resource creation. Existing-file selection through Doca remains available. Progress and errors stay visible.

## Architecture and contracts

[Editor integration](../../docs/editor-integration.md) assigns paragraph formatting and input commands to Slate. The [file exchange contract](../../docs/editor-file-exchange-contract.md) assigns local file selection and document creation to Doca. [Desktop](../../docs/desktop-client.md) uses the same workspace UI and stores frontend settings in its own WebView origin. The local width and file import interactions are documented in the [document experience guide](../../docs/document-experience.md).

## Compatibility decision

Slate already models and renders heading, list, to-do and quote together using the existing paragraph properties. The shortcuts write the same properties through the ordinary editor transaction. The current list start field expresses a continued heading number where the existing renderer needs an explicit value. The workspace adds a local preference for a previously fixed width and dispatches to existing converters. A compatibility agreement is inapplicable because this work introduces no old-format handling, schema change, or migration.

## Design

Compose Slate paragraph attributes on shortcut input. Look for the preceding peer heading within its section to determine the initial number. Apply the changes through the existing editor commands and collaboration transport. Validate with a local package archive.

Mount a focusable vertical separator alongside the expanded library sidebar. Pointer capture keeps dragging across pane boundaries. Apply the width to the grid as the pointer moves and save it locally when the drag completes. The 180–480 px range includes the existing 260 px default. Use the existing compact and collapsed layouts when the side-by-side library directory is unavailable.

Use one file input and extension-to-target mapping. Direct entry points open the picker from the activating click. Show only supported targets for a selected file, and retain the original destination while the picker or converter is active. Select a Doca file through the existing authorized picker.

## Tasks

- [x] T001 Compose Slate paragraph shortcuts and cover heading numbering and rendering (AC-001, AC-002).
- [x] T002 Implement and verify the local library splitter (AC-003).
- [x] T003 Route import from the selected file, preserve destinations, and localize the controls (AC-004, AC-005).
- [x] T004 Verify the applicable source, assembly, browser, and documentation checks (AC-001 through AC-005).

## Validation

**Result**: passed

On 2026-12-16, Slate 0.4.38 source passed `yarn typecheck`, `yarn test` (274 tests), `yarn build:lib`, and `yarn test:node-esm`. The packed archive has SHA-256 `5037e83e714aa2a79d57a4d4ea9e3c948e18c7178347f61a4a66d24b26a6f141`. The Doca 0.3.23 verification build used this archive with a temporary local dependency.

| Acceptance | Observed result |
| --- | --- |
| AC-001 | Chrome 159 applied all four body-heading decorations through typed shortcuts. Formatted headings appeared in the outline and took part in section folding. Slate source tests covered applying a heading after other attributes and dedicated title behavior. |
| AC-002 | Slate source tests covered explicit starts and heading boundaries. Chrome continued numbering across prose and a deeper heading, and a second page received the edit without echoing it. Restoring server content and reopening retained the heading and its marker. The packed frontend also passed these browser checks against the server using its registry Slate 0.4.37. |
| AC-003 | Chrome 159 and WebKit 26.5 passed drag, live pane sizing, keyboard limits, reload, collapse and narrow viewport checks. The desktop frontend builds passed. Verification used the shared Web workspace and WebKit. A packaged desktop application was outside the test run. |
| AC-004 | Chrome and WebKit opened the system picker from the import action and passed cancellation, unsupported and corrupt file, and uppercase Markdown checks. Chrome exercised single-target DOCX, XLSX, PNG and PPTX and the two-target Markdown and PDF menus. |
| AC-005 | Chrome imported from Doca files into the selected library and created documents from local files in the personal and library destinations. It exercised the asset-backed PNG path. Chrome and WebKit exposed a conversion error and retry after a corrupt DOCX. |

Doca passed 206 tests across the editor, collaboration, file, spreadsheet, desktop context and language suites. The Redis-dependent collaboration case was skipped. The existing heading fold and code comment browser QA passed, including 60 seconds with zero content updates from view interactions. The build, frozen registry install, type checking, SDD, documentation and registry-source checks passed.

Browser checks used synthetic resources in isolated in-memory SQLite. The local package archive, browser harness, verified Web build and raw results are under `artifacts/verification/workspace-document-actions/`. Publication and deployment were deferred. Investigation and record-maintenance time were unmeasured. Checking the generated layout exposed the existing 260 px sidebar width, which was carried into the implementation.
