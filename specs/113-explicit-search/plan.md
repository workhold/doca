# Implementation Plan: Explicit search filters

**Spec**: [spec.md](./spec.md)

## Summary

Remove hidden query transformations before either database or hybrid retrieval. Continue to pass the whole query into the independent RAG path. Keep visible source labels tied to the response.

## Technical Context

Doca 0.3.39, main 82269090. Fastify, Kysely, React, Expo, MCP and SearchHost. Only test isolated synthetic content.

## Constitution Check

The product owner approved additive interface compatibility, preserving current data and authorization. No editor or schema change. Record evidence separately from deployment.

## Decisions and boundaries

Use explicit type tabs and format fields, raw query text and current ranking. Reuse server readiness without exposing admin settings. Update assistant and MCP schemas together. Keep semantic fallbacks distinguishable from missing results.

Keep the 100-document ranking window stable. Apply any offset within a page after title and coverage boosts. A cursor already locates the next page. When an assistant asks for a file group, apply the shared MIME policy before the 1,000-file limit. Search named folders within an explicit parent in ordered pages so a literal Unicode name can match beyond the first 300 rows.

## Acceptance mapping

| ID | Change | Check |
| --- | --- | --- |
| AC-001 | Discovery and search routes | Positive, negative, case, filters and title regressions |
| AC-002 | AI tools, schemas and database page selection | ACL, combined filters, group before limit, offsets and cursor tests |
| AC-003 | Search and files APIs | Disabled, ready, error, empty and fallback |
| AC-004 | Web, App, i18n | Search UI, narrow layout, types and catalogs |
| AC-005 | Five paths | Same fixtures with explicit source scopes, live provider and keyword fallback |

## Validation and recovery

Run targeted tests before full checks. Use isolated SQLite and loopback Meilisearch. Keep evidence under artifacts/verification/113-search. Revert matching client and server builds without data changes.
