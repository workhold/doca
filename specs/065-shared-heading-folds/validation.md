# Validation

**Spec**: [Shared rich-text heading folds](spec.md)

**Result**: passed

## Scope

On 2026-12-16, Doca 0.3.23 at `dfcaa1e8` was built with the official Slate 0.4.37 and again with the packed local Slate 0.4.38 candidate based on `de330ab`. The browser run used Chrome 159, Node 26, WeasyPrint 70.0 and an in-memory SQLite database with synthetic data. It switched between Web builds by restarting the test server against the same database. The mobile shell ran at 390 pixels in an emulated touch context.

## Acceptance results

| Acceptance ID | Check | Result |
| --- | --- | --- |
| AC-001 | [Compiled Web QA](../../scripts/qa-rich-text-shared-heading-folds.mts) | Passed. Pointer travel reaches the grip through the gutter, and the heading text starts at the same x-coordinate as the body. Enter toggles the focused button. The mobile toggle fits inside the native shell viewport and responds to taps. The document title and the empty section have no chevron. |
| AC-002 | Compiled Web QA | Passed. Two independent editor contexts sent five explicit updates and produced five commits. The same actions appeared in both replicas without echoes. Reload restored both states and reopening a parent preserved the child's state. An incoming fold left the code input visible while a peer was working in it. |
| AC-003 | Compiled Web QA | Passed. Readonly toggles, outline, find, comment navigation, resize and Markdown/PDF exports produced zero updates during the 60-second observation. Both exports contained the folded prose and code. |
| AC-004 | Official Slate 0.4.37 runtime and Web build | Passed. Opening its checkpoint left the document state byte-identical. After switching back to the old Web build, local folding worked and one edit to the heading text was saved. Reopening in the candidate and replaying the persisted updates through the old runtime preserved the heading ID, text, both field values and all nine blocks. |
| AC-005 | Package build, type checks, browser QA and Doca checks | Passed. The local archive was loaded into an isolated Doca dependency installation. The official registry source check passed against the pinned Doca dependencies. The maintainer deferred npm publication. |

## Commands and evidence

Slate passed `yarn test --maxWorkers 3` with 269 tests, `yarn typecheck`, `yarn build:lib` and `yarn test:node-esm`. Doca passed `pnpm typecheck`, `pnpm build`, `pnpm sdd:check` and `pnpm docs:check`. Its collaboration, Redis fan-out, editor session, rich selection and integration checks passed 87 tests against isolated SQLite and Redis 7.4. The outbox and PDF checks passed 16 tests with WeasyPrint and Pango configured.

The first full-concurrency Slate run hit the image-caption focus assertion. The isolated case and the final bounded-concurrency suite passed. The first touch run exposed a clipped chevron. The passing browser run used the corrected mobile gutter.

The candidate archive's SHA-256 is `6b18a53a001819a307c5589452d1d7b4ac9b295f99cf928bbe30924e6223404a`. Browser logs, the gutter screenshot, the exported PDF and packaging records are under `artifacts/verification/shared-heading-folds/`. The host verifies the installed archive locally. Physical devices and a production deployment lie outside this run.

To reproduce the browser run, keep the Web build from the registry install in `artifacts/verification/shared-heading-folds/baseline-web/`. Record the absolute path to its preserved Slate 0.4.37 `dist/yjs.js` in `baseline-yjs-path.txt` beside it, keeping its dependencies resolvable. Build Doca with the candidate archive in the test checkout. With the [local PDF renderer](../../docs/development.md#pdf-rendering-for-source-development) configured, run `node --import tsx scripts/qa-rich-text-shared-heading-folds.mts`.
