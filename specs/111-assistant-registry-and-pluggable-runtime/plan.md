# Implementation Plan: Assistant registry and pluggable runtime

**Spec**: [SDD 111](spec.md)
**Date**: 2026-12-28

## Summary

PR A is the implemented Mastra host lifecycle baseline. The former hosted Codex plan is superseded. Future PR B adds a controlled external assistant runtime and application-store plugin contract. PR C adds administrator-only installation, team selection, durable binding and rollback after the compatibility decision is approved.

```text
administrator -> app-store manifest -> trust/readiness -> team default
new chat -> immutable runtime binding -> host scheduler
          -> Mastra or ExternalAssistantRuntime
          -> host ACL/tool gateway -> citation validation -> delivery
member's personal agent -> standard MCP grants -> independent MCP job
```

## Technical context and constitution check

The current internal contract is implemented in `packages/ai-runtime` and the Mastra adapter. The host owns composition in `apps/server/src/plugins/composition.ts`, execution authority, tool policy, usage and delivery. The plugin SDK is a trusted server-process boundary and is not a sandbox. A future assistant package therefore needs explicit trust, endpoint, package, update, rollback and isolation rules.

This is `full` because it crosses authentication and authorization, external credentials, public or internal runtime contracts, persisted routing and deployment boundaries. No code, schema or package is changed by this documentation revision. Compatibility approval remains separate.

## PR A · Retained baseline

Keep the existing registry, Mastra adapter, scheduler, host pause operations, MCP separation, memory projection, usage settlement, delivery idempotence and browser restrictions. Re-run its current tests when later slices are implemented. Do not remove current exports or claim that a future external runtime is already available.

## PR B · ExternalAssistantRuntime and store plugin contract

1. Define a manifest with immutable package identity, contract range, capabilities, endpoint declaration, tool namespaces, model slots, deployment mode, readiness requirements and data-externalization text.
2. Define a standard single-turn stream with request metadata, progress or text deltas, host-approved tool requests, cited references, terminal result, bounded error and cancellation events.
3. Add a host adapter that validates manifest and endpoint policy, obtains short-lived Token Hub credentials when needed, translates stream events and fences late callbacks.
4. Reuse host handlers for `knowledge_search`, `file_search`, `rag_retrieve`, `document_outline` and `document_read`. Recheck ACL and content hash at read and delivery time.
5. Test a controlled external endpoint and an optional approved staging assistant. A protocol double proves adapter behavior only and cannot establish deployment readiness.

## PR C · Administrator team selection and recovery

1. Add application-store install, enable, disable, readiness, select, switch-back and emergency-stop operations for site administrators only. Filter assistant entries from member stores.
2. Persist one server-owned assistant binding per ordinary session and job after the compatibility agreement. Keep MCP, browser and restricted entry policies separate.
3. Coordinate revisioned policy across instances and fence disabled generations before cancellation, wake, retry, inference, tool calls and final delivery.
4. Add member notices, stale-draft handling, audit records and rollback. Never silently reroute existing sessions.
5. Verify retained data on isolated SQLite and PostgreSQL 17/18, repeated and concurrent startup, old clients, two workers, cancellation, revocation and restore.

## Acceptance mapping

| Acceptance | Planned change | Verification |
| --- | --- | --- |
| AC-001 | Retain PR A | Existing runtime, delivery and MCP suites |
| AC-002–004 | Manifest, trust and readiness | Package fixtures, allowlist and failure tests |
| AC-005–007 | Host gateway and stream | Tool ACL, stream, cancellation and revocation tests |
| AC-008 | Host usage | Ledger and retry tests with controlled endpoint |
| AC-009–011 | Binding and team policy | Two-instance, stale client and recovery tests |
| AC-012 | Store filtering and MCP boundary | Web and API authorization tests |

## Validation and recovery

Do not begin schema or credential changes before the separate compatibility decision. Back up databases, plugin archives, file storage, protected configuration and any runtime state before an approved rollout. On readiness or activation failure retain the previous assistant. On disable or endpoint loss fence the affected generation and preserve history. Never let an older worker consume a job carrying an unsupported binding.

## References

[Doca SDD workflow](../../docs/sdd.md) · [AI runtime contract](../../docs/ai-runtime-contract.md) · [Plugin development](../../docs/plugin-development.md) · [Database evolution](../../docs/database-schema-evolution.md)
