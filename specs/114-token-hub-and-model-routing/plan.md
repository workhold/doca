# Implementation Plan: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md)
**Date**: 2026-12-28

## Summary

This is a documentation-only planning baseline on Doca `ce7ec0fc`. It describes a future host service for model catalog, capability-slot routing and standard external gateways. It does not change source, schema, credentials, indexes or deployment.

## Technical context

- Current host modules include `packages/core/src/modules/ai`, `apps/server/src/services/ai`, search routes and the existing usage ledger.
- Current assistant execution is governed by [docs/ai-runtime-contract.md](../../docs/ai-runtime-contract.md).
- Current search and RAG boundaries are described by [docs/file-rag-wiki-design.md](../../docs/file-rag-wiki-design.md) and [SearchHost](../../packages/search-host/README.md).
- Current deployment keeps Meilisearch external and optional. The official deployment paths remain the source of deployment behavior.
- The exact package and database versions must be re-read in the implementation PR. This plan does not claim a current export or schema field that does not exist.

## Constitution check

- `full` is required because this work crosses credentials, persisted settings, public or internal service contracts, AI authorization and deployment boundaries.
- Existing contracts are authoritative. Proposed catalog, resolver and gateway interfaces are labelled as future work.
- Compatibility approval is separate and remains pending.
- No editor package is changed. Doca owns routing, authorization, storage, transport, host chrome and usage policy.
- No generated verification output belongs in tracked files. Future runs use `artifacts/verification/114-token-hub-and-model-routing/`.

## Decisions and boundaries

### Catalog

Use a host-owned catalog record with provider family, source mode, endpoint origin, model ID, declared capabilities, metadata provenance, status and a credential reference. Store no raw secret in the catalog. Built-in presets provide defaults for direct vendors and standard gateway families. `models.dev` is an advisory metadata source with a pinned offline snapshot and explicit refresh.

### Gateway adapter

Normalize a configured origin to one canonical origin and append only documented standard paths. Require an administrator allowlist before a request. Support model discovery, chat or Responses, embeddings and rerank only when the selected upstream declares the capability. Do not call provider dashboards or gateway-specific management endpoints. Do not ship a gateway process in Doca's image or official Compose files.

### Slot resolver

Resolve `chat`, `embedding`, `rerank`, `vision` and `search_summary` independently. Each resolution returns a redacted model descriptor and a capability-specific client to the host runtime. The resolver checks revision, enabled state, capability, endpoint allowlist and model admission on every request. A failed health check never mutates a saved assignment.

### Usage and security

The host owns actor checks, resource ACLs, approval policy, cancellation, timeout, retry and usage settlement. Prompts, selected document text, file extracts and search passages leave Doca only after the existing caller has authorized that operation and the UI has shown the configured externalization notice. A gateway never supplies an authority token or usage total as trusted data.

### CPU profile selection

The first controlled smoke uses Profile A from the spec. The test harness records the endpoint model ID, probed embedding dimension, cold and warm latency, peak resident memory, concurrent request behavior and rerank timeout rate. Profile B is tested only after the same configured compatible model upstream or inference service contract is available and is compared on the same sanitized corpus. A profile change does not authorize a vector rebuild or persisted compatibility change.

### Vector compatibility

The implementation must define a canonical embedding fingerprint before any vector reuse or index cutover. At minimum it includes provider family, model ID, dimensions, normalization, input mode and preprocessing version. A mismatch blocks reuse. Rebuild, dual-index operation and atomic alias switching require a separate compatibility agreement and a documented recovery plan.

## Delivery phases

1. **Catalog and contract**. Define records, redacted DTOs, capability checks, preset snapshot and admin diagnostics.
2. **Direct slot routing**. Move existing direct model callers behind the host resolver without changing their behavior.
3. **Gateway upstreams**. Add one standard adapter and controlled tests for discovery, chat, embeddings and rerank. Add additional presets without private APIs.
4. **Vector and index lifecycle**. Add fingerprint persistence and rebuild or alias workflows only after compatibility approval.
5. **UI, audit and rollout**. Add administrator controls, externalization notices, usage views and multi-instance verification.

## Acceptance mapping

| Acceptance ID | Planned area | Verification |
| --- | --- | --- |
| AC-001–003 | Catalog, preset snapshot and gateway normalization | Unit tests plus controlled HTTP endpoint |
| AC-004–006 | Slot resolver and capability health checks | Per-slot tests and failure injection |
| AC-005, AC-009 | Host authorization, metering and externalization | Existing AI, search and RAG tests plus audit assertions |
| AC-007–008 | Vector fingerprint and cutover | Isolated old/new index tests after separate approval |
| AC-010–011 | Revision coordination and deployment boundaries | Two-instance test and deployment documentation check |
| AC-012 | Release verification | SQLite, PostgreSQL 17/18, provider doubles and approved staging gateway |

## Validation and recovery

Before implementation, preserve existing credentials, settings, vectors and indexes. Validate on isolated copies. Back up databases, file storage, protected credential configuration and search indexes before any accepted conversion. If a provider or gateway is unavailable, retain the last valid assignment and use the existing caller-specific fallback. Never silently query incompatible embeddings or delete the old index during a failed rebuild.

## References

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Database evolution](../../docs/database-schema-evolution.md) · [Deployment](../../docs/deployment.md)
