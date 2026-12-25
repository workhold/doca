# Paste Office cells into Sheet

**Level**: standard
**Status**: verified
**Created**: 2026-12-25
**Decision**: User requested [#304](https://github.com/workhold/doca/issues/304). Clipboard routing affects observable input only.

## Scope

Doca 0.3.37 with local Sheet 0.2.25. Excel and other Office tables can include an image preview alongside editable cells. Cover grid paste, including basic formatting supported by the native importer. Exclude Office file import, arbitrary document layouts and extracting cells from a screenshot.

## Acceptance

- **AC-001**: Pasting HTML cells with a PNG preview inserts editable rows and columns with supported formatting. Tab-separated cells with a preview work without HTML.
- **AC-002**: Image-only paste still uploads an image. Leave attachments and internal rich fragments on their own paths.
- **AC-003**: A table paste uses the existing native undo, redo and save flow without a duplicate image or peer write.

## Architecture and contracts

The host passes onPasteContent to SpreadsheetEditor for document links. It declines files. In exlsx, InlineClipboardUploads intercepts all other files before nativeClipboard reaches the grid. The pinned engine also favors files for HTML without an Excel signature. Sheet owns input selection and parsing. Doca runs the integrated test using the public model projection. No public API, layout or [integration contract](../../docs/editor-integration.md) changes.

## Compatibility decision

None. Input representations coexist on a single clipboard. No version checks, stored format changes, migration, permission changes or transport changes.

## Design

Identify structured cells accompanied by image previews. Pass the original table HTML or tabular text to the native grid importer. Avoid independent cell writes and preserve the existing upload path for files.

## Tasks

- [x] T001 Reproduce the mixed payload and add integrated coverage in scripts/qa-office-table-paste.mts (AC-001, AC-002, AC-003).
- [x] T002 Adjust Sheet upload capture and native clipboard routing, exercise text and file boundaries (AC-001, AC-002).
- [x] T003 Build Sheet and verify the production host against isolated documents (AC-003).

## Validation

**Result**: passed

Local Doca 0.3.37 with the Sheet 0.2.25 development build a9c02989ff921977. No publication or deployment.

- AC-001. The pre-fix build with Sheet 303a247e307be343 saved a PNG and never populated the first cell for the same synthetic Excel input. With the fix, Chrome and the server projection agreed on the 2×2 range, numeric value, bold, text and fill colors, center alignment and italic Word cell. A single cell, TSV with literal markup and a merged header also passed.
- AC-002. Sheet source tests passed (190 with one opt-in benchmark, also run separately). A mixed payload did not create a file. An image-only HTML wrapper uploaded the PNG, which was committed as inline media. Internal grid copy/paste passed.
- AC-003. After pnpm build, pnpm exec tsx scripts/qa-office-table-paste.mts passed nine checks in Chrome with an in-memory host and two tabs. The first paste emitted one update. Undo and redo restored the range, style survived reload and the peer emitted no write. Both the keyboard and context menu were exercised.
- Test inputs used constructed clipboard events and browser ClipboardItems. Desktop Office applications, every number format, embedded charts and full Office file fidelity were not tested. The original report concerned 0.3.36. The local reproduction compared the two 0.3.37 development builds.
- Local evidence is in artifacts/verification/editor-boundaries/collab-review/ under baseline304 and final304.
