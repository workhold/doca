# Source findings and later decisions

[Specification](spec.md) · [Plan](plan.md) · [Data model](data-model.md)

These findings describe the Doca `ce7ec0fc` baseline. They distinguish implemented PR A behavior from the proposed external assistant work. Recheck every path before implementation.

## Implemented baseline

| Reviewed area | Current consequence |
| --- | --- |
| `packages/ai-runtime` and `apps/server/src/services/ai/runtime/mastra-adapter.ts` | Mastra is the only production assistant runtime. The host owns lifecycle, stream, memory, delivery and usage. |
| `apps/server/src/plugins/composition.ts` and the runtime registry | Registry validation and per-application composition exist, but no application-store runtime replacement API is exported. |
| `apps/server/src/services/ai/external-tools.ts`, MCP routes and contribution pipeline | Entry-point policy, approval, audit, receipts and MCP grants are host-owned and must remain separate. |
| `apps/server/src/services/ai/knowledge-search.ts` and document tools | Existing host handlers provide the basis for bounded retrieval. They do not grant an external assistant direct index or database access. |
| `docs/plugin-sdk-contract.md` and `docs/plugin-development.md` | Plugins run in a trusted process boundary. The SDK is not a sandbox and does not currently install assistant runtimes. |

## Proposed external contract findings

The implementation must define and test the following before activation:

1. A manifest and package trust rule that can reject unsupported SDK ranges, signatures, capabilities and endpoint declarations without importing package code.
2. A standard one-turn streaming protocol with bounded event types, request identity, cancellation and cited references.
3. A host adapter that obtains short-lived Token Hub credentials, applies an endpoint allowlist and never exposes raw database connections, Doca leases or bearer tokens.
4. A tool gateway limited to `knowledge_search`, `file_search`, `rag_retrieve`, `document_outline` and `document_read`, with discovery and invocation using one policy.
5. Readiness, rollback, disable generation, two-instance revision coordination and member store filtering.

A protocol double can prove parsing and host fencing. It cannot prove a real provider's quality, deployment security or production availability. A separately approved staging assistant is required before a rollout claim.

## Rejected former direction

The earlier SDD 111 draft proposed a hosted local Codex process, App Server or CLI transport, Codex-specific adapter, child-process isolation and Codex thread/checkpoint rules. That direction is retired. Codex remains a possible external MCP client or research subject, but it is not an official PR B/C runtime in this SDD.

## Open decisions

- External assistant package trust and distribution policy
- Exact stream schema and protocol versioning
- Endpoint and egress allowlist semantics
- Token Hub credential scope and expiry
- Persisted team policy and binding compatibility
- Supported isolation and deployment requirements

All open decisions require explicit approval before implementation or deployment.
