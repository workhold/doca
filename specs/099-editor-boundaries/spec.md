# Editor responsibilities in Doca

**Level**: full
**Status**: draft
**Created**: 2026-12-25
**Decision**: The user requested the audited editor changes and local validation. Public APIs and collaboration positioning are affected.

## Scope

Doca 0.3.37 at 8ec81630, Slate 0.4.43, Sheet 0.2.24, Canvas 0.5.25, Markdown 0.4.9 and Slides 0.3.0-alpha.8. Move format-specific implementation to the independent packages. Keep permission, identity, transport, retention, notifications, product UI and file authorization in Doca. Local integration only.

## Acceptance

- **AC-001**: Slate resolves atomic inline offsets consistently for comments and presence. Slate owns selection, formatting, inline transactions, paste, model search and headless title, history and AI model operations.
- **AC-002**: Sheet resolves inserted and moved records using stable anchors. It controls image measurement, gestures, native actions, focus, scrolling, clipboard, paste and cell edits.
- **AC-003**: Canvas exposes headless scene commands and resource enumeration and handles native keyboard history. AI retains its permission checks.
- **AC-004**: Slides owns native shortcuts, layout, raw structure checks and text. Markdown owns document primitives and view coordinates.
- **AC-005**: Conversion, rendering, narrow layouts, media and stable model comparison projections are separated from host policy.
- **AC-006**: Build real local packages, check isolated model and Web behavior, preserve strict validation and record contract changes and limits.

## Compatibility decision

The current v4 Sheet label uses the SDK resolver. Earlier anchor versions, the global clipboard rejection handler and historical Canvas gallery fields remain in their previous host paths pending separate agreement. No conversion, migration, data deletion, version fallback or new persistence is in scope. See [plan](plan.md).

## References

[Integration](../../docs/editor-integration.md) · [Collaboration](../../docs/collaboration-sdk-contract.md) · [Exchange](../../docs/editor-file-exchange-contract.md)

## Paired acceptance

- **AC-007**: Compare the prior host at 8ec81630 with its registry packages against the locally packed host using identical synthetic content, layout sizes and interactions. Check each editor, distinguish intended corrections from regressions, record any untested scenarios and rerun failed cases after repairs. This comparison adds no adapter or data conversion.

- **AC-008**: Compare the geometry and computed layout for editor surfaces, controls, icons, text, tables and popovers in desktop light, dark, tablet and phone layouts. Check individual margins, padding, actual sibling spacing, text positioning, alignment, line height and overflow. Verify screenshots independently from the DOM checks.

- **AC-009**: Require an ownership decision before future editor changes in Doca or a package. Cover functional and visual work, mixed changes, missing SDK capabilities and verification evidence.
