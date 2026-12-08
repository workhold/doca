# Dark mode implementation plan

**Spec**: [Account and editor dark mode](spec.md)
**Date**: 2026-12-08

## Implementation

1. Extend the existing versioned preference write and publish an account-scoped invalidation after the transaction commits. Web, native mobile and hosted document views refresh their preference through the authenticated account API. The native desktop shell receives the authorized Web appearance for the active tab.
2. Add semantic theme colors to the existing Web CSS and mobile palette. Use the existing personal settings controls and translation catalog. Resolve the host's soft appearance to the light editor mode.
3. Add a controlled `colorMode` prop in the five editor source packages. Scope editor chrome by instance. Map document colors at the rendering boundary through each editor's native renderer. Keep document, Yjs, editing and export operations on the original data.
4. Build and validate the updated packages and install reproducible candidate artifacts in Doca. Check the account API and two sessions with isolated data. Inspect editor display and document preservation. Record deployment and native device coverage separately.

## Acceptance mapping

| Acceptance | Change | Verification |
| --- | --- | --- |
| AC-001 | Personal settings, Web palette, Tauri chrome and native theme | UI and build checks |
| AC-002 | Preference validation, commit and account-scoped refresh | Isolated multi-session API and client checks |
| AC-003 | Five public packages and Doca mount sites | Package type/build checks and embedded mounts |
| AC-004 | Format-specific rendering | Color fixtures, mode toggling, model and export equality |
| AC-005 | Local page and interaction matrix, release candidates and registry artifacts | UI audit, light comparison, source and image digest verification |

## Recovery

The [approved decision](spec.md#compatibility-decision) governs application rollback. Verification uses isolated accounts and documents. Generated evidence lives under `artifacts/verification/dark-mode/`.
