# Assistant Runtime Contract

**Status**: implemented in Doca 0.3.39 as an internal contract and Mastra adapter

This document describes the current Doca-owned boundary for assistant runtimes. It records implemented exports separately from future application-store work. It does not grant a plugin permission to replace the host assistant loop.

## Ownership

Doca owns runtime selection, the assistant descriptor, actor and resource authorization, the tool catalog and execution pipeline, model configuration and metering, job and lease lifecycle, approval, checkpoint persistence, session events, audit, MCP exposure and recovery policy.

Mastra supplies the current implementation of Agent, Tool, Workflow, Step, Skill, Memory, storage and observational-memory behavior. `apps/server/src/services/ai/runtime/mastra-adapter.ts` is the only production import boundary for those Mastra primitives. `apps/server/src/services/ai/runtime/facade.ts` is the Doca-owned server surface used by runner, memory, history, delivery and agent modules. The adapter translates the implementation into the facade and runtime boundary and preserves current event and persistence semantics.

`packages/ai-host` remains the host-owned contribution layer for tools, intents, workflows, acceptance evaluators and skills. A contribution is executed through the host tool pipeline with the current actor, job, approval and audit checks.

## Implemented contract

`@doca/ai-runtime` exports the following internal contract from `packages/ai-runtime/src/index.ts`.

- `ASSISTANT_RUNTIME_CONTRACT_VERSION`
- `AssistantRuntimeDescriptor`
- `AssistantRuntime`
- `AssistantRuntimeContract`
- `AssistantExecutionRequest`, `AssistantExternalToolsRequest`
- `AssistantAgent`, `AssistantAgentOptions`
- `AssistantMessage`, `AssistantStream`, `AssistantStreamChunk`
- `AssistantGenerationResult`
- `AssistantTool`, `AssistantSkill`
- `AssistantWorkflowHandle`, `AssistantWorkflowRun`, `AssistantWorkflowOutcome`
- `AssistantMemory`
- `AssistantMemoryScope`
- `AssistantWorkflow`
- `AssistantPackageManifest`
- `isAssistantPackageManifest`

The server facade exports the current internal construction and delegation functions

- `createAssistantRuntime`
- `createAssistantAgent`
- `createAssistantTool`, `guardAssistantToolInput`, `isAssistantValidationError`
- `createAssistantSkill`
- `createAssistantMemory`
- `createAssistantObservationalMemory`
- `createAssistantDeliveryWorkflow`
- `runAssistantDeliveryWorkflow`

The adapter keeps native tools and skills behind weak references. The host can
inspect their identifiers, schemas and descriptions. Direct tool calls and
agent calls both use Mastra's input validation, context handling and output
validation. A guarded tool rejects null, arrays and primitive inputs with a
structured validation error before the guard can inject fields. For object
inputs the browser assistant checks the current job and constrains document
creation to the authorized target on every call.

The stream exposes step starts, text and reasoning deltas, tool calls, results,
tool failures and errors. Other implementation events become a payload-free
`progress` event so the runner still checks cancellation and publishes pending
updates on every iteration. Completed steps retain the response messages and
their provider metadata for checkpoint processing.

The server selects `default.doca-assistant` with runtime kind `mastra` and contract version `1`. The host scheduler claims jobs and routes new jobs to `execute` and jobs with saved results to `resume`. Both delegate to the same runner, which decides whether a checkpoint can be used. MCP catalog and execution requests go through `externalTools`. The host still owns queue pumping, lease renewal, cancellation and shutdown.

The current default implementation continues to use `meteredModel`. Model calls, usage facts, tool execution, job results, approvals, MCP contexts and audit records remain host-owned.

## Memory and workflow boundary

The contract names memory scopes, thread creation, message append, recall, compaction and deletion. It does not expose a framework storage object to a plugin. The current server facade returns method wrappers for memory, storage and observational memory, while the installed Mastra objects remain captured inside adapter closures. The implementation continues to use the installed Mastra memory package, its Doca patch and existing owner-scoped history checks.

The generic `AssistantMemory` and `AssistantWorkflow` interfaces describe operations for future implementations. The current server uses the memory methods above and delivery-specific workflow handles. Both `createRun().start()` and `runAssistantDeliveryWorkflow` expose the outcome status, any error and the tripwire reason. Doca job, lease and continuation records govern suspension and recovery.

## Package manifest

`AssistantPackageManifest` describes a future installable assistant package. The assistant ID, package version, runtime type and supported SDK range must be nonblank strings. The manifest also contains declared capabilities, model requirements, tool namespaces, required permissions, memory scope, approval policy, UI entry points and deployment mode. The shape check does not evaluate version compatibility.

Manifest typing does not implement installation. The current plugin SDK exposes `ai.v2` tool, skill and continuation registration. It does not export runtime replacement. Installed server plugins execute in a trusted host process and are not a sandbox, so an application-store runtime replacement needs a separate trust, isolation, upgrade and recovery contract.

## Compatibility

This phase does not change database structure or persisted JSON. Existing `ai_jobs.result` checkpoints, Mastra messages, observational-memory records and `providerOptions.mastra.modelOutput` fields retain their current shape and read/write behavior. The installed `@mastra/memory@1.29.0` patch remains required. No old format is converted, migrated, rejected or assigned a new fallback.

## Future work

[SDD 111](../specs/111-assistant-registry-and-pluggable-runtime/spec.md) proposes that a site administrator can switch the default for new team conversations between Mastra and read-only Codex without restarting a prepared installation. Existing conversations and running jobs keep their original assistant. Disabling an assistant stops its execution without rerouting the work.

The [plan](../specs/111-assistant-registry-and-pluggable-runtime/plan.md) separates the host lifecycle, a real Codex integration for questions about selected documents, and live team selection with durable recovery. These are proposed changes. Mastra remains the current implementation. Members can continue using their own agents through [MCP](mcp.md). Personal assistant settings are [deferred pending team demand](../specs/111-assistant-registry-and-pluggable-runtime/research.md#later-milestones-outside-p1).
