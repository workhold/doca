# Assistant Runtime Contract

**Status**: private contract v2 implemented in the [SDD 111 PR A](../specs/111-assistant-registry-and-pluggable-runtime/validation.md) source tree. Deployment remains unverified.

This document describes the current Doca-owned boundary for assistant runtimes. It records implemented exports separately from future application-store work. It does not grant a plugin permission to replace the host assistant loop.

## Ownership

Doca owns runtime selection, the assistant descriptor, actor and resource authorization, the tool catalog and execution pipeline, model configuration and metering, job and lease lifecycle, approval, checkpoint persistence, session events, audit, MCP exposure and recovery policy.

Mastra supplies the current implementation of Agent, Tool, Workflow, Step, Skill, Memory, storage and observational-memory behavior. `apps/server/src/services/ai/runtime/mastra-adapter.ts` is the only production import boundary for those Mastra primitives. `apps/server/src/services/ai/runtime/facade.ts` is the Doca-owned server surface used by runner, memory, history, delivery and agent modules. The adapter translates the implementation into the facade and runtime boundary and preserves current event and persistence semantics.

`packages/ai-host` remains the host-owned contribution layer for tools, intents, workflows, acceptance evaluators and skills. A contribution is executed through the host tool pipeline with the current actor, job, approval and audit checks.

## Implemented contract

`@doca/ai-runtime` exports the following internal contract from `packages/ai-runtime/src/index.ts`.

- `ASSISTANT_RUNTIME_CONTRACT_VERSION`, `ASSISTANT_RUNTIME_CAPABILITIES`
- `AssistantRuntimeDescriptor`
- `AssistantRuntime`
- `AssistantExecutionRequest`, `AssistantHost`
- `AssistantTurnResult`, `AssistantWait`, `AssistantOutcome`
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
their provider metadata for checkpoint processing. If the host stops reading
stream events early, the Mastra adapter waits for the active reader to finish
usage settlement and any step callbacks already in progress. After the host
rejects a tool result, the adapter stops the executor at the step boundary
and suppresses late success callbacks. The host records the failed step.

## Application and turn lifecycle

Each application owns a separate `EffectRegistry` in [AI composition](../apps/server/src/plugins/composition.ts). The [registry](../apps/server/src/services/ai/runtime/registry.ts) validates the identifier, package version, runtime kind, enabled state, capability set and contract version. It stores a frozen descriptor and a factory. The only production entry is `default.doca-assistant` with kind `mastra` and `modelSource: "host_managed"`. A runtime-managed model is inadmissible in this phase. There is no selector or plugin registration API.

The [scheduler](../apps/server/src/services/ai/runtime/scheduler.ts) claims work under the user lock, serializes jobs in a conversation and owns the worker limit, heartbeats, cancellation, retry budget and continuation reconciliation. A conditional update must win before an expired attempt can change reserved calls. Shutdown stops claims, waits for the active pump and reconciliation, signals and drains work, then releases memory and registrations. Mount rollback uses the same cleanup hooks.

The host saves the submitted question before planning. A resumed attempt keeps the original question and prompt context. [Turn dispatch](../apps/server/src/services/ai/runtime/lifecycle.ts) resolves the default factory for each claim. `execute(request, host, signal)` handles a fresh job. A saved checkpoint enters `resume(request, state, host, signal)` and remains subject to Mastra's model and checkpoint rules. Progress alone does not imply a checkpoint. An empty result starts with no state. A malformed or non-object JSON result raises an internal 409 error during dispatch or external tool preparation. The scheduler leaves the bytes intact and treats an expired job with that result as interrupted. The request names the actor, session, job and admitted model. No database connection, secret or lease is passed in that request.

Host operations bind progress, pauses, scoped history, metered inference and tool guards to the current attempt. The trusted Mastra turn retains the existing reviewer, image batches and delivery workflow. It returns an answer and review evidence, an existing host pause receipt or a failure. The scheduler owns retry decisions, including the original incomplete first-review exception. A wait releases the lease once and preserves the attempt budget. `meteredModel` retains `beginCall` and `settleCall` for actual model attempts. History repair has no inference path.

### Tools and MCP

[Tool policy](../apps/server/src/services/ai/external-tools.ts) selects the channel from the entry point. Chat retains user approval choices and browser profile restrictions. The host `externalTools` operation works even with an empty chat registry. The existing MCP service owns its grants, independent execution, receipts and audit. It does not start a chat turn. Both paths use the existing handlers and contribution pipeline. The live contribution must still expose the caller's channel. An explicit `approval: "always"` requires an approver and fails closed when none is wired. This phase supplies no new plugin approval UI.

## Memory and workflow boundary

The contract names memory scopes, thread creation, message append, recall, compaction and deletion. It does not expose a framework storage object to a plugin. The current server facade returns method wrappers for memory, storage and observational memory, while the installed Mastra objects remain captured inside adapter closures. The implementation continues to use the installed Mastra memory package, its Doca patch and existing owner-scoped history checks.

[Successful delivery](../apps/server/src/services/ai/runtime/delivery.ts) rechecks actor, session, model, lease, cancellation, image scope and resource access under the user lock. The completed job and final tool, answer, acceptance and turn events commit together. A provider can reuse a tool call ID after approval. The first event keeps its ID and later occurrences add a deterministic ordinal to the event ID. The provider call ID remains unchanged.

The separate memory store receives `<jobId>-answer` after commit. A read or compaction can repair a missing answer from the matching completed job and `assistant/message` event. Repair checks owner, session and message identity and respects the browser job allowlist. It does not synthesize answers from draft progress or remove historical messages. A failed SQL transaction leaves no new answer in memory. A lost memory acknowledgement cannot trigger a new provider call. Before each chat attempt the host checks the question and answer IDs together, even when the job has no saved progress. An existing answer for that job stops execution with an explicit conflict before another provider call. This preserves the old answer until the operator resolves the cross-version ambiguity.

The generic `AssistantMemory` and `AssistantWorkflow` interfaces describe operations for future implementations. The current server uses the memory methods above and delivery-specific workflow handles. Both `createRun().start()` and `runAssistantDeliveryWorkflow` expose the outcome status, any error and the tripwire reason. Doca job, lease and continuation records govern suspension and recovery.

## Package manifest

`AssistantPackageManifest` describes a future installable assistant package. The assistant ID, package version, runtime type and supported SDK range must be nonblank strings. The manifest also contains declared capabilities, model requirements, tool namespaces, required permissions, memory scope, approval policy, UI entry points and deployment mode. The shape check does not evaluate version compatibility.

Manifest typing does not implement installation. The current plugin SDK exposes `ai.v2` tool, skill and continuation registration. It does not export runtime replacement. Installed server plugins execute in a trusted host process and are not a sandbox, so an application-store runtime replacement needs a separate trust, isolation, upgrade and recovery contract.

## Compatibility

This phase does not change database structure or persisted JSON. Existing `ai_jobs.result` checkpoints, Mastra messages, observational-memory records and `providerOptions.mastra.modelOutput` fields retain their current shape and read/write behavior. The installed `@mastra/memory@1.29.0` patch remains required. No old format is converted, migrated, rejected or assigned a new fallback.

## Future work

[SDD 111](../specs/111-assistant-registry-and-pluggable-runtime/spec.md) now proposes an administrator-controlled application-store assistant runtime. Mastra remains the only implemented and official default. A future `ExternalAssistantRuntime` must use a standard external streaming single-turn protocol and the host-owned tool gateway. The allowed tools are `knowledge_search`, `file_search`, `rag_retrieve`, `document_outline` and `document_read`.

The host will retain actor and resource authorization, endpoint allowlists, cancellation, revocation fencing, citation validation, audit and usage facts. An application-store manifest is not an installation or trust decision. Package trust, runtime isolation, team policy, session/job binding and compatibility require separate approval and verification. The future runtime may use short-lived restricted credentials from [SDD 114 Token Hub](../specs/114-token-hub-and-model-routing/spec.md), but that service is not implemented by this contract.

Site administrators may eventually install, enable, switch and disable a team assistant. Personal assistant replacement stays outside the product surface. Members and external agents continue to use [MCP](mcp.md) with explicit grants. No external assistant is currently installed, exported or deployed.
