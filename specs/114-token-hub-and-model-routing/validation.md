# Validation: Doca AI Hub and model routing

**Spec**: [SDD 114](spec.md)
**Result**: pending

## Scope

Documentation-only planning on Doca `ce7ec0fc`, 2026-12-28. No source code, database structure, credentials, index or deployment was changed. Future evidence belongs under `artifacts/verification/114-token-hub-and-model-routing/`.

## CPU profile smoke record

Profile A is the active test choice. Profile B is a documented comparison only. No model has been enabled by this document. The configured compatible model upstream or inference service must first return the profile IDs and pass protocol probes. Raw measurements belong under `artifacts/verification/114-token-hub-and-model-routing/`.

## Acceptance results

| Acceptance ID | Planned evidence | Result and limits |
| --- | --- | --- |
| AC-001–003 | Catalog DTO, preset snapshot and gateway allowlist tests | Pending implementation |
| AC-004–006 | Five slot tests, protocol health checks and redacted diagnostics | Pending implementation |
| AC-005, AC-009 | Host ACL, usage, cancellation and externalization tests | Pending implementation |
| AC-007–008 | Embedding fingerprint, rebuild, alias cutover and rollback on retained indexes | Pending compatibility agreement and implementation |
| AC-010–011 | Two-instance revision test and deployment-path review | Pending implementation |
| AC-012 | SQLite, PostgreSQL 17/18 and controlled provider verification | Pending implementation |

## Evidence and exclusions

No provider, gateway, Meilisearch instance, model or production deployment was exercised in this documentation phase. Existing Doca behavior must not be inferred from this proposal. A fake gateway can prove protocol handling only. A real provider or gateway staging run is required before any rollout claim.

## Contracts and compatibility

The [AI runtime contract](../../docs/ai-runtime-contract.md), [deployment guide](../../docs/deployment.md), [plugin SDK contract](../../docs/plugin-sdk-contract.md) and [file/RAG design](../../docs/file-rag-wiki-design.md) remain authoritative. Compatibility approval for persisted model settings, credential references and embedding indexes is separate and still pending.

## Process observation

Investigation effort and documentation maintenance cost were not measured for this planning-only change. The implementation PR should record review omissions, rework and validation duration as required by the SDD workflow.
