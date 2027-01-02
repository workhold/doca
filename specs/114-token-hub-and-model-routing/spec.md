# Feature Specification: Doca AI Hub and model routing

**Level**: full
**Status**: accepted
**Created**: 2026-12-28
**Result**: partial
**Decision**: The owner approved all eight compatibility decisions for PR 1. `ai_hub_catalog` remains a read-only models.dev snapshot and historical transition source. `ai_hub_models` is the only writable model truth. T007–T009 extend the approved gateway boundary to operator-allowlisted reverse proxy prefixes. Doca owns this full change to storage, credentials, routing, authorization and accounting. No editor behavior, provider activation, release or deployment is authorized.

## Scope

**Current release.** AC-031 through AC-034 take precedence over earlier
settings fallback and migration decisions, including the corresponding
parts of AC-016–022 and AC-025–029. Earlier milestones remain recorded for
the releases they describe. Use the [AI runtime contract](../../docs/ai-runtime-contract.md)
for the current HTTP and grant rules.

Doca AI Hub manages connections, model capabilities and assignments in the host. Direct provider calls are the default. Administrators can also use a standard external gateway. Doca never embeds a gateway process in its container and never calls a gateway's private administration API.

The six slots are `chat`, `embedding`, `rerank`, `vision`, `image_generation`, and `search_summary`. A slot may use a direct provider or one of four explicitly selected protocols (OpenAI compatible, OpenAI Responses, Anthropic compatible or Gemini compatible). Slot changes are independent, administrator-controlled and hot-reloadable after validation. Existing assistant, search and RAG entry points continue to enforce their own actor permissions, data authorization and cancellation rules.

The catalog uses built-in provider presets plus a versioned offline snapshot of `models.dev` metadata. Refresh is explicitly requested by an administrator and cannot replace a saved model capability declaration without validation. Metadata is advisory. A provider response and the host's capability checks remain authoritative.

The host supports the standard protocol surface for Magpie, New API, Bifrost, LiteLLM and a generic OpenAI-compatible gateway preset. The integration uses only standard endpoints and configured allowlists, including `/v1/models`, chat or Responses, `/v1/embeddings` and a compatible rerank endpoint when declared. Provider-specific management APIs, gateway installation, personal keys and personal assistant selection are out of scope.

### Standard gateway scope

T007–T009 extend the administrator contract from #332. Discovery reads standard model IDs with a temporary credential or an immutable gateway entry. Each attempt must pass endpoint and administrator checks. A gateway response cannot grant a capability. Custom inference prefixes require an exact additional operator grant. The host limits model calls to the selected protocol and checks assignment revisions across instances. The existing developer and deployment contracts remain unchanged outside AI Hub. No new storage, automatic migration, installation, vendor-specific API or provider credential is required by the upgrade.

## CPU model profiles

The owner selected two documented profiles for small-team deployments. Profile A is the first test and default candidate for the current CPU smoke environment. Profile B is the higher-quality comparison profile.

| Profile | Embedding | Rerank | Intended use |
| --- | --- | --- | --- |
| **A · light** | `BAAI/bge-small-zh-v1.5`, 512 dimensions in the Profile A probe | `BAAI/bge-reranker-base` | CPU-first Chinese and bilingual search with lower memory and latency |
| **B · quality** | `BAAI/bge-m3`, 1024 dimensions | `BAAI/bge-reranker-v2-m3` | Multilingual retrieval and stronger reranking where CPU budget permits |

For Profile A, the preferred lightweight local CPU inference reference service is a pinned Infinity Python v2 release under the MIT license. Do not use an unfixed `latest` tag or a restricted-license variant. Doca depends only on the standard `POST /embeddings` and `POST /rerank` interfaces and does not bind the product to a particular inference engine.

Both profiles require the configured compatible model upstream or inference service to expose the model IDs through its model catalog and provide the standard embedding and rerank routes used by Doca. Doca must not save an unverified model ID as a successful assignment. Dimension, latency, resident memory, concurrency and the two-second rerank timeout must be measured on the target CPU before rollout. Profile A is the active test choice. Profile B remains a comparison option and is not enabled by this document.

### Exclusions

- No gateway process, sidecar, installer or Compose service is added by this document.
- No `@mastra/rag` dependency or framework-owned retrieval layer is introduced.
- PR 1 adds the approved empty host tables through the current schema reconciler. There is no automatic rewrite of vendor JSON, slot selections or existing vector spaces.
- No automatic conversion of existing provider settings or embedding vectors is implied.
- No personal model-key vault or personal in-product assistant selector is introduced.
- Knowledge books remain outside the planned search and light-RAG surface. Their separate lifecycle is not redesigned here.

## PR 1–3 delivery boundary

The owner approved implementation in three independently reviewable PRs. This section records the original split. The merged implementation is in #337, #339 and #342. Later guard batches refine these contracts. Profile B (T004C) remains a conditional comparison outside the current verification scope.

- **PR 1** updates SDD and contracts, adds the five approved persistence tables (`ai_hub_connections`, `ai_hub_models`, `ai_hub_services`, `ai_hub_policies`, `ai_hub_imports`), adds connection-to-model ownership, credential rotation, six-slot and service contracts, SSRF/DNS protections, redacted legacy preview and idempotent import APIs, and verifies SQLite plus PostgreSQL 17/18. The existing UI remains available.
- **PR 2** switches the administrator page once to two tabs, Doca AI Hub and Official Skills, using existing Doca/Ant Design components, eight locales, dark mode, narrow layouts and browser regression. It does not introduce a transitional hidden-tab state.
- **PR 3** changes obsolete write routes to explicit `ai_hub_required` deprecation errors after the old client window is closed, and completes the four official deployment-path and controlled-real-model verification.

No PR may deploy, publish a release artifact, bundle Meilisearch, Infinity or an external gateway, or silently migrate old AI JSON.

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

- **AC-001**: A host-owned writable model store represents direct and gateway models with capability labels, connection origin, credential reference and metadata snapshot version without exposing secret values. `ai_hub_catalog` is read-only and cannot be a second writable source.
- **AC-002**: Built-in presets and an offline `models.dev` snapshot produce deterministic capability classifications. Failed refresh keeps the last verified snapshot and reports staleness.
- **AC-003**: Gateway configuration accepts normalized HTTP(S) origins. With no `DOCA_AI_HUB_ALLOWED_ORIGINS`, an administrator may explicitly configure public, loopback or RFC1918 targets. With the variable set, exact canonical-origin and optional base-path grants are required. Both modes reject private management APIs, metadata/link-local destinations, DNS rebinding and redirects.
- **AC-004**: Each of the six slots can be assigned independently, validated separately and changed without changing another slot. Invalid or unavailable assignments leave the previous assignment active.
- **AC-005**: Direct and gateway calls use the host model admission, actor authorization, cancellation, timeout, retry, audit and usage-ledger paths. A provider cannot grant access or submit usage facts as trusted input.
- **AC-006**: Health checks exercise the protocol required by the selected capability and redact credentials, prompts and document content from diagnostics.
- **AC-007**: Embedding assignments carry a stable vector fingerprint. A dimension, model, provider or preprocessing change blocks incompatible reuse and presents a rebuild or retained-index decision.
- **AC-008**: Existing model settings and stored vectors remain untouched until a separately approved compatibility plan identifies affected versions, preservation, validation and recovery. No mixed fingerprint is silently queried.
- **AC-009**: Administrators receive a clear data-externalization notice for gateway and model calls. The host applies existing resource ACLs before any search, RAG, summary, rerank or vision content leaves Doca.
- **AC-010**: Two host instances sharing the supported configuration source observe the same committed slot assignments and revision conflicts. A stale update cannot overwrite a newer assignment.
- **AC-011**: The official four deployment paths remain valid. External Meilisearch and external model gateways remain independently deployed and are not started by Doca's official Compose or installation flow.
- **AC-012**: The implementation is independently verified for SQLite and PostgreSQL 17/18 where persistence is changed, plus direct and controlled gateway protocol tests. Keep Profile A CPU measurements separate from the host integration results. Record remaining gateway and release checks in validation.md.

## Architecture and contracts

Doca owns model admission, endpoint normalization, credentials, capability declarations, actor authorization, ACL checks, cancellation, retries, audit and usage facts. A provider or gateway only supplies model responses through a standard protocol. The existing [AI runtime contract](../../docs/ai-runtime-contract.md) remains the host boundary for assistant execution.

The catalog snapshot, writable model store, connection resolver and slot resolver are host services. They may call a direct provider or a standard external gateway adapter, but the adapter must not import gateway administration APIs. Doca AI Hub does not replace [SearchHost](../../packages/search-host/README.md), the database keyword fallback or the existing MCP authorization model. Search and RAG callers pass explicit filters and consume authorized results.

The [administrator contract](../../docs/ai-runtime-contract.md) and [database contract](../../docs/database-schema-evolution.md) cover the new routes and empty Hub tables. Plugin and runtime SDK exports are unchanged.

## Compatibility decision

**Approved for the current compatibility generation**. The owner approved the eight T002 decisions, with canonical origin plus normalized optional base path and a summary fallback clarification.

1. Add independent host catalog storage, slot bindings and encrypted credentials via current DDL reconciliation. Preserve existing rows. Install empty tables without seeding model selections.
2. Pin a verified offline models.dev snapshot. An explicit failed refresh retains the last verified payload and reports stale. Metadata never activates a model.
3. Store new keys only as encrypted records bound to their host references. No migration, copying or dual writes of legacy vendor keys.
4. Authorize normalized HTTP(S) origins separately from gateway base paths such as /v1 or /api/v1. Reject userinfo, query, fragment, traversal and management endpoints.
5. Keep old AI JSON, member preferences, search settings and grants. Absent bindings follow the existing path. Unbound search_summary in /rag/query follows chat then the existing inference default. Local searchSummaries stays unchanged.
6. One active target per slot. Validate and probe before committing, check revisions, retain previous selection on failure. Different slots may switch independently within the same host version.
7. Keep existing v2 identity for matching assignments. The v3 fingerprint includes provider, endpoint, protocol, model, dimensions, normalization, input and preprocessing, chunk and index versions. Exclude secrets. Never reuse unknown or mixed spaces.
8. T011 stages, verifies and atomically switches SearchHost aliases with previous index retention. Preserve both indexes on ambiguous acknowledgment. Block incompatible live switches without explicit confirmation. Back up DB, files, master key and indexes before coordinated upgrades. Preserve later writes separately before restoring matching versions. No mixed host releases or automatic downgrade. Verify SQLite and PostgreSQL 17/18 with populated old schemas, repeat and concurrent startup and failure rollback.

### T010–T011 approved implementation

The owner approved a new empty `ai_hub_embedding_rebuilds` journal in the existing compatibility generation, through the reconciler with no historical rewrites. The owner also approved preserving both physical indexes when a swap outcome is uncertain. A retry must identify the original task and physical contents before any publication or cleanup. This batch starts from `a6977ef5` (#333) and is a full change to host persistence, verification, model admission and search coordination. Doca owns these behaviors. It reuses the SearchHost public interface without changing the SDK, editor packages, UI, deployment paths or release artifacts.

- **AC-013**: Use a versioned canonical embedding fingerprint, including the normalized inference path. Key rotation and catalog identity do not change it. Recognize historical v2 separately and never silently rebuild an unknown or mismatched vector space.
- **AC-014**: Keep the prior model available during staging. Catch up content and ACL changes, fence writers, validate actual physical contents and sample retrieval, then publish the new slot and vector receipts only after the atomic swap is verified.
- **AC-015**: Coordinate across hosts, recover interrupted operations without repeating a possibly applied swap, and permit explicit cleanup only of an identified retained non-active index. Keep keyword fallback when identity cannot be confirmed.

- **AC-016**: The administrator preview identifies only the completed receipt for the current legacy digest. Reloading or switching tabs preserves rollback availability. Successful rollback removes it immediately. A new explicit import restores the same batch. Warnings render as localized guidance.
- **AC-017**: The Doca host always shows all six capability slots, connections and models, web services and conversation policy. Only the connections card has an empty state. Empty slot dialogs guide setup without binding an untested model.
- **AC-018**: A malformed vendor or model cannot block official skill management or usable records in an explicitly confirmed import. Skip invalid entries, preserve the source and direct administrators to Connections and models for manual setup. Never create an empty successful batch. Keep access, destination, revision, encryption and rollback checks intact.
- **AC-019**: New connection destinations reset endpoint, protocol, pending discovery and secrets. Retained vector index removal needs a separate explicit confirmation. This is host administration UI, outside the editor SDK.
- **AC-020**: A valid Hub binding remains usable despite malformed legacy settings. An enabled member switch offers eligible selectable chat models with current grants and usage checks. No unapproved upstream fallback.
- **AC-021**: Validate image operation overrides and service providers at the write boundary. Preserve active references on archive or import rollback. A restored batch reuses its records without granting any model or rebinding a slot. Dedicated rerank models stay isolated from chat and image choices.
- **AC-022**: Skill-only changes do not create duplicate imports. Keep the preview revision check, historical receipts, original configuration and audit evidence.

## Design summary

1. Catalog and presets are host-owned and versioned.
2. Direct mode is the default path.
3. Gateway mode is a standard upstream with an origin allowlist and slot-specific protocol checks.
4. The host resolves the active target at request time and snapshots its identity and usage rates. The embedding resolver checks the versioned vector identity.
5. Embedding changes create an explicit compatibility gate. Rebuild and cutover share one durable operation. Only explicit cleanup can release a confirmed previous index.
6. Rerank is optional and remains disabled unless an administrator selects a model. Search summaries remain an explicit, user-visible action.

## Tasks

See [plan.md](plan.md), [tasks.md](tasks.md) and [validation.md](validation.md).

## References

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Plugin SDK contract](../../docs/plugin-sdk-contract.md) · [Deployment](../../docs/deployment.md) · [File/RAG design](../../docs/file-rag-wiki-design.md)

## Second guard batch at b8e405ec

Doca owns the AI administration shell, model verification, skill settings, credentials, routing, authorization and schema. The editor packages supply no behavior in these flows. The V2 prototype is a local interaction reference only.

- **AC-023**. Verify one declared model capability per probe. Only current verified capabilities authorize slots, overrides, member choices and runtime calls. Reject referenced removals. Preserve prior grants on upgrade and reset grants when re-adding an archived upstream model.
- **AC-024**. Route each slot through verified, pending and other candidates. Support summary inheritance, advanced image overrides, timed probes, protocol candidates, local keyless inference, selective discovery imports, failed-item retries and image key rotation.
- **AC-025**. Keep four Hub sections visible and manage active web services separately from five conversation defaults. Scope dismissible migration guidance to the login and isolate preview errors. Explain rollback and require confirmation.
- **AC-026**. Show AI capabilities with peer Hub and Skill tabs. Refresh skills independently, distinguish built-in manuals from team skills, preserve stored choices and validate descriptions and formats. List the four editor manuals before the other two built-ins. Only fields marked in `overrideFields` override shipped instructions, and reset preserves the enabled state. Check eight locales, keyboard interaction, light and dark layouts and a 390 px viewport.

## Third guard batch at e9b49d2d

Full scope covers administrator API projections, existing model grants and routing. Doca owns these settings, the administration page and the server-side image tool. No editor package, database structure or deployment changes are involved.

- **AC-027**. Initialize all three policy writers from the same effective display, history, steps and memory settings. Explain the source. Obtain an explicit decision on first activation before changing member choice rights. Preserve revision checks, old preferences, original settings and unrelated fields.
- **AC-028**. Distinguish selected Hub services, legacy providers, built-in fetch and missing or unavailable services. Clearing a binding must describe the actual fallback before and after saving. Expose no legacy credential, raw configuration or upstream error.
- **AC-029**. Resolve saved local edits against the same authorized image route as normal image operations during preparation and execution. Exercise Hub-only, operation-specific, legacy, denied and changed bindings.
- **AC-030**. A failed rebuild history request must leave the four settings sections and skill navigation usable. Provide an independent retry, suppress stale responses and prevent unsafe cleanup when status is unknown.

## Hub-only cutover (breaking change)

The owner accepts manual reconfiguration on upgrades. This full change supersedes the previous JSON runtime fallback, import and migration-notice requirements. Doca owns configuration, authorization, routing, background search and the administration UI. No editor or storage format changes are involved.

- **AC-031**. Stop loading providers, models, image overrides, conversation policy and web services from account settings. Do not detect upgrade state. Unbound chat is unconfigured. An unbound search summary may use the bound Hub chat only. Preserve explicit Hub grants and reject stale model requests. A stale member preference must not select a retired model.
- **AC-032**. Remove legacy previews, imports, rollback, old configuration endpoints and notices. Keep skill CAS and the existing official and custom skill records independent. Do not delete JSON, credentials, receipts, usage, points, history, preferences or audit records.
- **AC-033**. Without a Hub embedding, retain existing vectors and use keyword search. Idle background work must not request an old provider or mark retained vectors current. Validate fingerprints and use protected cutover before changing vector spaces. Do not send candidates to an unbound ranker.
- **AC-034**. Use a single setup message for new and upgrading sites. Document manual setup, backups, data retention, limitations and recovery. Verify the host and both database engines without a live deployment.
