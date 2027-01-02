# Tasks: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md) · [Plan](plan.md) · [Validation](validation.md)

The unified backend (#337), two-tab UI (#339) and HTTP cutover (#342) shipped to main before the follow-ups. The four-tab proposal in #335 is superseded. Use the latest batch in [validation.md](validation.md) for test scope. A checked task records completed work at the stated revision. It does not imply a release or live provider acceptance.

## Preparation and contracts

- [x] T001 Re-read current AI model configuration, usage ledger, search/RAG callers, plugin contract and deployment paths on the implementation baseline. Record actual exports and ownership. AC-001, AC-005, AC-011.
- [x] T002 Obtain separate compatibility agreement for persisted catalog fields, credential references, vector fingerprints, index rebuild and rollback before changing any stored data. AC-007, AC-008.
- [x] T003 Define redacted catalog, capability, slot and gateway DTOs and update authoritative contracts in the same implementation PR. AC-001, AC-003, AC-004.

## CPU profile smoke

- [x] T004A Verify the configured compatible model upstream or inference service exposes the Profile A model IDs and standard `/embeddings` and `/rerank` responses. Record the actual embedding dimension and reject unknown IDs. AC-003, AC-004, AC-006. Local Infinity Python v2 probes are recorded in `validation.md`; this does not activate a Doca provider.
- [x] T004B Run Profile A on the sanitized corpus and record cold/warm latency, peak resident memory, concurrency and rerank timeout rate. AC-005, AC-006, AC-009. The isolated CPU measurements and their operating limits are recorded in `validation.md`.
- [ ] T004C Compare Profile B on the same corpus only after the configured compatible model upstream or inference service exposes both models. Keep it disabled in the test site unless its measured budget is accepted. AC-004, AC-007, AC-008.

## Catalog and direct routing

- [x] T004 Add built-in provider presets and a pinned offline `models.dev` metadata snapshot with explicit refresh and stale-snapshot behavior. AC-001, AC-002.
- [x] T005 Add host-owned slot resolution for chat, embedding, rerank, vision, image generation and search summaries. Preserve existing caller authorization and usage paths. AC-004, AC-005.
- [x] T006 Add administrator diagnostics and capability-specific health checks with redacted output. AC-002, AC-006.

## Standard gateways

- [x] T007 Implement canonical origin normalization and administrator allowlists for standard gateway endpoints. AC-003, AC-009.
- [x] T008 Implement controlled discovery, chat or Responses, embeddings and declared rerank protocol adapters. Reject private management API calls and unsupported capabilities. AC-003, AC-006.
- [x] T009 Add failure, timeout, cancellation, retry, audit and usage tests for direct and gateway calls across two host instances. AC-005, AC-010.

## Embedding compatibility and rollout

- [x] T010 Implement the approved canonical fingerprint and isolated recognition of historical spaces. AC-007, AC-008, AC-013.
- [x] T011 Implement journaled rebuild, catch-up, validation, atomic alias cutover, recovery and guarded cleanup. AC-007, AC-008, AC-010, AC-014, AC-015.
- [x] T012 Add administrator UI, externalization notices and slot revision conflict handling. AC-004, AC-009, AC-010. PR 2 delivers the two-tab Hub and Official Skills surface, six slots, redacted connection/model/service controls, rebuild cancellation and retained-index cleanup.
- [x] T013 Validate SQLite, PostgreSQL 17/18, direct providers, controlled gateways, Meilisearch and supported deployment paths. Record versions and limitations. AC-011, AC-012. PR 1 matrices remain authoritative because PR 2 changes only the administrator UI and documentation.
- [x] T014 Update release and deployment documentation only after the supported behavior is implemented and verified. AC-011, AC-012. Eight deployment editions and the pending release notes now describe the approved six-slot architecture and external-service boundaries.

## PR 1 · backend and persistence

- [x] T015 Update SDD and authoritative AI/database contracts with the approved eight compatibility decisions and the three-PR boundary. AC-001, AC-003, AC-008, AC-011.
- [x] T016 Add `ai_hub_connections`, `ai_hub_models`, `ai_hub_services`, `ai_hub_policies` and `ai_hub_imports` to the current DDL and schema reconciler. Keep `ai_hub_catalog` read-only and preserve all legacy rows. The catalog write route was retired in #342. AC-001, AC-008.
- [x] T017 Implement Connection → Models DTOs and ownership. Enforce immutable origin/base path/protocol, model-level CAS edits, soft archive and reference protection for slots, member preferences, sessions, jobs, calls, image overrides and rebuilds. The create, metadata PATCH, slot CAS and archive paths are implemented. AC-001, AC-004, AC-010.
- [x] T018 Implement connection credential rotation with host encryption, immutable identity binding, probe-before-CAS replacement and delayed old-credential cleanup. Do not migrate or dual-write `vendors[].apiKey`; rotation does not alter embedding fingerprints. AC-001, AC-005, AC-007.
- [x] T019 Add the six-slot policy and service contracts. Preserve image generate/reference/edit overrides, search_summary fallback, existing web-search/web-fetch ACLs, usage and cancellation. The runtime and HTTP cutover landed in #342. AC-004, AC-005, AC-009.
- [x] T020 Enforce protocol and capability matrix for OpenAI compatible, OpenAI Responses, Anthropic compatible and Gemini compatible. Protocol detection and `/models` remain candidates only; each model requires a capability-specific probe. AC-003, AC-006.
- [x] T021 Complete destination security. When allowlist is absent, permit only administrator-confirmed public, loopback and RFC1918 targets after full DNS A/AAAA inspection and IP pinning. Reject metadata/link-local, IPv4-mapped bypasses, rebinding, redirects and private management paths. AC-003, AC-009.
- [x] T022 Add redacted legacy `account_settings(id="ai")` preview, digest-bound idempotent import, explicit confirmation, transaction rollback and import receipts. Preserve old JSON and legacy routing until activation. AC-008, AC-010.
- [x] T023 Add isolated SQLite and PostgreSQL 17/18 schema, concurrency, security and import tests with retained old rows, rejected unsafe DNS answers, failed imports and repeated startup. See the retained PR 1 evidence, the AC-023 upgrade matrix and the current branch rerun. AC-003, AC-008, AC-010, AC-012.
- [x] T024 Run PR 1 checks and record actual versions, test commands, limitations and non-deployment status in validation.md. Keep the original local failures separate from subsequent reruns. AC-012.

- [x] T025 Display the active digest-bound rollback action and localized import guidance across refreshes. AC-016.
- [x] T026 Keep the four Hub sections available without connections and verify slot guidance, independent controls and responsive layouts. AC-017.

## References

[Doca SDD workflow](../../docs/sdd.md)
- [x] T027 Isolate official skill reads from model validation and verify partial, empty and rejected imports with localized manual setup guidance. AC-018.

## Post-344 first guard batch

- [x] T028 Reset connection drafts and require explicit index cleanup confirmation. AC-019.
- [x] T029 Isolate malformed legacy runtime configuration and resolve authorized selectable chat models. AC-020.
- [x] T030 Validate image and service references, protect parent connections and verify repeat rollback and restore. AC-021.
- [x] T031 Separate import identity from official skills and verify historical batch handling. AC-022.

## Second guard batch

- [x] T032 Implement verified capability storage, archive restoration, guarded edits and runtime admission. AC-023.
- [x] T033 Complete the six slot, connection, discovery, probe and retry flows. AC-024.
- [x] T034 Separate service selection and conversation defaults. Isolate legacy preview and confirm rollback. AC-025.
- [x] T035 Deliver peer administration tabs, skill editing, translations and responsive checks. AC-026.
- [x] T036 Verify isolated upgrades, runtime, UI, build and documentation. AC-023–026.

## Third guard batch

- [x] T037 Reproduce and align policy initialization across all three writers and test member authorization and conflicts. AC-027.
- [x] T038 Show effective and fallback service states without returning secrets. AC-028.
- [x] T039 Exercise and align saved local edit preparation and validation with ordinary image routing. AC-029.
- [x] T040 Isolate rebuild history loading, retry and recovery. AC-030.
- [x] T041 Run isolated matrices, browser and local checks, reconcile earlier evidence and update current contracts. AC-027–030.

## Hub-only release

- [x] T042 Retire the JSON configuration reader, implicit runtime callers and old admin surface. AC-031, AC-032.
- [x] T043 Preserve skill revisions and data, test Hub-only routing and unbound retrieval. AC-032, AC-033.
- [x] T044 Update localized setup guidance, contracts and release notes. Record validation. AC-034.
