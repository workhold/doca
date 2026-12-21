# Comment reactions and inline document links

**Level**: standard
**Status**: verified
**Created**: 2026-12-22
**Decision**: Visible Web behavior in the existing comment renderer. The user requested compact grouped reactions and the rich-text document link treatment in comments.

## Scope

Apply the same presentation to whole-document and anchored comments and replies. Keep normal text, user mentions and images intact. Update the [comment guide](../../docs/comments-and-community.md).

## Acceptance

- **AC-001**: Show one compact control per emoji per message, including one icon, grouped names and the remaining count for larger groups. Joining and withdrawing leave other participants in place. Show the viewer's choice, keep the total accessible, and fit narrow threads.
- **AC-002**: Render workspace document addresses within text using the rich-text reference icon, style and navigation. Preserve adjacent text, punctuation, mentions, newlines, link parameters and repeated links. Leave foreign addresses as text. Long titles fit the drawer.
- **AC-003**: Resolve visible titles with current viewer access. A denied or unavailable title shows a generic document link. Editing and reloading preserve the original URL. Rendering neither writes to the document nor adds a visit.

## Design

Use the existing per-emoji summary. Share the host reference element with rich text. Recognize workspace links in text children at display time. Resolve visible titles via the existing authorized resource read and coalesce concurrent lookups for one viewer. Keep the original comment as the editing source.

## Compatibility decision

No change to stored comments, schemas, editor models, API contracts, permissions or compatibility behavior. No migrations or new formats.

## Tasks

- [x] T001 Refine the reaction summary and verify joining and withdrawal (AC-001).
- [x] T002 Share reference rendering, recognize addresses and resolve visible titles (AC-002, AC-003).
- [x] T003 Verify with isolated browser and unit fixtures and document the behavior (AC-001, AC-002, AC-003).

## Validation

**Result**: passed

On 2026-12-22 the [browser fixture](../../scripts/qa-comment-reactions.mts) used Chrome, an isolated in-memory SQLite database, two browser sessions and four synthetic users.

- **AC-001** passed. Two people shared a single thumbs-up control. Withdrawal preserved the other reaction. Four people on the same message produced one icon, three names and +1. A reply had its own group.
- **AC-002** passed. An anchored reply retained its mention and line break, opened the target tab with its query intact and showed the title. A whole-document reply rendered two long references without horizontal overflow at a 390 px viewport. [Parser tests](../../tests/comment-links.test.ts) covered desktop origins, punctuation, repetition and foreign URLs.
- **AC-003** passed. The second session received HTTP 404 for the private target and saw a generic label. Edit and reload preserved the original address. Comment rendering produced no target visit requests, document update frames or checkpoint changes.

TypeScript and the production Web build passed. Nine targeted Vitest files passed 49 tests. Browser coverage used the shared Web renderer in rich text. Native clients and other editor surfaces were outside this run. Local screenshots are under `artifacts/verification/comment-presentation/`.
