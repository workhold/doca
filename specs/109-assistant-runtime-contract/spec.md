# Feature Specification: Assistant Runtime Contract and Mastra Adapter

**Level**: full
**Status**: verified
**Created**: 2026-12-27
**Decision**: The owner approved defining a Doca-owned Assistant Runtime Contract and placing the existing Mastra implementation behind an adapter. Mastra remains the default runtime. This phase does not replace Mastra, add a second runtime, or enable arbitrary store packages to take over host execution.

## Scope

Doca 0.3.39 currently uses Mastra directly across the main assistant runner, delivery workflow, memory, history compression, skill creation and several visual/file agents. Introduce a Doca-owned contract for assistant runtime, memory, workflow, tool execution and assistant package metadata. Route current production Mastra construction through a Doca Mastra adapter while preserving current behavior and persistence.

The change covers `packages/ai-runtime`, the Doca server facade and Mastra adapter boundary, current Mastra callers, the existing `packages/ai-host` contribution layer, and the authoritative AI runtime documentation. The facade phase removes framework-shaped types from `runner.ts`, `memory.ts`, `history.ts` and `delivery.ts`. It adds Doca-owned agent, tool, memory, message, workflow and workflow-run facades with adapter tests.

The verification follow-up covers direct tool validation, stream and workflow output boundaries, scheduler and external tool dispatch, and reproducible local regression tests including exact byte comparisons for large canvas and generated-image fixtures. Doca owns the Vitest setup for phone storage, the build of the test renderer and the local Python environment. The installed Canvas SDK 0.5.26 supplies `exportCanvasFile` through `@smartdoca/canvas/io`. Its implementation and the editor packages are unchanged. The existing PDF renderer continues to use the pinned WeasyPrint dependencies.

It excludes a LangGraph implementation, application-store installation, untrusted package sandboxing, public SDK publication of runtime replacement, database migrations, persisted message/checkpoint conversion and model-provider replacement.

## User Scenarios & Testing

### User Story 1 (Priority: P1)

As a Doca host maintainer, I can identify the assistant runtime through a stable Doca-owned contract and change the implementation adapter without rewriting host-owned authorization and job logic.

1. Given the default Doca assistant is enabled, when the server starts and processes an AI job, then the host obtains the default runtime descriptor and executes the existing Mastra implementation through the adapter.
2. Given a future runtime implementation, when it is evaluated against the contract, then it can be compared at the Doca boundary without depending on Mastra-specific types in host policy code.

### User Story 2 (Priority: P1)

As a user, I can continue using the current assistant with the same tools, approvals, history, attachments, delivery review and recovery behavior after the adapter refactor.

1. Given an ordinary conversation job, when the job is processed, then the existing model metering, tool authorization, session events, checkpoint persistence and delivery review remain active.
2. Given a paused or resumed job, when it is retried with the stored checkpoint, then the existing job and checkpoint semantics are retained without conversion.

### User Story 3 (Priority: P2)

As a plugin author, I can continue contributing tools, skills, intents and workflows through the existing AI host while the complete assistant runtime remains host-owned.

1. Given an installed plugin with a valid `ai.v2` contribution, when the assistant runs, then the contribution is routed through `packages/ai-host` and the current authorization pipeline.
2. Given a plugin that declares an incompatible or unsupported runtime replacement, when it is loaded, then it is not allowed to bypass host ACL, job, approval, usage or audit services.

## Acceptance

- **AC-001**: `@doca/ai-runtime` exports a versioned Doca-owned contract covering runtime descriptors and capabilities, job execution lifecycle, memory scope operations, workflow suspension/resume semantics and assistant package metadata. The contract uses host-owned lifecycle terms and does not import Mastra. The manifest requires a nonblank assistant ID, package version, runtime type and SDK range.
- **AC-002**: All production Mastra imports used by the Doca AI services are routed through the Doca Mastra adapter. The adapter supplies the current agent, tool, workflow, step, skill, memory, storage, observational-memory and validation operations through Doca interfaces.
- **AC-003**: The registered default assistant is identified as `default.doca-assistant` with runtime kind `mastra` and the current host version. Runner lifecycle calls delegate to the active runtime methods without changing job ownership, lease handling, cancellation, approval, ACL, audit, model metering or MCP execution.
- **AC-004**: Existing persisted AI messages, observational-memory records, `ai_jobs.result` checkpoints and provider-specific model output fields retain their current shape and read/write behavior. No compatibility adapter, migration, fallback default or data conversion is introduced in this change.
- **AC-005**: Existing focused AI, plugin contribution and SDD checks pass for the changed scope. New contract and adapter tests verify descriptor stability, Mastra routing and host-owned lifecycle behavior.
- **AC-006**: The current AI runtime contract documentation records implemented exports, ownership, adapter responsibilities, plugin limits and future runtime/store work. It does not describe proposed runtime replacement as an existing public SDK capability.
- **AC-007**: Runner, memory, history and delivery workflow modules consume Doca-owned facade types and functions. Mastra Agent, `MastraDBMessage`, Memory, ObservationalMemory, workflow and workflow-run types do not appear in those modules.
- **AC-008**: The facade preserves the existing tool schemas, stream event mapping, model output metadata, memory owner scope, observational-memory checks and delivery workflow outcome semantics. Guarded tools reject null, arrays and primitives with a structured validation error before host policy can inject fields or invoke the tool. Adapter-only conversions are localized and documented.
- **AC-009**: New facade tests cover agent stream/generate delegation, tool construction, memory scope operations, workflow run delegation and adapter event/result preservation. Existing default assistant behavior tests continue to pass.
- **AC-010**: The two Canvas suites can build and render in parallel without deleting live files. Phone preference tests exercise browser storage and denied access in isolation. The real PDF suite runs with documented dependencies, retaining unavailable and failed error semantics. Retain exact source-byte and decoded pixel equality for large fixtures. Run the full local suite without adding skips or increasing timeouts.

## Architecture and contracts

Doca owns the Assistant Runtime Contract, runtime selection, package metadata validation, actor and resource authorization, tool catalog and execution pipeline, model configuration and metering, job and lease lifecycle, approval, checkpoint persistence, session events, audit, MCP exposure and recovery policy. These responsibilities remain in the host and existing `packages/ai-host` services.

Mastra owns the current implementation behavior supplied by its installed packages. Doca owns the adapter that translates Mastra Agent, Tool, Workflow, Memory, stream and error primitives into the contract. Current Mastra versions are `@mastra/core` 1.66.0, `@mastra/memory` 1.29.0, `@mastra/libsql` 1.22.5 and `@mastra/pg` 1.24.0. The patched `@mastra/memory` package remains in use.

The editor is not in scope. No editor package behavior, editor SDK contract, selection model, toolbar, layout or persisted editor format changes.

The current public `@smartdoca/plugin-sdk` `ai.v2` contract continues to register domain tools and skills. It does not export runtime replacement. `packages/ai-host` remains the host-owned contribution layer. A future Assistant Package manifest may describe a runtime, permissions and UI entry points, but installation, trust, process isolation and replacement policy are deferred.

## Compatibility decision

No persisted or public compatibility behavior changes in this phase. Existing Doca 0.3.39 job results, checkpoints, Mastra message records, observational-memory records and provider metadata are retained and read by the same code paths. The adapter is an internal routing change that preserves the current Mastra semantics. No old format is rejected, converted, migrated or given a new default. No database structure changes.

## Design

The contract package is dependency-light and Mastra-free. It declares generic host-owned interfaces for runtime lifecycle, execution requests, events, memory scope, workflow suspension and assistant package manifests. The server adapter owns all Mastra imports and exposes the current implementation primitives plus the default assistant descriptor.

The current phase keeps the existing `createAIRunner` job pump and persistence logic in place. A Doca facade now owns the types and functions consumed by server AI modules. The Mastra adapter owns framework objects, weakly-held implementation handles and conversions for stream chunks, generation results, memory records and workflow outcomes. The current `meteredModel`, tool pipeline, job ledger, approval checks and delivery review remain Doca-owned.

## Tasks

- [x] T001 Inspect current Mastra imports, exports, persisted formats and host contracts and record ownership. AC-001 AC-002 AC-004.
- [x] T002 Add the Doca-owned Assistant Runtime Contract package and default assistant descriptor. AC-001 AC-003.
- [x] T003 Add the Mastra adapter and route production AI-service Mastra imports through it. AC-002 AC-003.
- [x] T004 Add focused contract and adapter tests without using user documents or shared databases. AC-005.
- [x] T005 Update the authoritative AI runtime and module-index documentation. AC-006.
- [x] T006 Run typecheck, focused AI/plugin tests and `pnpm sdd:check`; record results and limitations. AC-004 AC-005.
- [x] T007 Define Doca-owned agent, tool, memory, message and workflow facade types and adapter-only implementation handles. AC-007 AC-008.
- [x] T008 Move runner, memory, history and delivery workflow construction and calls to the facade. AC-007 AC-008.
- [x] T009 Add facade and adapter delegation tests for stream, generate, memory and workflow outcomes. AC-009.
- [x] T010 Run the expanded focused AI suite, typecheck, SDD and documentation checks; record prior-phase and expanded-phase evidence. AC-008 AC-009.
- [x] T011 Verify direct tool validation, dispatch, metadata guards and facade event and outcome shapes. AC-001 AC-003 AC-008 AC-009.
- [x] T012 Isolate parallel test builds and browser storage, compare large byte buffers natively, document the pinned PDF environment and rerun targeted and full checks. AC-010.

## Validation

**Result**: passed

Full verification is recorded in [validation.md](validation.md). The validation scope is local source and isolated tests for Doca 0.3.39. It does not establish a second runtime, deployment, public SDK publication, application-store security or production provider quality.

## References

[Doca workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md) · [AI boundaries](../../docs/ai-efficiency.md) · [Plugin SDK contract](../../docs/plugin-sdk-contract.md) · [Plugin development](../../docs/plugin-development.md) · [Repository rules](../../AGENTS.md)
