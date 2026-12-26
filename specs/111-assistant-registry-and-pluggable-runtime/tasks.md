# Tasks: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md) · [Plan](plan.md) · [Validation](validation.md)

This PR records work for later authorization. All checkboxes below are implementation or release-readiness tasks. Paths for new tests and helpers are proposed. Server paths starting with `routes/`, `plugins/` or `services/` are relative to `apps/server/src/`.

## Preparation

- [ ] T001 Recheck the target revision, runtime versions, [source findings](research.md), `docs/ai-runtime-contract.md` and `docs/plugin-sdk-contract.md`. Record the authorized slice, any changed ownership and any required prior compatibility agreement in [validation.md](validation.md). AC-001, AC-004, AC-011.
- [ ] T002 Reproduce the default baseline from [validation.md](validation.md) with isolated fixtures. Capture the ordinary and browser send, replay, approval, refusal, wake, delivery and metering invariants before moving code. AC-002, AC-003, AC-004, AC-007.

## PR A · US1 · Default assistant

Exit when the default path passes parity and fault tests with the host in control. No routing fields or fixture selector ship.

- [ ] T003 [P] [US1] Add descriptor, duplicate registration, invalid capability, disposal and two-instance tests in `tests/ai-runtime-contract.test.ts` and `tests/ai-runtime-facade.test.ts`. AC-001.
- [ ] T004 [P] [US1] Add claim, drain, revocation, memory/commit failure and usage replay tests in `tests/ai-runtime-lifecycle.test.ts` using the real job and memory stores. AC-002, AC-003, AC-007.
- [ ] T005 [P] [US1] Pair chat and MCP operations in `tests/mcp.test.ts`, exercise plugin approval wiring in `tests/ai-host-tools.test.ts` and cover browser target limits in `tests/browser-assistant.test.ts`. AC-004.
- [ ] T006 [US1] Revise the private single-job contract in `packages/ai-runtime/src/index.ts`, including model source, typed outcomes and host capabilities. Register the default factory through `packages/ai-host/src/registry.ts` at `plugins/composition.ts`. AC-001, AC-007.
- [ ] T007 [US1] Move scheduler, active work, heartbeats, stop/drain and host pause operations out of `services/ai/runner.ts`. Wire `routes/ai.ts` and `services/ai/continuations.ts` to the host. Preserve attempt accounting. AC-002, AC-003.
- [ ] T008 [US1] Adapt `services/ai/runtime/facade.ts` and `services/ai/runtime/mastra-adapter.ts`. Return single-turn outcomes while retaining Mastra review, image and delivery orchestration. Exercise `tests/ai-delivery.test.ts` and `tests/ai-continuation-runner.test.ts`. AC-003.
- [ ] T009 [US1] Centralize host delivery and event handling around `services/ai/memory.ts`, `history.ts`, `conversation.ts` and `runner.ts`. Prove idempotence and verify `services/ai/model.ts` against `packages/core/src/modules/ai/usage.ts`. AC-002, AC-003, AC-007.
- [ ] T010 [US1] Separate chat and MCP policy in `services/ai/runner.ts` and `external-tools.ts`. Keep `mcp-runtime.ts` independent of assistant registration and preserve `packages/ai-host/src/tools.ts` guard, audit and receipt behavior. AC-004.
- [ ] T011 [US1] Run the A matrix and current regression suites. Update ownership and exports in `docs/ai-runtime-contract.md` and record actual results in [validation.md](validation.md). AC-001, AC-002, AC-003, AC-004, AC-007.

## PR B · US2 · Independent read-only execution

Exit when a real ordinary conversation passes with both Mastra planning factories trapped. Preserve the production default.

- [ ] T012 [P] [US2] Test scoped search, paged reads, references, empty lists, guessed tools, revocation, first reads, excluded contributions and file preservation in `tests/ai-assistant-read-scope.test.ts`. AC-006.
- [ ] T013 [P] [US2] Add a queued application test in `tests/ai-knowledge-assistant.test.ts` with provider fixtures, cancellation, factory traps, response readback and real host usage assertions. AC-005, AC-007.
- [ ] T014 [US2] Extract the two authorized handlers in `services/ai/runner.ts` using `knowledge-search.ts` and `packages/core/src/workflows/ai-documents.ts`. Check retrieval permission for both tools. Revalidate each returned resource and constrain both listing and direct calls. AC-004, AC-006.
- [ ] T015 [US2] Implement the independent loop in `tests/fixtures/ai/knowledge-assistant.ts`, register it in the isolated test composition only and verify citation provenance and refusal without fallback. AC-005, AC-006, AC-007.
- [ ] T016 [US2] Run the B matrix plus A regressions. Document verification-only availability in `docs/ai-runtime-contract.md` and results in [validation.md](validation.md). AC-005, AC-006, AC-007.

## PR C · US3 · Binding and recovery

Exit when the real restart and upgrade cases pass on retained data. Do not begin C compatibility work until T017 is satisfied.

- [ ] T017 [US3] Obtain and record separate explicit owner agreement in [data-model.md](data-model.md) for actual old and target formats, version pairs, preservation, failures, validation and recovery. Reconcile with `docs/database-schema-evolution.md`. AC-008, AC-009, AC-010, AC-011.
- [ ] T018 [P] [US3] After T017, produce sanitized ordinary, browser and MCP fixtures in `tests/fixtures/ai/` and test admission, resend conflicts, digest display and retry inheritance in `tests/ai-runtime-binding.test.ts`. AC-008, AC-011.
- [ ] T019 [P] [US3] After T017, add process-restart, wait, corruption and stale-worker tests in `tests/ai-runtime-recovery.test.ts`. Include a healthy sibling, partial memory save and suspended tasks. AC-002, AC-003, AC-006, AC-009, AC-010.
- [ ] T020 [US3] Implement the agreed server writer and classifier for `routes/ai.ts` and `routes/browser-assistant.ts`. Preserve `services/browser-assistant-display.ts`, file snapshots, restricted jobs and independent MCP routing. AC-004, AC-008, AC-011.
- [ ] T021 [US3] Validate checkpoints, retry transfer and per-row recovery throughout `services/ai/runner.ts`, `checkpoint.ts`, `image-retry-guard.ts`, `image-batch-requirements.ts`, `image-batch-attempts.ts` and `image-saved-revision.ts`. Enforce conditional expiry and reservation updates. AC-006, AC-007, AC-009, AC-010.
- [ ] T022 [US3] Check approval and wake transitions before grants in both AI routes and `services/ai/continuations.ts`. Isolate broken projections in `services/ai/conversation.ts`, session listing and previous-plan reads. AC-008, AC-009, AC-010.
- [ ] T023 [US3] Run C and the preceding suites on isolated data. Rehearse activation, old-worker exclusion and recovery. Update `docs/ai-runtime-contract.md`, `docs/database-schema-evolution.md`, `docs/deployment.md` and the applicable release notes. Record exact builds and limitations in [validation.md](validation.md). AC-008, AC-009, AC-010, AC-011.

## Dependencies and closeout

T001 and T002 precede A. Complete A before B and B before C. Within a slice the marked test tasks can proceed independently, including T018 and T019 only after approval. Integrate changes to the same runner serially. A and B can be evaluated without C. They cannot support a claim of restart-safe substitution.

- [ ] T024 Review all rows of [validation.md](validation.md), contract accuracy and PR scope against [spec.md](spec.md). Run `pnpm sdd:check` and applicable regression checks on the final revision. Mark P1 verified only with complete evidence. AC-001, AC-002, AC-003, AC-004, AC-005, AC-006, AC-007, AC-008, AC-009, AC-010, AC-011.
