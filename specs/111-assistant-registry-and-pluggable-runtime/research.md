# PR B source review

[Specification](spec.md) · [Plan](plan.md) · [Approved compatibility decisions](data-model.md)

Rechecked against Doca `83b441222a69ea5aa1dc3d51375f0608245edb37` (#351) on 2026-12-31. The previous review at `ce7ec0fc` predates the unified AI Hub. The isolated external adapter is now implemented locally and still has no production registration.

## Implemented boundaries and gaps

| Owning source | Current evidence | PR B consequence |
| --- | --- | --- |
| [Private runtime](../../packages/ai-runtime/src/index.ts) and [contract tests](../../tests/ai-runtime-contract.test.ts) | Package `@doca/ai-runtime` 0.1.0 exports contract `"2"`. `isAssistantPackageManifest` checks structure and accepts future capability strings. | Validate an external descriptor independently. Keep existing fixtures and distinguish SDK, runtime and wire versions. |
| [Plugin SDK contract](../../docs/plugin-sdk-contract.md) and [development guide](../../docs/plugin-development.md) | SDK source 0.2.0 exposes `ai.v2` contributions. Installed business plugins run in a trusted process. | No external assistant code import, installation, public SDK extension or assumption of sandboxing. |
| [Composition](../../apps/server/src/plugins/composition.ts), [registry](../../apps/server/src/services/ai/runtime/registry.ts) and [lifecycle](../../apps/server/src/services/ai/runtime/lifecycle.ts) | `registerDefaultAssistant` installs Mastra. Registration requires `host_managed` and `job-execute`. `dispatchChat` resolves the default descriptor and passes the Mastra turn. | Exercise the adapter via a separate host fixture. Never route a production job, browser request or client-selected ID to the external process. |
| [Scheduler](../../apps/server/src/services/ai/runtime/scheduler.ts) and [delivery](../../apps/server/src/services/ai/runtime/delivery.ts) | A planned restart can decrement the attempt count. `deliverAnswer` checks current scope while preserving the reviewed Mastra snapshot across later edits. | Use a fresh host attempt ID. Introduce external-only citation and content checks before any answer disclosure. Leave existing Mastra delivery untouched. |
| [Host tools](../../apps/server/src/services/ai/runner.ts), [retrieval](../../apps/server/src/services/ai/knowledge-search.ts) and [entry policies](../../apps/server/src/services/ai/external-tools.ts) | Read, write and contributed tools coexist. Search and RAG can trigger provider calls. MCP has its own grants. | Project the approved read subset and reauthorize it for each member and turn. Never expose the entire registry or borrow MCP authority. |
| [Hub network policy](../../packages/core/src/modules/ai/gateway.ts) and [runtime contract](../../docs/ai-runtime-contract.md) | Hub model origins can be allowed without a configured list. Local destinations have explicit support. AI Hub does not issue external assistant credentials. | Require separate endpoint trust. Reuse safe parsing and address pinning only where suitable. Keep model access inside the host. |
| [Metered model](../../apps/server/src/services/ai/model.ts), [usage ledger](../../packages/core/src/modules/ai/usage.ts) and [admin route](../../apps/server/src/routes/ai.ts) | `reserveCall` generates a fresh call ID and freezes rates. `settleCall` checks the state of that call. `beginEmbeddingCall` uses a null job ID. `beginRerankCall` accepts an optional job ID. The admin route returns the parsed model snapshot. | Suppress duplicate requests before reservation. Propagate attribution explicitly, including retrieval calls. Project the new internal segment out of existing responses. |

## Metering distinction

The plugin contract describes call and attempt identity. The current `ai.call` check and `ai.usage.recorded` emission in `usage.ts` carry a call ID without a separate assistant attempt field. A new internal snapshot field would not publish a new SDK event. B5 keeps that boundary explicit. Attribution cannot be inferred from the provider ID, a nullable job ID or the scheduler's attempt count.

## Sequencing

- The hosted Codex process proposal remains retired. Personal agents continue through standard MCP.
- T017 requires an approved independent assistant and a real host-metered model. Controlled doubles cover deterministic failures earlier.
- After T017, verify [#345](https://github.com/workhold/doca/issues/345) and [#284](https://github.com/workhold/doca/issues/284) against the then-current Mastra code. Neither issue is evidence that the assistant runtime must be replaced.
- Package distribution, durable recovery and team selection remain separate PR C decisions. No PR C implementation is scheduled.
