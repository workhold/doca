# Implementation Plan: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md)
**Date**: 2026-12-28

## Summary

The first implementation is based on `6ae54ac8` (#331). T003–T006 cover host-owned model storage, advisory metadata, independent routing and administrator diagnostics. No external service is installed or activated. The deployment-host CPU result keeps the two-second rerank budget. No BGE model is auto-selected.

## Technical context

- Current host modules include `packages/core/src/modules/ai`, `apps/server/src/services/ai`, search routes and the existing usage ledger.
- Current assistant execution is governed by [docs/ai-runtime-contract.md](../../docs/ai-runtime-contract.md).
- Current search and RAG boundaries are described by [docs/file-rag-wiki-design.md](../../docs/file-rag-wiki-design.md) and [SearchHost](../../packages/search-host/README.md).
- Current deployment keeps Meilisearch external and optional. The official deployment paths remain the source of deployment behavior.
- T001 traced the legacy config and metering in core, host AI runtime, file recognition, chunk indexing, RAG and MCP callers. The four deployment paths remain native, repository Compose, deployment bundle and standalone YAML.

## Constitution check

- `full` is required because this work crosses credentials, persisted settings, public or internal service contracts, AI authorization and deployment boundaries.
- The administrator HTTP contract includes discovery and online embedding replacement. T012 consumes the existing endpoints. T013 and T014 cover local verification and operator guidance. Deployment is a separate decision.
- The owner approved all eight T002 decisions, including the base-path and search-summary clarifications recorded in the spec.
- No editor package is changed. Doca owns routing, authorization, storage, transport, host chrome and usage policy.
- No generated verification output belongs in tracked files. Future runs use `artifacts/verification/114-token-hub-and-model-routing/`.

## Decisions and boundaries

### Catalog

Use a host-owned catalog record with provider family, source mode, endpoint origin, model ID, declared capabilities, metadata provenance, status and a credential reference. Store no raw secret in the catalog. Built-in presets provide defaults for direct vendors and standard gateway families. `models.dev` is an advisory metadata source with a pinned offline snapshot and explicit refresh.

### Gateway adapter

T007–T009 start from `c1a50734` (#332). This is a full host change to endpoint policy, administrator APIs and metered transport. Existing approved T002 storage, unbound behavior, provider settings and vector identity remain unchanged. No editor, plugin, schema, deployment path, UI or index cutover change is in scope.

- T007 (AC-003, AC-009) keeps origin trust separate from normalized inference prefixes. Require an exact additional operator-approved gateway base for a custom reverse proxy prefix. Reject administrative namespaces even when configured. Check the effective request method and destination, with no redirects.
- T008 (AC-003, AC-006) uses one gateway transport for the five presets. Discovery is administrator initiated with an existing gateway entry or a transient endpoint and key. Only bounded model IDs leave the host. Discovery cannot choose capabilities, bind slots, import settings or issue private requests. Test both named tool-choice encodings and reject unsupported capabilities.
- T009 (AC-005, AC-010) exercises direct and gateway failures, timeouts, aborts, controlled retry and settlement. Limit transport retries to safe discovery reads. Keep existing host-managed retries separate from the provider transport. Check two host instances against shared PostgreSQL 17 and 18 for concurrent writes, revocation, consistent reads and idempotent usage facts.

Normalize a configured origin to one canonical origin and append only documented standard paths. Require an administrator allowlist before a request. Support model discovery, chat or Responses, embeddings and rerank only when the selected upstream declares the capability. Do not call provider dashboards or gateway-specific management endpoints. Do not ship a gateway process in Doca's image or official Compose files.

### Slot resolver

Resolve `chat`, `embedding`, `rerank`, `vision` and `search_summary` independently. Each resolution returns a redacted model descriptor and a capability-specific client to the host runtime. The resolver checks revision, enabled state, capability, endpoint allowlist and model admission on every request. A failed health check never mutates a saved assignment.

### Usage and security

The host owns actor checks, resource ACLs, approval policy, cancellation, timeout, retry and usage settlement. Prompts, selected document text, file extracts and search passages leave Doca only after the existing caller has authorized that operation and the UI has shown the configured externalization notice. A gateway never supplies an authority token or usage total as trusted data.

### CPU profile selection

The first controlled smoke uses Profile A from the spec. The test harness records the endpoint model ID, probed embedding dimension, cold and warm latency, peak resident memory, concurrent request behavior and rerank timeout rate. Profile B is tested only after the same configured compatible model upstream or inference service contract is available and is compared on the same sanitized corpus. A profile change does not authorize a vector rebuild or persisted compatibility change.

### Vector compatibility

The `doca.embedding-fingerprint.v1` domain separates the canonical v3 identity from the original v2 digest. Hash the normalized source family, provider, origin, base path, protocol, upstream model, API version, dimension, normalization, input mode, chunk preprocessing and index schema. Store the 29-hex compact v3 prefix in the existing version field, the full identity in projected `space_id`, and the versioned content receipt in the existing chunk field. Reuse only on exact agreement. A v2 assignment continues to use its own digest. A mismatch requires explicit rebuild consent.

A unique active key, renewable lease and conditional state transitions coordinate hosts. The shared projection queue schedules work. Each operation gets a private SearchHost and Meilisearch provider so a live host's local tombstones cannot affect a restored source. During catch-up, fence new live index writers and wait for outstanding leases. Re-read canonical sources, discard vanished IDs, resend changed content and update metadata without regenerating unchanged vectors. Keep new receipts outside active chunks until publication.

Record durable ownership after private index creation. Validate staging and capture a digest of the prior physical inventory before sending swap intent. Persist the returned UID immediately. Use the exact task or unique physical pair in index-swap history as evidence. A matching count alone is insufficient. Compare the old and new manifests and verify actual vectors on the new alias. A failure before publication permits cleanup only of an owned stage. Uncertain outcomes keep both copies, suspend semantic queries and retry evidence collection. Preserve the old index after commit until explicit administrator cleanup. See the [HTTP contract](../../docs/ai-runtime-contract.md#embedding-replacement-and-recovery).

## Delivery phases

T010–T011 use the existing SearchHost version naming, rebuild callback and retention. Bind candidate dimensions and metered embedding calls to the pending operation, leaving the live slot untouched. A durable operation records both targets, fingerprints, configuration generation, slot revision, operator, lease, task identity and verification. Compare the staged inventory to current sources and finish pending updates before publishing. Persist intent before the remote swap and the task ID before polling. Reconcile uncertain outcomes without replay or deletion. Commit matching receipts and slot identity together. Verify retained-row upgrades and recovery on isolated SQLite and PostgreSQL 17/18 and exercise real Meilisearch.

1. **Catalog and contract**. Define records, redacted DTOs, capability checks, preset snapshot and admin diagnostics.
2. **Direct slot routing**. Move existing direct model callers behind the host resolver without changing their behavior.
3. **Gateway upstreams**. Add one standard adapter and controlled tests for discovery, chat, embeddings and rerank. Add additional presets without private APIs.
4. **Vector and index lifecycle**. Add fingerprint persistence and rebuild or alias workflows only after compatibility approval.
5. **UI, audit and rollout**. Add administrator controls and externalization notices. Verify the existing usage ledger and document the release boundary.

### Administrator work in T012–T014

Use the existing AI administrator settings tabs and shared dialogs. Load Hub catalog, local diagnostics and operation status only for the Hub view. Match capability declarations before binding. Scope confirmations to a selected model and revision. Refresh state after writes without silently replaying a failed operation. Poll unfinished rebuilds, stop polling on unmount and refresh the binding after publication. Verify narrow layouts and language changes with isolated services and local fixtures. Document which setup paths were rendered, exercised locally or left unexecuted.

## Acceptance mapping

| Acceptance ID | Planned area | Verification |
| --- | --- | --- |
| AC-001–003 | Catalog, preset snapshot and gateway normalization | Unit tests plus controlled HTTP endpoint |
| AC-004–006 | Slot resolver and capability health checks | Per-slot tests and failure injection |
| AC-005, AC-009 | Host authorization, metering and externalization | Existing AI, search and RAG tests plus audit assertions |
| AC-007–008, AC-013–015 | Vector fingerprint and cutover | Identity and rotation, live swaps, cancellation, lost acknowledgments, retained index guards, database recovery and concurrent hosts |
| AC-010–011 | Revision coordination and deployment boundaries | Two-instance test and deployment documentation check |
| AC-016–018 | Administrator flows and operator guidance | Web interaction tests, browser smoke, eight languages and the installation matrix |
| AC-012 | Release verification | SQLite, PostgreSQL 17/18 and controlled HTTP upstreams. Record any outstanding live interoperability checks separately. |

## Validation and recovery

Before implementation, preserve existing credentials, settings, vectors and indexes. Validate on isolated copies. Back up databases, file storage, protected credential configuration and search indexes before any accepted conversion. If a provider or gateway is unavailable, retain the last valid assignment and use the existing caller-specific fallback. Never silently query incompatible embeddings or delete the old index during a failed rebuild.

## References

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Database evolution](../../docs/database-schema-evolution.md) · [Deployment](../../docs/deployment.md)
