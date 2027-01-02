**Spec**: [spec.md](spec.md)

# Tasks: Doca AI Assistant V2

- [x] T001 [AC-001, AC-002] Reproduce and fix #345 approval actions and #284 provider context limits.
- [x] T002 [AC-001] Add approval submission guards, stable inline preview and recovery-state regression tests.
- [x] T003 [AC-003] Add recent-session popover, details drawer, Escape dismissal and existing deletion confirmation wiring.
- [x] T004 [AC-004] Add removable enabled-skill tags and preserve the existing `skillIds` message contract.
- [x] T005 [AC-005] Add protocol metadata, validate reasoning levels and translate them to provider SDK options.
- [x] T006 [AC-006] Add assistant-message quote/copy selection actions without reading editor-private state.
- [x] T007 [AC-007] Enforce side-panel bounds and container-safe narrow styling.
- [x] T008 [AC-008] Run focused regression tests, typecheck, build and SDD checks. Record browser and provider limitations.
- [x] T009 [AC-005, AC-009] Replace the legacy reasoning control with the compact model and effort picker, including protocol-aware automatic/low/medium/high options, and remove the Canvas energy-bar implementation.
- [x] T010 [AC-003, AC-009] Align the composer footer, three-tab session drawer and three-toggle preference dialog with the V2 interaction baseline. Preferences are intentionally stored in browser local storage until a server preference contract is approved.
- [x] T011 [AC-009] Verify the model picker, reasoning flyout, approval policy menu, session drawer and preference dialog in isolated Chrome screenshots.
- [x] T012 [AC-009] Replace the preference checkboxes with Ant Design switches and make the preference dialog content-height, without changing its local-storage contract.
- [x] T013 [AC-009] Add the model popover card border/shadow and keep the overflow tools trigger visible only in the narrow container layout.
- [x] T014 [AC-010] Verify actual Web message payloads and provider calls in isolation. Stop client-error retries without dropping unsent text or disabling manual resend.
- [x] T015 [AC-011] Verify keyboard focus restoration and the mutually exclusive tool layouts in Chromium against the production bundle.
- [x] T016 [AC-012] Reproduce overlapping reference searches, isolate the active trigger and verify one panel and one insertion per selection.
- [x] T017 [AC-013] Reproduce clipped execution details and the detached copy action. Test wheel, touch, answer reachability and clipboard contents.
- [x] T018 [AC-014] Isolate expired approvals from retry prompts and verify that only live tool requests can restore a waiting state.
- [x] T019 [AC-015] Connect administrator controls, validated model options and effort transmission. Check eight locales and the open menu in Chromium.
- [x] T020 [AC-016] Verify the opt-in column, preservation, restart and rollback boundaries on SQLite and PostgreSQL 17/18.
- [x] T021 [AC-012, AC-017, AC-018] Consolidate uploads and references under Add, and search and skill selection under More. Verify keyboard dismissal, shared selection, requests, limits and responsive layout in Chromium.
- [x] T022 [AC-019, AC-020] Bound the find panel, simplify history chrome and welcome spacing, and expose removable, translated search and skill state.
- [x] T023 [AC-021, AC-022] Share a document-only picker, support multi-reference confirmation and add IME-safe keyboard shortcuts.
- [x] T024 [AC-023] Declare effort options per model on the host and check automatic and explicit requests.
- [x] T025 [AC-019, AC-020, AC-021, AC-022, AC-023] Exercise the isolated browser matrix and record checks and evidence.
