# Implementation Plan: Assistant Runtime Contract and Mastra Adapter

**Spec**: [Assistant Runtime Contract and Mastra Adapter](spec.md)
**Date**: 2026-12-27

## Summary

Create a private, dependency-light `@doca/ai-runtime` package for the Doca-owned contract. Add a Doca facade at `apps/server/src/services/ai/runtime/facade.ts` and keep Mastra implementation details in `mastra-adapter.ts`. Route current production agent, tool, memory, history and workflow construction through the facade. Register the existing assistant as `default.doca-assistant` with runtime kind `mastra`. Keep the existing runner, model wrapper, tools, memory storage and delivery workflow behavior.

Affected source paths include `packages/ai-runtime`, `apps/server/src/services/ai/runtime`, `apps/server/src/services/ai/runner.ts`, `memory.ts`, `history.ts`, `delivery.ts`, `agent-skills.ts`, visual/file agents and their direct runtime helper imports. The existing `packages/ai-host` registry and pipeline are reused. No database DDL or persisted JSON changes are planned.

## Technical Context

- Existing monorepo: apps/server, apps/web, apps/mobile, apps/browser-extension and packages.
- Runtime: Doca 0.3.39, Node and pnpm versions from the current workspace, Mastra packages locked to core 1.66.0, memory 1.29.0, libsql 1.22.5 and pg 1.24.0.
- Persistence: no schema or persisted-format change. Existing `ai_jobs.result`, session events, Mastra messages and observational-memory records remain authoritative.
- Checks: `pnpm typecheck`, focused AI and plugin tests, `pnpm sdd:check`, and relevant documentation checks. Tests use isolated fixtures and synthetic actors.

## Constitution Check

- Risk level is `full` because the change defines an architectural boundary and a future public SDK/store direction.
- Current contracts and actual exports have been checked. `packages/ai-host` is adapter-neutral for domain contributions. Public `ai.v2` currently exports tools, skills and continuations, not runtime replacement.
- Compatibility impact is none. No old/new persisted format, API adapter, migration, fallback or database change is introduced.
- Editor ownership is not applicable. No editor behavior is changed.
- Preserve existing data, credentials and unrelated working changes. Generated evidence goes under `artifacts/verification/assistant-runtime-contract/`.

## Decisions and boundaries

- Doca owns runtime contract, runtime descriptor, host lifecycle, job/lease, ACL, approval, usage, audit, checkpoint persistence and MCP boundary.
- Mastra remains the default implementation. All production Mastra imports in the AI service layer are centralized in the Doca adapter.
- Server AI modules import only the Doca facade. The facade exposes no MastraDBMessage, framework Agent class, Memory class, ObservationalMemory class or Mastra workflow run type.
- Adapter implementation handles remain private to `mastra-adapter.ts`, using opaque facade objects and localized conversion functions.
- `packages/ai-host` remains the tool, intent, workflow, acceptance and skill contribution registry. It is not replaced by the runtime contract.
- The adapter does not expose a third-party package installation path, arbitrary in-process replacement, or direct database access.
- `meteredModel` remains the only model invocation path for the current assistant. Provider usage and original AI usage facts stay host-owned.
- Existing checkpoint and message fields, including `providerOptions.mastra.modelOutput`, remain unchanged. The current memory patch remains installed.
- A future LangGraph adapter is an evaluation item, not part of this implementation.

## Acceptance mapping

| Acceptance ID | Source or contract change | Verification |
| --- | --- | --- |
| AC-001 | `packages/ai-runtime/src/index.ts` and package metadata define generic runtime, memory, workflow and package interfaces without Mastra imports | Contract typecheck and contract test inspect exports and version |
| AC-002 | `apps/server/src/services/ai/runtime/mastra-adapter.ts` centralizes Mastra imports; AI services use the facade | Source audit plus typecheck and focused AI tests |
| AC-003 | Adapter descriptor registers `default.doca-assistant`; runner lifecycle is wrapped without changing job semantics | Adapter test and existing AI job/plugin tests |
| AC-004 | No DB or persisted-format edits; checkpoint and memory tests retain their persistence checks | Git/source audit and AI attachment/history tests |
| AC-005 | New tests plus focused existing checks | Recorded commands and outcomes in validation.md |
| AC-006 | `docs/ai-runtime-contract.md` and `docs/sdd-module-index.md` describe current exports and limits | Documentation check and link validation |
| AC-007 | `apps/server/src/services/ai/runtime/facade.ts` and runner/memory/history/delivery imports | Source audit confirms framework-shaped types are absent from host modules |
| AC-008 | Facade conversion functions and existing checkpoint/history/workflow paths | Focused AI tests preserve stream, memory and workflow behavior |
| AC-009 | `tests/ai-runtime-facade.test.ts` and existing AI tests | Delegation, event mapping and outcome mapping assertions |
| AC-010 | Test-only Canvas build coordination, byte equality for large buffers, jsdom storage binding and local PDF dependency instructions | Parallel renderer and browser tests, real PDF export and reimport, then the full suite |

## Validation and recovery

Run checks against the current checkout with existing unrelated working changes preserved. Use isolated SQLite or in-memory fixtures where tests require storage. Raw logs and reports go under `artifacts/verification/assistant-runtime-contract/`.

If the facade refactor exposes a runtime or type regression, restore the previous internal call through the adapter within the same branch while retaining the contract files, then document the failed boundary. No persisted data recovery or schema rollback is needed because the accepted scope changes no stored structure or format.

## References

[Doca workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md) · [AI boundaries](../../docs/ai-efficiency.md) · [Plugin SDK contract](../../docs/plugin-sdk-contract.md) · [Plugin store protocol](../../docs/plugin-store-protocol.md)
