# Mermaid comments and layout validation

**Spec** [Mermaid comments and rich-text layout](spec.md)

**Result**: passed

## Scope

Doca 0.3.25 at `a7816449` and the Slate candidate built from 0.4.38 at `9335860` with the local source changes. The packed candidate archive uses SHA-256 `12cc16a8f9e0faf916735379f8f213a8fea7dc96104520c6037cf605eb1d29bd`. Chrome 159 exercised the compiled Web build with a loopback server, a new in-memory SQLite database, and synthetic accounts and documents.

## Executed checks

- Slate type checking, 275 source tests, library build, and Node ESM import checks passed.
- Doca type checking, the application build, and 72 targeted tests passed. The five suites cover rich-text anchors, collaborative selection, document integration, editor packages, and PDF rendering.
- PDF browser QA passed with WeasyPrint 70.0. The rich-text export included the Mermaid images, fitted a wide chart to the page, and excluded preview controls. Markdown PDF export passed in the same run.
- A checkpoint created by the official Slate 0.4.38 artifact restored the same Mermaid source. Capturing and resolving a source comment in the candidate left the checkpoint byte-identical.
- `pnpm sdd:check`, `pnpm docs:check`, and the registry package check passed with the release manifest and lockfile restored.

## Browser acceptance

`scripts/qa-mermaid-chart.cjs` passed 13 scenarios on the compiled Web build, with zero uncaught page errors.

| ID | Observed result |
| --- | --- |
| AC-001 | An editor created a source thread from split view. A commenter used the shortcut in code view. After reloading in diagram view, clicking the quote opened the source and scrolled to the quoted line. The source mark opened its own thread when it overlapped the whole-block mark. A peer insertion moved the range and deleting the selected source removed its card. |
| AC-002 | A commenter selected and commented on the whole chart. A reader saw a disabled action and received HTTP 403 when submitting. The whole-chart thread located the same chart after reload, survived a source edit, and disappeared after block deletion. |
| AC-003 | Short, wide LR, and tall charts fitted without preview scrolling in diagram view. Wide and tall charts could still scroll in split view on desktop, and the tall chart fitted at 390 px. The shared frame and image actions passed. |
| AC-004 | The ordered marker and heading had identical computed font sizes and baseline alignment for an editor and a commenter. Slate list renumbering tests passed. |
| AC-005 | The browser observed zero content writes during 60 seconds of view changes, selection, navigation, and comment activity. Edits from the peer produced zero writes from the receiving pages. |

## Release scope

The package and compiled Web build were verified locally. The npm release and production integration follow the [registry package check](../../scripts/verify-editor-package-sources.mjs). The archive, candidate lockfile, browser screenshots, and execution logs are under `artifacts/verification/mermaid-comments/`.
