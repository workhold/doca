# Hide deleted Web comments

**Level**: standard
**Status**: verified
**Created**: 2026-12-24
**Decision**: The reported deleted reply should disappear entirely. This changes visible Web behavior within the existing comment API.

## Scope

Doca 0.3.36 Web comment rows in open and resolved threads and whole-document discussions. See [comments](../../docs/comments-and-community.md). No change to collaboration, anchors, permissions, deletion requests, stored data or compatibility behavior.

## Acceptance

- **AC-001**: After a successful deletion, remove the reply, author, timestamp and placeholder while keeping the root and other replies. Deleted replies stay absent in resolved threads and after refresh. Cancelling preserves the row.
- **AC-002**: Whole-document discussions omit deleted rows and threads under deleted roots. The count matches the visible rows. A delete during editing must not render an editor for the deleted message or parse its cleared body.

## Design

Use the current deleted_at field when rendering. Keep the full server response available for pagination and publication feedback. Limit whole-document discussions to visible unanchored threads.

## Tasks

- [x] T001 Update message rendering, discussion counts and edit targets (AC-001, AC-002).
- [x] T002 Update the comments guide and exercise deletion with isolated data (AC-001, AC-002).

## Validation

**Result**: passed

On 2026-12-24, focused Chrome runs used Vite, in-memory SQLite, a synthetic account and disposable documents. The runs used the thread controls from [comment QA](../../scripts/qa-comments-v2-2026-10-22.mts) with additional reload and discussion checks.

- AC-001 and AC-002. In rich text, Markdown, Canvas, Sheet and Slides, cancel and Escape preserved the reply. Confirming deletion during editing removed its entire row and editor. The root and 21 other replies remained. The reply stayed absent through resolution, reopening and reload. The document checkpoint and sequence stayed unchanged and no document update frames were sent. The Canvas case waited for a sibling on the second page before checking the count to avoid measuring during pagination.
- AC-002. In rich text and Markdown, removing one whole-document reply left two visible rows and a count of two after deletion. Reload preserved the two rows. Removing their root left zero rows and a count of zero.

Passed pnpm typecheck, pnpm sdd:check, pnpm docs:check and 56 Vitest cases in the comment, region interaction, community and i18n suites. Run files are under `artifacts/verification/deleted-comments/`. Verification covered the local Web UI only. No production deployment or user documents were involved.
