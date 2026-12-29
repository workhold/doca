# Tasks: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md) · [Plan](plan.md) · [Validation](validation.md)

#332 covers T003–T006. #333 covers T007–T009. #334 covers T010–T011. T012–T014 cover the Web controls, local verification matrix and operator documentation. T004C remains a conditional CPU comparison outside this delivery.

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
- [x] T005 Add host-owned slot resolution for chat, embedding, rerank, vision and search summaries. Preserve existing caller authorization and usage paths. AC-004, AC-005.
- [x] T006 Add administrator diagnostics and capability-specific health checks with redacted output. AC-002, AC-006.

## Standard gateways

- [x] T007 Implement canonical origin normalization and administrator allowlists for standard gateway endpoints. AC-003, AC-009.
- [x] T008 Implement controlled discovery, chat or Responses, embeddings and declared rerank protocol adapters. Reject private management API calls and unsupported capabilities. AC-003, AC-006.
- [x] T009 Add failure, timeout, cancellation, retry, audit and usage tests for direct and gateway calls across two host instances. AC-005, AC-010.

## Embedding compatibility and rollout

- [x] T010 Implement the approved canonical fingerprint and isolated recognition of historical spaces. AC-007, AC-008, AC-013.
- [x] T011 Implement journaled rebuild, catch-up, validation, atomic alias cutover, recovery and guarded cleanup. AC-007, AC-008, AC-010, AC-014, AC-015.
- [x] T012 Add administrator UI, externalization notices and slot revision conflict handling. AC-004, AC-009, AC-010, AC-016, AC-017.
- [x] T013 Validate SQLite, PostgreSQL 17/18, direct providers, controlled gateways, Meilisearch and supported deployment paths. Record versions and limitations. AC-011, AC-012, AC-018.
- [x] T014 Update release and deployment documentation only after the supported behavior is implemented and verified. AC-011, AC-012, AC-018.

## References

[Doca SDD workflow](../../docs/sdd.md)
