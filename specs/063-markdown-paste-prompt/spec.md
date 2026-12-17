# Convert pasted Markdown in rich-text documents

**Level**: standard

**Status**: verified

**Created**: 2026-12-16

**Decision**: Implement the paste-then-confirm flow requested in [Discussion #248](https://github.com/workhold/doca/discussions/248) and approved for an initial implementation. The rich-text editor gains an input action using existing native nodes and local editing operations.

## Scope

In an editable rich-text body, the user pastes text and sees the original characters immediately. A temporary action offers to convert recognizable Markdown into editable headings, pipe tables and fenced code blocks. The action applies to that paste. The online rich-text editor covers text copied from both plain-text sources and web pages when the editor inserts the literal Markdown source.

## Acceptance

- **AC-001**: Pasting into a regular body paragraph shows the original text first. A level-two through level-five Markdown heading, a complete pipe table, a closed backtick fence, or a recognizable combination of structural Markdown markers offers **Convert Markdown** when pasted as text. A single heading such as `## 是事实` is enough when the editor inserts the plain text. Additional clipboard representations, including HTML and RTF, do not prevent the offer. An isolated `# comment`, native rich-text fragments, files, the title, code inputs, table cells and read-only views follow their usual paste behavior.
- **AC-002**: The notice appears centered below the toolbar in the visible editor area at any scroll position and leaves editor focus in place. A primary button confirms the conversion with one action, alongside a separate dismiss control. It closes after eight active seconds and pauses while hovered, keyboard-focused or converting. Escape dismisses it.
- **AC-003**: Confirmation replaces the actual pasted range with native blocks, including one- and multi-column pipe tables, heading levels supported by Slate and fenced code with its language and whitespace. Characters before and after the paste are preserved. One undo restores the original paste. Unclosed fences and conversion failures leave the original text available.
- **AC-004**: The target follows edits outside the pasted range. A changed or deleted target, another paste, loss of edit access or leaving the document invalidates the offer, including while conversion is loading. In a shared document, both paste and confirmation appear through the current edit and save flow. A peer receives each edit without sending it back.

## Design

Observe the plain-text representation from both paste and paste-related beforeinput events, then capture the model range only when Slate inserts the Markdown as plain text. Use a Slate range reference and a snapshot of that fragment to verify it again before conversion. Render the local prompt in the document layout outside the scrolling region. Convert on demand with `@smartdoca/slate/conversion` and replace the captured content in one editor batch. Use the existing Yjs undo manager's capture boundary so a quick confirmation undoes separately from the preceding paste. The package owns the same Slate models and collaboration adapter described in [editor integration](../../docs/editor-integration.md). The current [clipboard contract](../../docs/editor-file-exchange-contract.md#acceptance-evidence) applies to this operation. Document the entry in [document experience](../../docs/document-experience.md).

## Compatibility decision

The action writes existing paragraphs, tables and code blocks through the current Slate codec and Yjs session. Stored formats, public interfaces and the interpretation of existing documents use the current contracts.

## Tasks

- [x] T001 Observe the native paste, track the target and convert the verified fragment as one undoable edit. (AC-001, AC-003, AC-004)
- [x] T002 Add the localized prompt, expiry, dismissal and editor focus behavior. (AC-001, AC-002)
- [x] T003 Verify model replacement, normal clipboard behavior, two-replica synchronization and the rendered prompt with isolated data. Update the document guide. (AC-001, AC-002, AC-003, AC-004)
- [x] T004 Recognize an isolated level-two through level-five heading and verify that clicking the offer creates a native heading. (AC-001, AC-003)
- [x] T005 Keep the offer visible in scrolled documents and verify Markdown copied with an HTML representation alongside native rich-text paste. (AC-001, AC-002, AC-003)
- [x] T006 Check Markdown copied with RTF or other clipboard representations in native Chrome paste events and center the offer below the toolbar. (AC-001, AC-002, AC-003)

## Validation

**Result**: passed

- **AC-001** passed in `tests/markdown-paste.test.ts` and isolated Chromium. The source appeared before confirmation. The checks covered an isolated comment, mixed clipboard types, an unclosed fence, and paste in the title, a table cell, a code textarea, and reading mode.
- **AC-002** passed in Chromium and WebKit. The notice left the editor focused. Escape dismissed it. Hover and keyboard focus each paused the timer, then expiry preserved the source on blur or pointer exit.
- The primary button styling for **AC-002** was verified in the rebuilt Web preview using Chromium and WebKit. Both engines rendered the solid fill and border in light and dark themes, changed the fill on hover and press, and converted the source on click. The crop and computed styles are in `artifacts/verification/markdown-paste-prompt/paste-prompt-button.png` and `artifacts/verification/markdown-paste-prompt/button-style-result.json`.
- **AC-003** passed in focused tests and Chromium. An expanded range and a paste in the middle of a paragraph both retained adjacent text. The live edit produced a heading, both table shapes and JavaScript source with its indentation. One undo restored the source, including after rapid confirmation within the Yjs undo capture window.
- **AC-004** passed with two Chromium tabs on an isolated SQLite host. The peer applied the source, confirmation and undo with zero echo writes. A peer's edit in the target range, switching to reading mode, and navigation each invalidated the offer.
- The run used Doca 0.3.23 source with this change, pinned Slate 0.4.37 and Playwright 1.62.1. TypeScript, the production Web build and 37 focused Vitest cases passed. `pnpm sdd:check`, `pnpm docs:check` and `git diff --check` passed. Browser scenarios used paste events carrying synthetic clipboard content and isolated documents. Screenshots and receipts are under `artifacts/verification/markdown-paste-prompt/`.
- On 2026-12-17, **AC-001** and **AC-003** were checked again in the compiled Web preview with isolated Chromium. The previous build pasted `## 是事实` as literal text without offering conversion. The updated build shows the source and the offer, then creates a native level-two heading on confirmation. A separate `# 配置注释` paste stays literal. The focused suite passed 38 cases, including the reported heading and the required space after the markers. Receipts are in `single-heading-baseline.json` and `single-heading-result.json` in the verification directory above.
- On 2026-12-17, the running Doca 0.3.23 preview on port 39130 exposed two further cases for **AC-001**, **AC-002** and **AC-003**. At the bottom of an isolated 35-paragraph fixture, the previous bundle placed the offer for plain text above the viewport and did not offer conversion for text with an HTML clipboard representation. The replacement bundle on the preview's Slate 0.4.38 build passed both cases in isolated Chromium at 1430 × 830 and 390 × 844. Both showed the original text and a visible button below the toolbar, then produced a native level-two heading on confirmation. Native fragments delivered by either the custom clipboard type or an HTML-embedded fragment preserved bold formatting. The root HTML, offline shell and editor bundle were verified over HTTP after local deployment. Reports are in `artifacts/verification/markdown-clipboard-39130/`. The main checkout passed TypeScript and 39 focused Vitest cases.
- On 2026-12-17, **AC-001**, **AC-002** and **AC-003** were checked with browser-generated copy and paste events in newly created library documents on an isolated Chrome session. The previous 39130 bundle showed the literal heading without an offer when the clipboard also contained RTF or code-editor metadata. With the replacement bundle, both pastes showed the centered prompt and converted to a level-two heading on confirmation. Indented code stayed literal, and a native Slate fragment kept its bold formatting. The independent long-document checks passed at 1430 × 830 and 390 × 844. The updated entry, editor chunk and offline shell were verified over HTTP on port 39130. The main checkout passed TypeScript and 39 focused Vitest cases. Reports and the RTF paste screenshot are in `artifacts/verification/markdown-native-paste-39130/`.
