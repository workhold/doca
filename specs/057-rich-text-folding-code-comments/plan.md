# Implementation plan

**Spec**: [Rich-text heading sections and code comments](spec.md)

**Date**: 2026-12-15

Slate implements heading controls on the live document surface using stable top-level block IDs, document outline and find. The host opts in on the live page. Fold visibility is derived from current heading levels and local toggle state. Navigation expands enclosing sections before the normal target reveal.

Slate exposes the native code input selection in UTF-16 offsets and captures relative positions against the displayed source and its existing Y.Text. Server resolution checks that both endpoints belong to one text target in the indicated block before deriving the quote. Use the rendered syntax layer to place code range marks and scroll targets. Route submission, permissions and thread control through the existing Doca composer and server workflow.

Validate against isolated browser sessions and synthetic SQLite documents. Verify heading hierarchy, navigation, page-local state, code selection and stored quotes, peer edits, deletion and ordinary comments. Use the existing collaboration and comment tests and keep generated logs and screenshots under `artifacts/`.

| Acceptance | Implementation | Verification |
| --- | --- | --- |
| AC-001, AC-002 | Web rich-text section controls and existing navigation hooks | Section hierarchy and browser interactions; peer page and document sequence checks |
| AC-003, AC-004 | Native code selection, rich anchor and comment visuals | Code range round trip, authorizations, canonical quote, peer edit and deletion |
| AC-005 | Existing composer, thread lifecycle and collaboration transport | Existing rich-anchor, comments and collaboration tests |
| AC-006 | Versioned Slate release and exact Doca dependency pin | Registry metadata and archive integrity, frozen installation, production Web browser QA |
