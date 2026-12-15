# Validation

**Spec**: [Rich-text heading sections and code comments](spec.md)

**Result**: passed

The final run on 2026-12-16 used Doca 0.3.22 source based on `7ce40b79` with the registry version of Slate 0.4.37. Browser QA served the production Web build on localhost with Chrome 158, an in-memory SQLite database, synthetic documents and independent editor, commenter, and reader pages.

| Acceptance ID | Check | Result |
| --- | --- | --- |
| AC-001 | Slate component tests, built Slate Chrome smoke test and [Doca browser QA](../../scripts/qa-rich-text-folding-code-comments.mts) | Passed keyboard, nested and sibling boundaries, title exclusion and a 390 px touch toggle. |
| AC-002 | Doca browser QA | Passed per-page state, reopening, outline and find reveal, folded-comment navigation, and complete Markdown export while folded. |
| AC-003 | Doca browser QA | Passed editor and readonly commenter selection affordances, the comment shortcut, and reader access checks. |
| AC-004 | Doca browser QA and [rich anchor tests](../../tests/rich-selection-anchor.test.ts) | Passed persisted server-derived quotes and marks, reload, endpoint binding, CRLF and Unicode offsets, relative movement after a peer edit, and deletion. |
| AC-005 | Doca browser QA and existing collaboration and comment tests | The document sequence and checkpoint stayed equal to the baseline over 60 seconds of folding, selection, resize, navigation, and comment actions. No client sent a content update during that interval, and remote code changes caused no echo. Existing prose and media anchor tests passed. |
| AC-006 | Slate source verification, public npm archive and Doca frozen install | Slate passed 269 tests, type checking, library build and Node ESM imports. The public archive matched the tested archive by SHA-512. `pnpm install --frozen-lockfile` passed with the exact registry pin and the production Web QA used that package. |

Slate source: [f840ba0](https://github.com/smartdoca/slate/commit/f840ba042d40274776626220b5755f9b9f9947ca). Registry release: [@smartdoca/slate 0.4.37](https://www.npmjs.com/package/@smartdoca/slate/v/0.4.37).

```text
sha512-yrDrAg820SGvA+sYlnc4eOpMAfeKSgLxcwROlD2I9iiOtE34Cv76rVVzEIPas9Lbp6pt+JkG2p8OWmSHJn4AzA==
```

Doca passed `pnpm typecheck`, `pnpm build`, `pnpm sdd:check`, `pnpm docs:check`, the editor registry-source check and 146 tests in 12 selected files. The Redis-dependent collaboration case was skipped because a Redis test URL was unavailable. The PDF checks used WeasyPrint 70 and its local runtime dependencies.

A preliminary full Doca run on the host prototype had AI and knowledge-book timing failures and PDF renderer setup failures. The six AI and knowledge-book cases passed on a bounded-concurrency rerun and the configured PDF suite passed all ten tests. The final registry-integrated run covered the targeted files above. Browser QA used desktop and emulated touch viewports. Raw execution output is under `artifacts/verification/rich-text-folding-code-comments/`.
