# Feature Specification: Explicit search filters and truthful retrieval status

**Level**: full
**Status**: verified
**Created**: 2026-12-28
**Decision**: The owner confirmed the reviewed search design after SDD 112 and explicitly requested preserving existing interfaces, replacing PR #320 with this change and carrying its tests forward. Public tool inputs and HTTP responses require full review.

## Scope

Doca owns the search controls, query text, filters, access checks and MCP routing. The Web and App search pages call Doca search APIs and expose no editor commands. No editor, database, saved settings, search engine, assistant runtime, new switch, LLM intent recognition or deployment changes. Preserve existing opt-in RAG and summary boundaries.

## User Scenarios & Testing

An author typing a title gets the same text sent to the selected sources. A client can constrain search by explicit fields. Users can distinguish keyword results from semantic matches even if one source failed. Reproduce issue #319 with synthetic Markdown and separate file fixtures.

## Acceptance

- **AC-001**: Preserve trimmed query text including file-like terms, prefixes and repeated letters. Only explicit controls constrain sources and formats. Preserve title weighting, authorized attachments and hard filters.
- **AC-002**: Assistant and MCP share validated, composable optional document and file filters with existing scopes and permissions. Apply file group before the candidate limit. Honor the existing document offset on database fallback after filtering, keeping cursor-based pagination intact. No tool redirection or automatic RAG grant.
- **AC-003**: Expose user-safe readiness and actual search mode, including empty results. Keep document 503 and file keyword fallback. Distinguish partial failure from no matches.
- **AC-004**: Keyword and semantic controls, summary separation and honest fallback messages work on Web, narrow Web and App. Translate product copy and current contracts.
- **AC-005**: Port PR #320 regressions and check document search, file search, knowledge_search, RAG retrieval and rag_retrieve with the same examples, database fallback and real Meilisearch where supported.

## Architecture and contracts

See [API](../../docs/api.md), [MCP](../../docs/mcp.md), [language rules](../../docs/i18n.md) and [SDD 112](../112-meilisearch-search-and-light-rag/spec.md). Keep keyword/ai request names, independent filters, live permissions and server-authoritative ranking. No changes to RAG query scope.

## Compatibility decision

The owner explicitly confirmed the reviewed 0.3.39 search proposal and existing-interface compatibility. Keep old requests, tool names, result items and response shapes, including the knowledge_search intent object with literal topic and neutral defaults. Add optional filter fields, authenticated status and actual file mode/optional notice. Existing callers can ignore additions. New clients cannot infer mode from a missing field. Retain usable requests with an older server without status, withhold unknown labels. Ship Web and server together and restore the previous pair on rollback. No stored state conversion, no new privileges. Test old requests, missing metadata and explicit filter intersections.
