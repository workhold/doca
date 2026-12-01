# Spreadsheet copy falls back to the old way in hosts that deny the Clipboard API

**Level**: standard
**Status**: implemented
**Created**: 2026-12-01
**Decision**: While a spreadsheet view is open, a copy or cut the browser denies for lack of permission is written to the system clipboard through the browser's earlier copy path, so copy, cut and the statistic-bar copy work inside hosts that refuse the page the Clipboard API — and a normal browser keeps using the Clipboard API alone.

## Scope

Spreadsheet copy and cut are page-driven: the sheet is a canvas with no DOM selection, so the engine writes what was selected itself through `navigator.clipboard.write([text/plain, text/html])`. That call is permission-checked. In the DeepSeek Harness desktop app, whose guest sessions deny every permission (their discussion 10603; still denied on their master as of 2026-12-01), the write is rejected with `NotAllowedError`, the engine shows its 无法访问剪贴板 warning, and nothing reaches the system clipboard: Cmd+C and Cmd+X are dead there, and the statistic bar's copy button fails the same way. Upstream cannot take the fix (Issues and PRs are switched off; the report is [discussion 10603](https://github.com/deepseek-ai/deepseek-harness/discussions/10603)), so the host-side denial stands.

Change the page, not the engine: while a sheet view is mounted, a write the browser denies — and only that failure, only inside the user's own key press or click — is retried through a temporary `copy` event plus `document.execCommand("copy")`, which is not permission-checked. `write` and `writeText` are covered; text and HTML are written; reads, paste and every other error are untouched; the page's clipboard methods are put back when the last sheet view closes.

Outside the change: the editor package and its version, the server, stored data, every non-sheet page of the app, paste behaviour, and any host that grants the permission.

## Acceptance

- **AC-001**: In a host that denies the page the Clipboard API, Cmd+C and Cmd+X in the spreadsheet put the copied cell's text and HTML on the system clipboard, the statistic bar's copy button puts its value there, and the engine's clipboard warning does not appear. A copy opened inside the cell editor behaves the same.
- **AC-002**: In a browser that grants the write, the Clipboard API alone is used: the old copy command does not run and nothing else about the copy changes.
- **AC-003**: Only a `NotAllowedError` rejection that happens while the user's action still counts is retried. Every other failure is handed back to the page unchanged, a denied write carrying no text is not retried, and clipboard reads and paste are never touched.
- **AC-004**: The override exists exactly while at least one sheet view is mounted: installed for the first view, kept while another opens and closes in any order, removed after the last one, and the page's own clipboard property is restored even if it was an own property rather than a prototype one.
- **AC-005**: The fallback decision logic is covered by unit tests, and the typecheck passes.
- **AC-006**: In the DeepSeek Harness desktop app on macOS (release 0.2.2-rc.5), the same cell copied with Cmd+C shows the engine's clipboard warning and runs no old command without this change, and with it runs the old command, shows no warning and leaves the copied cell on the system clipboard.

## Architecture and contracts

The web app only: the new [clipboard fallback](../../apps/web/src/features/documents/sheet-clipboard-write-fallback.ts), three lines in the [spreadsheet page](../../apps/web/src/features/documents/spreadsheet-editor.tsx) to keep it mounted with the view, and its tests. The engine is used through its public behaviour only — the page wraps the browser standard `navigator.clipboard.write`/`writeText` while its view exists; no SDK, HTTP, database, credential or deployment interface changes, and `@smartdoca/sheet` stays at 0.2.21 untouched. The [editor integration contract](../../docs/editor-integration.md) is unchanged: the page keeps owning permission, and the fallback only repeats the page's own write through the browser's older standard command.

## Compatibility decision

None. The wrapper lives in the page's memory while its view is mounted: nothing is written to storage, read back, converted or migrated, and no earlier build carried a fallback. In a browser that grants the write the code path is the same as before.

## Design

The engine's own clipboard service already carries the older copy path, but reaches it only when `navigator.clipboard` is missing entirely, so a denial never gets there. The page closes that gap: while a sheet view is mounted, its `write` and `writeText` are wrapped. The wrapper calls the original first; on a rejection it retries only when the error is named `NotAllowedError` — the name Chromium reports for a denied permission and for an unfocused document — and `navigator.userActivation` still counts the user's action, since the old command runs only inside one. The retry reads the text and HTML formats out of the given `ClipboardItem`s, installs a temporary `copy` listener that answers the browser with exactly those formats, and runs the browser's copy command once — directly, and against a focused off-screen field when the browser skips the event for lack of a selection, as the engine's own legacy path and the host's share-link copy both do. What counts is the event carrying the data, not the command's answer: browsers differ on that once a listener has taken the event over. Any other error, an empty format set, or an old path that did not run is handed back to the page as before, so the engine still reports a failure the page cannot cure.

## Tasks

- [x] T001 The fallback wrapper for `write` and `writeText`, with the guard, the old-way retry and the restore (AC-001, AC-002, AC-003, AC-004, AC-005).
- [x] T002 Wiring it into the spreadsheet view's lifetime (AC-004).
- [x] T003 Verification in the real DeepSeek Harness desktop app on macOS, against the control (AC-006).

## Validation

**Result**: partial

Unit tests: `tests/sheet-clipboard-write-fallback.test.ts` — 15 tests: allowed writes untouched (AC-002), denied copy and cut written the old way as text and HTML inside the user's action (AC-001), non-text denials not retried, non-`NotAllowedError` failures of `write` and `writeText` handed back (AC-003), a denial outside the user's action not retried (AC-003), the copy counted as written when the event carried the data whatever the command answers, the off-screen field retry with focus and selection restored (AC-001), the property restored after the last view closes in any order and an own property of another tool kept (AC-004), the React lifetime (AC-004), and no-op without a Clipboard API. Together with the existing sheet suites: 75 tests in 8 files pass, and `pnpm typecheck` exits 0 (AC-005).

Real environment (AC-006), on 2026-12-01 with the release app `DeepSeek Harness.app` 0.2.2-rc.5 (Electron 44.7.0) on macOS, the Doca tab's embedded page of a real document, the fallback module compiled and installed into that page as shipped, the copy driven with a real Cmd+C key event, and the system pasteboard compared in-process: without the fallback the engine's warning appeared (both text leaves) and no old command ran; with it the warning did not appear, `copy` ran and returned, and the system clipboard afterwards held exactly the copied cell's text. Screens and traces under `artifacts/verification/clipboard-dblclick/`; the earlier browser run against an isolated instance covered the compact layout, cut and the cell-editor copy with the same result.

Not verified: Windows or Linux desktop hosts (the same host ships them with the same policy; a community reporter verified the old copy path inside a guest on Windows in discussion 10603), other denying hosts, browsers without `document.execCommand`, deny styles that reject with a different error name, a denial whose user activation has already expired, and clipboard reads. The injected module, not a shipped build, ran in the real app; the shipped path is the same source compiled the same way, and the isolated-instance run exercised the shipped dev build end to end. Nothing here is a statement about the live site.
