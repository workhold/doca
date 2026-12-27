# Tasks: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md) · [Plan](plan.md) · [Validation](validation.md)

The owner authorized T001–T011 for PR A. The remaining tasks require later authorization. The added T025–T031 retain the original task numbers and appear in dependency order. All checkboxes below are implementation or release-readiness tasks. Paths for new tests and helpers are proposed. Server paths starting with `routes/`, `plugins/` or `services/` are relative to `apps/server/src/`.

## Preparation

- [x] T001 Recheck the target revision, runtime versions, [source findings](research.md), `docs/ai-runtime-contract.md` and `docs/plugin-sdk-contract.md`. Record the authorized slice, any changed ownership and any required prior compatibility agreement in [validation.md](validation.md). AC-001, AC-004, AC-011, AC-012, AC-014.
- [x] T002 Reproduce the default baseline from [validation.md](validation.md) with isolated fixtures. Capture the ordinary and browser send, replay, approval, refusal, wake, delivery and metering invariants before moving code. AC-002, AC-003, AC-004, AC-007.

## PR A · US1 · Default assistant

Exit when the default path passes parity and fault tests with the host in control. No routing fields or site selector ship.

- [x] T003 [P] [US1] Add descriptor, duplicate registration, invalid capability, disposal and two-instance tests in `tests/ai-runtime-contract.test.ts` and `tests/ai-runtime-facade.test.ts`. AC-001.
- [x] T004 [P] [US1] Add claim, drain, revocation, memory/commit failure and usage replay tests in `tests/ai-runtime-lifecycle.test.ts`, `tests/ai-runtime-scheduler.test.ts` and `tests/ai-runtime-memory.test.ts` using the real job and memory stores. AC-002, AC-003, AC-007.
- [x] T005 [P] [US1] Pair chat and MCP operations in `tests/mcp.test.ts`, exercise plugin approval wiring in `tests/ai-host-tools.test.ts` and cover browser target limits in `tests/browser-assistant.test.ts`. AC-004.
- [x] T006 [US1] Revise the private single-job contract in `packages/ai-runtime/src/index.ts`, including model source, typed outcomes and host capabilities. Register the default factory through `packages/ai-host/src/registry.ts` at `plugins/composition.ts`. AC-001, AC-007.
- [x] T007 [US1] Move scheduler, active work, heartbeats, stop/drain and host pause operations out of `services/ai/runner.ts`. Wire `routes/ai.ts` and `services/ai/continuations.ts` to the host. Preserve attempt accounting. AC-002, AC-003.
- [x] T008 [US1] Adapt `services/ai/runtime/facade.ts` and `services/ai/runtime/mastra-adapter.ts`. Return single-turn outcomes while retaining Mastra review, image and delivery orchestration. Exercise `tests/ai-delivery.test.ts` and `tests/ai-continuation-runner.test.ts`. AC-003.
- [x] T009 [US1] Centralize host delivery and event handling around `services/ai/memory.ts`, `history.ts`, `conversation.ts` and `runner.ts`. Prove idempotence and verify `services/ai/model.ts` against `packages/core/src/modules/ai/usage.ts`. AC-002, AC-003, AC-007.
- [x] T010 [US1] Separate chat and MCP policy in `services/ai/runner.ts` and `external-tools.ts`. Keep `mcp-runtime.ts` independent of assistant registration and preserve `packages/ai-host/src/tools.ts` guard, audit and receipt behavior. AC-004.
- [x] T011 [US1] Run the A matrix and current regression suites. Update ownership and exports in `docs/ai-runtime-contract.md` and record actual results in [validation.md](validation.md). AC-001, AC-002, AC-003, AC-004, AC-007.

## PR B · US2 · Real Codex for selected documents

Exit when an isolated Doca conversation uses a real Codex process for planning, reading and answering, with both Mastra planning factories trapped. Keep team activation off.

- [ ] T025 [US2] Compare App Server and non-interactive execution as described in [research.md](research.md). Record pinned versions, tool callbacks, cancellation, isolation and admission feasibility in [validation.md](validation.md). Trace a successful real upstream request and a controlled transport retry to their individual host call records before T026. Select one working transport or document the blocker. AC-005, AC-007, AC-015.
- [ ] T012 [P] [US2] Test scoped search, paged reads, references, empty lists, guessed tools, revocation, first reads, excluded contributions and file preservation in `tests/ai-assistant-read-scope.test.ts`. AC-006.
- [ ] T013 [P] [US2] Add queued integration and deterministic transport tests in `tests/ai-codex-runtime.test.ts` covering factory traps, evidence, cancellation, child exit, concurrent users, response readback and real host usage assertions. AC-005, AC-007, AC-015.
- [ ] T014 [US2] Extract the two authorized handlers in `services/ai/runner.ts` using `knowledge-search.ts` and `packages/core/src/workflows/ai-documents.ts`. Check retrieval permission for both tools. Revalidate each returned resource and constrain listing and direct calls. AC-004, AC-006.
- [ ] T026 [US2] Integrate the restricted provider path with `services/ai/model.ts` and `packages/core/src/modules/ai/usage.ts`. Prove per-attempt admission, lease checks, model and destination enforcement, settlement and unknown usage. AC-007, AC-015.
- [ ] T015 [US2] Implement `services/ai/runtime/codex-adapter.ts` behind the private contract. Enforce process isolation, job-bound tool scope, revocation and cleanup. Enable only in an isolated application in B. AC-005, AC-006, AC-007, AC-015.
- [ ] T016 [US2] Run the B matrix and A regressions. Record a real Codex search, read and answer separately from transport doubles in [validation.md](validation.md). Document actual availability and setup in `docs/ai-runtime-contract.md`. AC-005, AC-006, AC-007, AC-015.

## PR C · US3 · Live team default and durable recovery

Exit when an administrator switches and restores the default on two running instances, and the restart and upgrade cases pass on retained data. Do not begin compatibility work until T017 is satisfied.

- [ ] T017 [US3] Obtain separate explicit owner agreement in [data-model.md](data-model.md) for site settings, the session column, client contracts, old drafts, job and checkpoint formats, supported versions, preservation, validation and recovery. Reconcile with `docs/database-schema-evolution.md`. AC-008, AC-009, AC-010, AC-011, AC-012, AC-013, AC-014.

- [ ] T018 [P] [US3] After T017, produce sanitized ordinary, browser and MCP fixtures in `tests/fixtures/ai/` and test admission, resend conflicts, digest display and retry inheritance in `tests/ai-runtime-binding.test.ts`. AC-008, AC-011.
- [ ] T019 [P] [US3] After T017, add process-restart, wait, corruption and stale-worker tests in `tests/ai-runtime-recovery.test.ts`. Include a healthy sibling, partial memory save and suspended tasks. AC-002, AC-003, AC-006, AC-009, AC-010.
- [ ] T020 [US3] Implement the agreed server writer and classifier for `routes/ai.ts` and `routes/browser-assistant.ts`. Preserve `services/browser-assistant-display.ts`, file snapshots, restricted jobs and independent MCP routing. AC-004, AC-008, AC-011.
- [ ] T021 [US3] Validate checkpoints, retry transfer and per-row recovery throughout `services/ai/runner.ts`, `checkpoint.ts`, `image-retry-guard.ts`, `image-batch-requirements.ts`, `image-batch-attempts.ts` and `image-saved-revision.ts`. Enforce conditional expiry and reservation updates. AC-006, AC-007, AC-009, AC-010.
- [ ] T022 [US3] Check approval and wake transitions before grants in both AI routes and `services/ai/continuations.ts`. Isolate broken projections in `services/ai/conversation.ts`, session listing and previous-plan reads. AC-008, AC-009, AC-010.
- [ ] T027 [P] [US3] Add two-instance policy, authorization, readiness, switch-back, disable and stale-worker cases in `tests/ai-team-assistant.test.ts`. Include old and empty conversations. AC-012, AC-013, AC-015.
- [ ] T028 [P] [US3] Add destination-change, offline, older-client and auto-send tests in `tests/ai-pending-store.test.ts` and `tests/ai-team-assistant-client.test.ts`. AC-014.
- [ ] T029 [US3] Add the agreed session column via `packages/db/src/create-schema.ts`, `packages/db/src/schema.ts` and `schemaEvolution`. Validate retained sessions, policy defaults and structural rejection on SQLite and PostgreSQL 17/18. AC-008, AC-011, AC-013.
- [ ] T030 [US3] Implement versioned site policy and audited admin actions alongside `packages/core/src/modules/ai/config.ts` and `routes/ai.ts`. Serialize session binding with switches. Enforce disable on every worker and keep the browser route restricted. AC-012, AC-013, AC-015.
- [ ] T031 [US3] Extend safe options and session projections, `apps/web/src/features/ai/ai-admin.tsx`, `ai-chat.tsx` and pending replay. Verify read-only controls, notices, stale drafts, plugin launches and each supported client. Follow the repository i18n rules for new copy. AC-012, AC-013, AC-014.
- [ ] T023 [US3] Run C and prior regressions on isolated data. Rehearse activation, worker exclusion, recovery and a live switch in both directions. Update `docs/ai-runtime-contract.md`, `docs/ai-efficiency.md`, `docs/database-schema-evolution.md`, `docs/deployment.md` and release notes. Record limitations in [validation.md](validation.md). AC-008, AC-009, AC-010, AC-011, AC-012, AC-013, AC-014, AC-015.

## Dependencies and closeout

T001 and T002 precede A. Complete A before B. T025 gates T026 and T015. B precedes C. After T017, the marked C tests can proceed in parallel. Implement T029 before session and job writers, integrate T020–T022 with T030, then expose the controls in T031. T023 requires a working admin switch. Passing only the adapter tests cannot close P1.

- [ ] T024 Review every row of [validation.md](validation.md) against [spec.md](spec.md). Run `pnpm sdd:check` and applicable regression checks on the final revision. Mark P1 verified only with complete evidence. AC-001, AC-002, AC-003, AC-004, AC-005, AC-006, AC-007, AC-008, AC-009, AC-010, AC-011, AC-012, AC-013, AC-014, AC-015.
