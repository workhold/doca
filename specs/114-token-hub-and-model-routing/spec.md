# Feature Specification: Doca AI Hub and model routing

**Level**: full
**Status**: accepted
**Created**: 2026-12-28
**Decision**: The owner approved documenting the proposed host-owned model pool and capability-slot routing before implementation. This acceptance covers scope and direction only. It does not authorize schema changes, credential migration, provider activation or deployment.

## Scope

Doca currently configures chat, embedding, reranking, image understanding and search summaries through separate paths. This proposal creates one host-owned model catalog and assigns models independently to business slots. The first implementation must preserve direct provider calls as the default and treat an external model gateway as a standard upstream. Doca never embeds a gateway process in its container and never calls a gateway's private administration API.

The proposed slots are `chat`, `embedding`, `rerank`, `vision`, and `search_summary`. A slot may use a direct provider or an OpenAI-compatible gateway. Slot changes are independent, administrator-controlled and hot-reloadable after validation. Existing assistant, search and RAG entry points continue to enforce their own actor permissions, data authorization and cancellation rules.

The catalog uses built-in provider presets plus a versioned offline snapshot of `models.dev` metadata. Refresh is explicit or scheduled by an administrator and cannot replace a saved model capability declaration without validation. Metadata is advisory. A provider response and the host's capability checks remain authoritative.

The proposal includes Magpie, New API, Bifrost, LiteLLM and a generic OpenAI-compatible gateway preset. The integration uses only standard endpoints and configured allowlists, including `/v1/models`, chat or Responses, `/v1/embeddings` and a compatible rerank endpoint when declared. Provider-specific management APIs, gateway installation, personal keys and personal assistant selection are out of scope.

## CPU model profiles

The owner selected two documented profiles for small-team deployments. Profile A is the first test and default candidate for the current CPU smoke environment. Profile B is the higher-quality comparison profile.

| Profile | Embedding | Rerank | Intended use |
| --- | --- | --- | --- |
| **A · light** | `BAAI/bge-small-zh-v1.5`, expected 512 dimensions pending endpoint probe | `BAAI/bge-reranker-base` | CPU-first Chinese and bilingual search with lower memory and latency |
| **B · quality** | `BAAI/bge-m3`, 1024 dimensions | `BAAI/bge-reranker-v2-m3` | Multilingual retrieval and stronger reranking where CPU budget permits |

For Profile A, the preferred lightweight local CPU inference reference service is a pinned Infinity Python v2 release under the MIT license. Do not use an unfixed `latest` tag or a restricted-license variant. Doca depends only on the standard `POST /embeddings` and `POST /rerank` interfaces and does not bind the product to a particular inference engine.

Both profiles require the configured compatible model upstream or inference service to expose the model IDs through its model catalog and provide the standard embedding and rerank routes used by Doca. Doca must not save an unverified model ID as a successful assignment. Dimension, latency, resident memory, concurrency and the two-second rerank timeout must be measured on the target CPU before rollout. Profile A is the active test choice. Profile B remains a comparison option and is not enabled by this document.

### Exclusions

- No gateway process, sidecar, installer or Compose service is added by this document.
- No `@mastra/rag` dependency or framework-owned retrieval layer is introduced.
- No change to the existing database, persisted model configuration or vector index is made in this documentation phase.
- No automatic conversion of existing provider settings or embedding vectors is implied.
- No personal model-key vault or personal in-product assistant selector is introduced.
- Knowledge books remain outside the planned search and light-RAG surface. Their separate lifecycle is not redesigned here.

## User scenarios and testing

### US1 · Manage one model pool

An administrator sees configured providers and models in one catalog, including capability labels, source type, endpoint origin and refresh age. The site remains usable when metadata refresh fails because the last verified snapshot is retained.

### US2 · Route business slots independently

An administrator assigns a direct chat model, a gateway embedding model, a direct reranker and a gateway vision model. A health check exercises the exact slot protocol and reports capability or allowlist failures without changing the saved assignment.

### US3 · Preserve host authority and usage facts

A member's request is still authorized by Doca. The selected slot cannot widen document access, bypass approvals or write a provider-side usage fact into the host ledger. Each provider attempt is metered by the host, and cancellation stops host delivery even when an upstream request cannot be interrupted immediately.

### US4 · Change embedding models safely

Before an embedding assignment changes, the host compares a stable vector fingerprint containing provider, model, dimensions, normalization and relevant preprocessing. An incompatible change requires an explicitly approved rebuild or a retained old index. The host never silently compares vectors from incompatible spaces.

## Acceptance

- **AC-001**: A host-owned catalog represents direct and gateway models with capability labels, endpoint origin, credential reference and metadata snapshot version without exposing secret values.
- **AC-002**: Built-in presets and an offline `models.dev` snapshot produce deterministic capability classifications. Failed refresh keeps the last verified snapshot and reports staleness.
- **AC-003**: Gateway configuration accepts only normalized HTTP(S) origins on an administrator allowlist, uses standard protocol paths and rejects private management API requests.
- **AC-004**: Each of the five slots can be assigned independently, validated separately and changed without changing another slot. Invalid or unavailable assignments leave the previous assignment active.
- **AC-005**: Direct and gateway calls use the host model admission, actor authorization, cancellation, timeout, retry, audit and usage-ledger paths. A provider cannot grant access or submit usage facts as trusted input.
- **AC-006**: Health checks exercise the protocol required by the selected capability and redact credentials, prompts and document content from diagnostics.
- **AC-007**: Embedding assignments carry a stable vector fingerprint. A dimension, model, provider or preprocessing change blocks incompatible reuse and presents a rebuild or retained-index decision.
- **AC-008**: Existing model settings and stored vectors remain untouched until a separately approved compatibility plan identifies affected versions, preservation, validation and recovery. No mixed fingerprint is silently queried.
- **AC-009**: Administrators receive a clear data-externalization notice for gateway and model calls. The host applies existing resource ACLs before any search, RAG, summary, rerank or vision content leaves Doca.
- **AC-010**: Two host instances sharing the supported configuration source observe the same committed slot assignments and revision conflicts. A stale update cannot overwrite a newer assignment.
- **AC-011**: The official four deployment paths remain valid. External Meilisearch and external model gateways remain independently deployed and are not started by Doca's official Compose or installation flow.
- **AC-012**: The implementation is independently verified for SQLite and PostgreSQL 17/18 where persistence is changed, plus direct and controlled gateway protocol tests. This documentation phase records the Profile A local CPU smoke evidence separately. Implementation, persistence and gateway acceptance remain pending.

## Architecture and contracts

Doca owns model admission, endpoint normalization, credentials, capability declarations, actor authorization, ACL checks, cancellation, retries, audit and usage facts. A provider or gateway only supplies model responses through a standard protocol. The existing [AI runtime contract](../../docs/ai-runtime-contract.md) remains the host boundary for assistant execution.

The planned catalog and slot resolver are host services. They may call a direct provider or a standard external gateway adapter, but the adapter must not import gateway administration APIs. The planned AI Hub does not replace [SearchHost](../../packages/search-host/README.md), the database keyword fallback or the existing MCP authorization model. Search and RAG callers pass explicit filters and consume authorized results.

The current package exports and database contracts are unchanged. Any public route, SDK export, persisted setting or credential format introduced by implementation must update the affected contract in the same PR.

## Compatibility decision

**Proposed, awaiting separate agreement before implementation.** The affected data includes current AI provider settings, credential references, model identifiers, embedding metadata and external search index state. Before implementation changes any persisted field, reads an old configuration under a new rule, migrates credentials or changes vector interpretation, the owner must approve the concrete retain, reject, convert or rebuild behavior, supported versions, backup, validation and rollback. This SDD does not provide that approval.

## Design summary

1. Catalog and presets are host-owned and versioned.
2. Direct mode is the default path.
3. Gateway mode is a standard upstream with an origin allowlist and slot-specific protocol checks.
4. The host resolves a slot at request time and records the selected model fingerprint with the usage attempt.
5. Embedding changes create an explicit compatibility gate. Rebuild and index cutover are separate tasks with old-index retention until validation completes.
6. Rerank is optional and remains disabled unless an administrator selects a model. Search summaries remain an explicit, user-visible action.

## Tasks

See [plan.md](plan.md), [tasks.md](tasks.md) and [validation.md](validation.md).

## References

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Plugin SDK contract](../../docs/plugin-sdk-contract.md) · [Deployment](../../docs/deployment.md) · [File/RAG design](../../docs/file-rag-wiki-design.md)
