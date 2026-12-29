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

The assistant runtime phase leaves job and memory formats unchanged. The independent AI Hub storage contract follows below. Existing `ai_jobs.result` checkpoints, Mastra messages, observational-memory records and `providerOptions.mastra.modelOutput` fields retain their current shape and read/write behavior. The installed `@mastra/memory@1.29.0` patch remains required. No old format is converted, migrated, rejected or assigned a new fallback.

## Doca AI Hub administrator API

[SDD 114](../specs/114-token-hub-and-model-routing/spec.md) T003–T006 adds a host-only HTTP surface under `/api/v1/admin/ai/hub`. Use the existing administrator session and same-origin request rules. The [routes](../apps/server/src/routes/ai-hub.ts) and [strict catalog schema](../packages/core/src/modules/ai/hub.ts) define the wire fields. The plugin SDK, MCP grants and assistant runtime registry are unchanged.

| Method and suffix | Input | Result |
| --- | --- | --- |
| GET root | None | Provider and gateway presets, metadata, configured models and five slot bindings. Initial bindings have a null model ID and revision zero. |
| POST `/models` | One model descriptor and write-only `apiKey` | Immutable descriptor with opaque `id`, `revision`, `hasKey` and nullable `credentialRef`. Saving sends no model traffic. |
| POST `/metadata/refresh` | Current metadata `revision` | Verified projection or last verified projection marked stale. Either result advances the revision. Stale writers get 409. |
| GET `/diagnostics` | None | Per-slot revision, source (hub, chat or legacy), and local status (configured, unbound or unavailable). Checks local policy and credential access only. |
| POST `/probe` | `modelId` and `slot` | Synthetic upstream attempt. Returns only `ok`, `code`, `elapsedMs` and successful embedding `dimensions`. No binding changes. |
| PUT `/slots/{slot}` | `modelId` or null, current slot `revision`, boolean `confirmExternal` | Non-null targets require confirmation and a successful fresh slot probe. Returns the slot, catalog ID and next revision. Clear with null to resume the previous selection rules. |

### Model descriptors and trust

Provide `source` (direct or gateway), `provider`, `origin`, upstream `model`, display `alias` and unique `capabilities` drawn from the five slot names. Optional fields include `basePath`, `apiMode`, Azure `apiVersion`, `maxInput`, `maxOutput`, `inputRate` and `outputRate`. The default limits are 8192 input and 1024 output with both rates at 1. Only Ollama can omit the key. Embedding requires positive `dimensions`. Each embedding or rerank model must declare that one capability alone. Other models can serve multiple slots, each with independent checks.

Direct mode accepts the selected provider's built-in HTTPS origin. Operators must explicitly list other trusted origins, including internal services and all gateways, in comma-separated `DOCA_AI_HUB_ALLOWED_ORIGINS` on every host. Use trusted HTTP(S) origins without paths, credentials, query strings or fragments. The host canonicalizes host case and default ports, compares exact origins, then appends a validated inference prefix. A trailing slash is removed. Gateway descriptors require `gateway` (magpie, new-api, bifrost, litellm or openai-compatible) and provider compatible or openai. Their default prefix is `/v1`. Use `/` for the root or a versioned prefix such as `/api/v1`. Direct providers also permit their preset prefix. Redirects, encoded paths, traversal and private management paths are rejected. Use HTTPS for any traffic crossing a trust boundary. These preset names select existing protocol adapters. Vendor-specific support, discovery and live deployment verification remain separate tasks.

Before binding, explain that a chat model receives prompts and authorized tool context, a vision model receives permitted media, an embedder receives queries and indexed content, a ranker receives authorized passages, and a summary model receives the question and evidence. A probe sends synthetic content only and may cost provider tokens. Chat must return a synthetic tool call. Vision identifies a fixed image. Summary must return a supported claim with a valid citation. Embedding must match dimensions and rerank must return a valid permutation. Rerank has a two-second budget. Other probes have fifteen seconds. Probes use non-member-billable `site_test` records. Failed probes return sanitized diagnostics, and a failed bind returns 502. Invalid capability or endpoint input returns 400. A conflicting binding or protected vector change returns 409. A credential failure never silently selects another destination.

### Routing and preservation

- A chat binding supplies the site default. Explicit valid member preferences and authorized per-turn selections remain available. Vision overrides attachment recognition only within existing feature and resource controls. Image generation remains separate. Inference IDs include slot and revision to invalidate stale selections after reassignment.
- `/rag/query` picks search_summary, then chat, then the prior member, site and first-available inference sequence. Existing RAG switches, ACLs and citation validation still apply. Local `searchSummaries` uses no LLM. Reranking remains optional and preserves order on failure.
- Existing search model IDs stay untouched. While a search slot is bound, legacy setters for that slot return 409. First embedding activation invalidates the keyword generation and schedules the existing search worker. A conflicting existing vector space requires the later rebuild workflow. Clearing the binding stops new embedding requests and the keyword rebuild retains the displaced index. No automatic fingerprint conversion is offered here.
- The host still reserves and settles business calls using current actor authorization, job checks and frozen rates. Site indexing uses `site:search-index`. New credentials use the host master key, a distinct authenticated encryption domain and a reference bound to the entry and payload digest. Rotate by creating and probing a new entry, then switching each desired binding. Old encrypted entries remain available for rollback. No import, dual write or deletion of legacy keys occurs.
- The [offline snapshot](../apps/server/src/services/ai/hub-metadata-snapshot.ts) is a pinned subset of [models.dev](https://models.dev/). Refresh contacts only its public catalog, with a 16 MiB limit, a 30-second timeout and at most 2048 projected rows. A failed refresh or age of 30 days marks metadata stale. Metadata never supplies a key, destination, billing policy or active assignment. See the [database upgrade contract](database-schema-evolution.md) for recovery.

## Future work

[SDD 111](../specs/111-assistant-registry-and-pluggable-runtime/spec.md) now proposes an administrator-controlled application-store assistant runtime. Mastra remains the only implemented and official default. A future `ExternalAssistantRuntime` must use a standard external streaming single-turn protocol and the host-owned tool gateway. The allowed tools are `knowledge_search`, `file_search`, `rag_retrieve`, `document_outline` and `document_read`.

The host will retain actor and resource authorization, endpoint allowlists, cancellation, revocation fencing, citation validation, audit and usage facts. An application-store manifest is not an installation or trust decision. Package trust, runtime isolation, team policy, session/job binding and compatibility require separate approval and verification. The future runtime may use short-lived restricted credentials from [SDD 114 AI Hub](../specs/114-token-hub-and-model-routing/spec.md), but the Hub does not issue external assistant credentials.

Site administrators may eventually install, enable, switch and disable a team assistant. Personal assistant replacement stays outside the product surface. Members and external agents continue to use [MCP](mcp.md) with explicit grants. No external assistant is currently installed, exported or deployed.
