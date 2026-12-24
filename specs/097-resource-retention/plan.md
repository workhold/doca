# Implementation plan

**Spec**: [Resource retention and administrator search](spec.md)

## Summary

Start from edba3198 and the existing resource commands, transactional authorization and administrative route. Full scope includes persistent state and active administrator checks. Follow the current DDL and schema reconciler, permission contract and host i18n rules.

## Acceptance mapping

| ID | Change | Verification |
| --- | --- | --- |
| AC-001 | Replace erasure in core resource commands after agreement. Keep explicit IDs and versions. | Trash, cloud, Markdown, history and book tests |
| AC-002 | Enforce state in authorization, list, preview, batch restoration and file access. Recheck administrator in transactions. | Negative authorization, partial subtree, recovery and audit tests |
| AC-003 | Parameterized owner and title patterns, half-open UTC bounds, whitelisted sort fields, ID tiebreaker and fingerprint in admin-document-view.ts | Route filters, pagination, invalid queries |
| AC-004 | Web filters, local calendar bounds, responsive metadata and translated dialogs | Isolated browser smoke and catalog tests |
| AC-005 | Latest DDL, Kysely type, declared addition and current documentation after agreement | SQLite and PostgreSQL 17/18 reconciliation |

## Validation and recovery

Use synthetic users and documents only. Keep logs in artifacts/verification/resource-retention. Preserve unrelated local edits. See spec for compatibility gate and recovery.
