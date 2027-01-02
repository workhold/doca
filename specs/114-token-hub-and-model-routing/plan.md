# Implementation Plan: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md)
**Date**: 2026-12-28

## Summary

PR 1 is based on the approved `origin/main` baseline `c5e13f3c`. It extends the existing T003–T011 Hub implementation with writable Connection → Models storage, six-slot policy and service contracts, legacy preview/import, and complete network destination validation. No external service is installed or activated. The deployment-host CPU result keeps the two-second rerank budget. No BGE model is auto-selected.

## Technical context

- Current host modules include `packages/core/src/modules/ai`, `apps/server/src/services/ai`, search routes and the existing usage ledger.
- Current assistant execution is governed by [docs/ai-runtime-contract.md](../../docs/ai-runtime-contract.md).
- Current search and RAG boundaries are described by [docs/file-rag-wiki-design.md](../../docs/file-rag-wiki-design.md) and [SearchHost](../../packages/search-host/README.md).
- Current deployment keeps Meilisearch external and optional. The official deployment paths remain the source of deployment behavior.
- T001 traced the legacy config and metering in core, host AI runtime, file recognition, chunk indexing, RAG and MCP callers. The four deployment paths remain native, repository Compose, deployment bundle and standalone YAML.

## Constitution check

- `full` is required because this work crosses credentials, persisted settings, public or internal service contracts, AI authorization and deployment boundaries.
- The current administrator HTTP contract describes the existing subset. PR 1 adds the connection/model, service, legacy-preview and idempotent-import contracts. UI and rollout remain future work.
- The owner approved all eight T002 decisions, including the base-path and search-summary clarifications recorded in the spec.
- No editor package is changed. Doca owns routing, authorization, storage, transport, host chrome and usage policy.
- No generated verification output belongs in tracked files. Future runs use `artifacts/verification/114-token-hub-and-model-routing/`.

## Decisions and boundaries

### Catalog

Keep `ai_hub_catalog` read-only for the pinned models.dev snapshot and historical transition rows. Use `ai_hub_connections` for immutable destinations and `ai_hub_models` as the only writable model truth. Store provider family, source mode, protocol, canonical origin, base path, declared capabilities, status and credential reference without raw secrets. Store no raw secret in the catalog. Built-in presets provide defaults for direct vendors and standard gateway families. `models.dev` is an advisory metadata source with a pinned offline snapshot and explicit refresh.

### Gateway adapter

T007–T009 start from `c1a50734` (#332). This is a full host change to endpoint policy, administrator APIs and metered transport. Existing approved T002 storage, unbound behavior, provider settings and vector identity remain unchanged. No editor, plugin, schema, deployment path, UI or index cutover change is in scope.

- T007 (AC-003, AC-009) keeps origin trust separate from normalized inference prefixes. Require an exact additional operator-approved gateway base for a custom reverse proxy prefix. Reject administrative namespaces even when configured. Check the effective request method and destination, with no redirects.
- T008 (AC-003, AC-006) uses one gateway transport for the five gateway presets. Discovery is administrator initiated with an existing gateway entry or a transient endpoint and key. Only bounded model IDs leave the host. Discovery cannot choose capabilities, bind slots, import settings or issue private requests. Test both named tool-choice encodings and reject unsupported capabilities.
- T009 (AC-005, AC-010) exercises direct and gateway failures, timeouts, aborts, controlled retry and settlement. Limit transport retries to safe discovery reads. Keep existing host-managed retries separate from the provider transport. Check two host instances against shared PostgreSQL 17 and 18 for concurrent writes, revocation, consistent reads and idempotent usage facts.

Normalize a configured origin to one canonical origin and append only documented standard paths. When `DOCA_AI_HUB_ALLOWED_ORIGINS` is set, require an exact administrator allowlist grant. When it is absent, allow only an administrator-confirmed public, loopback or RFC1918 target after DNS A/AAAA validation, IP pinning and metadata/link-local rejection. Support model discovery, chat or Responses, embeddings and rerank only when the selected upstream declares the capability. Do not call provider dashboards or gateway-specific management endpoints. Do not ship a gateway process in Doca's image or official Compose files.

### Slot resolver

Resolve `chat`, `embedding`, `rerank`, `vision`, `image_generation` and `search_summary` independently. Each resolution returns a redacted model descriptor and a capability-specific client to the host runtime. The resolver checks revision, enabled state, capability, endpoint allowlist and model admission on every request. A failed health check never mutates a saved assignment.

### Usage and security

The host owns actor checks, resource ACLs, approval policy, cancellation, timeout, retry and usage settlement. Prompts, selected document text, file extracts and search passages leave Doca only after the existing caller has authorized that operation and the UI has shown the configured externalization notice. A gateway never supplies an authority token or usage total as trusted data.

### CPU profile selection

The first controlled smoke uses Profile A from the spec. The test harness records the endpoint model ID, probed embedding dimension, cold and warm latency, peak resident memory, concurrent request behavior and rerank timeout rate. Profile B is tested only after the same configured compatible model upstream or inference service contract is available and is compared on the same sanitized corpus. A profile change does not authorize a vector rebuild or persisted compatibility change.

### Vector compatibility

The `doca.embedding-fingerprint.v1` domain separates the canonical v3 identity from the original v2 digest. Hash the normalized source family, provider, origin, base path, protocol, upstream model, API version, dimension, normalization, input mode, chunk preprocessing and index schema. Store the 29-hex compact v3 prefix in the existing version field, the full identity in projected `space_id`, and the versioned content receipt in the existing chunk field. Reuse only on exact agreement. A v2 assignment continues to use its own digest. A mismatch requires explicit rebuild consent.

A unique active key, renewable lease and conditional state transitions coordinate hosts. The shared projection queue schedules work. Each operation gets a private SearchHost and Meilisearch provider so a live host's local tombstones cannot affect a restored source. During catch-up, fence new live index writers and wait for outstanding leases. Re-read canonical sources, discard vanished IDs, resend changed content and update metadata without regenerating unchanged vectors. Keep new receipts outside active chunks until publication.

Record durable ownership after private index creation. Validate staging and capture a digest of the prior physical inventory before sending swap intent. Persist the returned UID immediately. Use the exact task or unique physical pair in index-swap history as evidence. A matching count alone is insufficient. Compare the old and new manifests and verify actual vectors on the new alias. A failure before publication permits cleanup only of an owned stage. Uncertain outcomes keep both copies, suspend semantic queries and retry evidence collection. Preserve the old index after commit until explicit administrator cleanup. See the [HTTP contract](../../docs/ai-runtime-contract.md#embedding-replacement-and-recovery).

### PR 1 persistence and import contract

PR 1 declares five additive tables through `createCurrentStructure` and `schemaEvolution`. `ai_hub_connections` owns immutable origin, base path, protocol and encrypted credential reference. `ai_hub_models` owns mutable model metadata and is the only writable model truth. `ai_hub_services` owns web-search and web-fetch service references. `ai_hub_policies` owns six-slot and conversation policy data. `ai_hub_imports` records a redacted, digest-bound legacy import receipt. `ai_hub_catalog` remains read-only for models.dev snapshots and historical transition rows. No dual write is allowed.

Legacy `account_settings(id = "ai")` remains byte-for-byte preserved. Preview computes a source revision and digest without writing. Import requires an explicit administrator confirmation, validates every mapping and conflict, writes all approved records in one transaction, and returns the existing receipt for a repeated digest. Failed import leaves old JSON and active legacy routing intact.

Connection credentials are sealed against immutable connection identity, canonical origin, base path, protocol and credential schema version. Rotation creates a new credential row, probes it, then swaps it with CAS. Aliases, rates and context changes do not re-seal the credential. A key rotation never changes an embedding fingerprint or starts a rebuild.

PR 1 must reject DNS answers that include cloud metadata, link-local, private addresses outside explicitly permitted RFC1918 or loopback targets, IPv4-mapped IPv6 bypasses or mixed safe/unsafe answers. The request uses the validated IP set and rejects redirects and private management paths.

## Delivery phases

T010–T011 use the existing SearchHost version naming, rebuild callback and retention. Bind candidate dimensions and metered embedding calls to the pending operation, leaving the live slot untouched. A durable operation records both targets, fingerprints, configuration generation, slot revision, operator, lease, task identity and verification. Compare the staged inventory to current sources and finish pending updates before publishing. Persist intent before the remote swap and the task ID before polling. Reconcile uncertain outcomes without replay or deletion. Commit matching receipts and slot identity together. Verify retained-row upgrades and recovery on isolated SQLite and PostgreSQL 17/18 and exercise real Meilisearch.

1. **PR 1 · persistence and contract**. Define five tables, redacted DTOs, capability checks, connection/model ownership, legacy preview/import and destination security.
2. **PR 1 · routing preservation**. Resolve six slots while retaining legacy runtime fields and usage/ACL paths.
3. **PR 1 · gateway security**. Add four protocol contracts, DNS/IP pinning and controlled tests without private APIs.
4. **Existing T010–T011 lifecycle**. Preserve fingerprint and rebuild/alias workflows without changing index semantics in PR 1.
5. **PR 2 and PR 3**. Cut the UI once to two tabs, then deprecate old writes and complete deployment/model verification.

## Acceptance mapping

| Acceptance ID | Planned area | Verification |
| --- | --- | --- |
| AC-001–003 | Catalog, preset snapshot and gateway normalization | Unit tests plus controlled HTTP endpoint |
| AC-004–006 | Slot resolver and capability health checks | Per-slot tests and failure injection |
| AC-005, AC-009 | Host authorization, metering and externalization | Existing AI, search and RAG tests plus audit assertions |
| AC-007–008, AC-013–015 | Vector fingerprint and cutover | Identity and rotation, live swaps, cancellation, lost acknowledgments, retained index guards, database recovery and concurrent hosts |
| AC-010–011 | Revision coordination and deployment boundaries | Two-instance test and deployment documentation check |
| AC-012 | Release verification | SQLite, PostgreSQL 17/18, provider doubles and approved staging gateway |

## Validation and recovery

Before implementation, preserve existing credentials, settings, vectors and indexes. Validate on isolated copies. Back up databases, file storage, protected credential configuration and search indexes before any accepted conversion. If a provider or gateway is unavailable, retain the last valid assignment and use the existing caller-specific fallback. Never silently query incompatible embeddings or delete the old index during a failed rebuild.

## References

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Database evolution](../../docs/database-schema-evolution.md) · [Deployment](../../docs/deployment.md)

## Unified administrator follow-up (AC-016, AC-017)

Read the active batch ID from the existing digest-bound receipt and project configuration status without exposing saved secrets. The host owns this administrative read contract, product routing state and layout. There are no editor, schema, credential, import write, rollback or runtime policy changes. Scope the empty state to the connections card and reuse the connection dialog. Exercise localized warnings, reload and rollback in isolation before preview verification.

## Bounded legacy import and skill reads (AC-018)

The administrator approved best-effort import for the temporary old-settings entry point. Keep model inference validation and imported field defaults. AC-022 supersedes the original full-source digest used in AC-018. Validate individual candidates before writing, skip unsupported entries and expose only safe prompts for manual setup. An unreadable source must not block the rest of Hub or be overwritten by a skill save. Reuse the existing receipt and rollback path for successful entries. Keep transaction, encryption and permission failures fatal. Read the official skills and revision separately from model resolution for administrators, members and the assistant catalog. No new persisted formats, compatibility adapters, background imports or schema changes.

## Post-344 first guard batch

Full risk level covers host credential destinations, access control, API validation and stored import identity. No DDL, editor, deployment or plugin changes. First reproduce with synthetic settings, then test the actual routes, transaction outcomes, member model resolution and administrator dialogs. Retain existing authorization, encryption, billing, site settings and explicit import and cleanup consent. Check AC-019 through AC-022 against isolated stores. No live upstream or shared environment writes. Verify that a dedicated rerank model cannot be selected through a chat or image slot. The retired vendor form no longer assigns these roles.

### Approved receipt and runtime boundaries for AC-020–022

The administrator approved these rules for pre-344 and 344 settings and receipts. New import identity omits only the top-level officialSkills field. Recognize the exact historical whole-object digest, align an unambiguous matching receipt in the same transaction on skill edits, and never infer an unknown batch or duplicate it when the link cannot be established. Keep revision checks on confirmation. Do not rewrite the source on import or rollback. Recover only validated legacy values in memory for Hub routing, without inventing credentials or selecting a new vendor. Skip invalid historical image overrides and reject them on write. Preserve manual children, active dependencies, history, credentials and schema. Reimport reuses the original records, with imported models disabled until a new probe. Check the old and current representations in isolation. Failed writes roll back atomically. Keep receipts and data on application rollback and do not repeat imports using an older client.

## Second guard batch

Full SDD applies to the model verification column, administrator API and runtime grants. For the current generation the owner approved a nullable text column `ai_hub_models.verified_capabilities_json` in the target DDL and `schemaEvolution.newColumns`. Leave `capabilities_json` an array, preserve the unique connection/upstream index and existing rows. Only previously enabled NULL rows inherit their declared set. An explicit empty set grants nothing. Keep only previously verified and still-declared capabilities on edit. A restored or reimported model starts disabled with an empty verified set. Reactivate an archived matching upstream model in place with updated metadata and a new revision. Keep sessions, usage, audit and credentials intact.

Exercise isolated SQLite and PostgreSQL 17/18 prior rows, concurrent and repeated startup and lost-column rejection. Schema errors abort the transaction. Upgrade all hosts and web together. Retain backups of data, uploads, keys and indexes before any later rollout. Preserve subsequent writes before restoring matching older code and data. No rollout in this batch.

Use the existing administrator components and locale catalogs. Test configuration and permission boundaries with controlled transports, then inspect an isolated browser. Keep the current legacy preview, confirmed import, rollback and read-only fallback. Retirement is a separate future change.

The owner also approved an optional overrideFields list on built-in officialSkills items. Only explicitly marked name, description, content or formats replace the current manual. Unmarked fields follow the shipped defaults, including on old entries. Preserve enabled, custom skills, six built-ins and their four-manual order. Reset with an empty list, save with revision CAS and preserve the import identity. No changes to sessions or personal skill data. Keep matching configuration and code together if reverting.

## Third guard batch

Use an isolated pre-fix browser and disposable database to establish failures. Reuse existing validated configuration resolution, project non-secret policy defaults and service status in the administrator snapshot, and consume it in every policy form. Keep refresh and rebuild status independent. Resolve local image edits through the existing host routing and permission checks. Record test doubles separately from real providers.

The owner approved the first-write and service boundaries for sites with historical AI settings and sites already running the unified Hub. Keep personal preferences separate from explicitly granting additional Hub choices. First activation requires an administrator decision when member rights would change. Unbinding a web service preserves the current NULL inheritance semantics. Keep old JSON, history, encrypted credentials, policy structure and model grants in place. Reject revision conflicts in the existing transaction. Verify retained rows in isolated databases. Revert code and Web together while retaining subsequent writes. No schema migration or legacy retirement in this batch.

## Hub-only release

Remove the account-settings adapter at the source, then verify every consumer including jobs, files, web tools and retrieval. The old settings row also contains official and custom skills. Only the dedicated skill path may read or update this field, preserving all sibling data. Settings formerly inherited by an absent policy now use product defaults. Existing Hub catalog grants are separate from vendor JSON and retain their scoped identities. Old unbound search IDs are not authorization. Keep fingerprint and staging protections on reconfiguration.

Before an upgrade, back up the database, credentials, files and index, secure provider keys separately and drain pending work. Do not auto-import, translate IDs, rewrite existing job inputs or silently reroute a queued call. Restore the matched prior application and backup for rollback after isolating subsequent changes. Old binaries may reactivate their old configured providers.

The previous settings schema also contained display, history rounds, maximum
steps and memory alongside vendor/model choices, web services and skill data.
It had no site AI kill switch, quota, credit, ACL or global prompt field.
Upload controls use a different key. Without a policy the Hub uses alias display,
six rounds, twelve steps, memory subject to individual controls, no search
provider and built-in page fetching. Unavailable skill data cannot grant skills
or prevent an otherwise authorized chat.

Automatic file recognition uses the job's exact Hub vision grant on existing
file records. Skip a mismatched, absent or unscoped grant and preserve its ID
and description. Only a new explicit scan can select a new grant. For search,
a dormant embedding ID, vector version or chunk fingerprint is sufficient
to freeze the old projection. Use database keywords until authorized cutover.
No new persistence fields, schema generation, or migration scripts are needed.
The QA harness uses disposable Hub records and the installed Canvas package's
public model export to inspect test results. Editor behavior is unchanged.
