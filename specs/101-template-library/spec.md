# Built-in template library

**Level**: full
**Status**: implemented
**Created**: 2026-12-25
**Decision**: Requested working first version. The user separately approved two empty tables in the current schema generation, unchanged retired storage and existing document creation, with isolated validation and preservation on recovery.

## Scope

Doca 0.3.37 Web, server, native template providers and database. The change affects persistence and authorization. Independent official release publishing, remote updates, native client UI, uploaded media duplication and uninstalling knowledge books are outside this iteration. Only hide its Web navigation item.

## Acceptance

- **AC-001**: The first blank card has one centered plus, a keyboard-accessible label and no visible text. Keep existing document destination and provider selection.
- **AC-002**: The top-right library and admin management distinguish five native types independently of category or source. Personal cards support preview, use, edit, removal and submission. Native creation stays locked to the selected type.
- **AC-003**: Saving from More snapshots authorized saved content privately. Review uses a frozen copy. Only admin can publish, reject with reason, import system drafts or take down. Stale mutations and unauthorized access fail.
- **AC-004**: New tables start empty. Retain the old table, data, retired endpoints and external providers unchanged. Validate on isolated SQLite and PostgreSQL 17/18.

## Architecture and contracts

Doca owns App, DocumentMore, ResourceBrowser, document creation and template policy. Existing TemplateSurface and createPublicDocumentReads.readSnapshot handle content via Slate 0.4.44 getValue, Markdown 0.4.10 getMarkdownText, Sheet 0.2.25 projectExlsxWorkbook, Canvas 0.5.26 CanvasModel.getValue and Slides 0.3.0-alpha.9 readDocument. Reuse those host services and assertTemplateContent. No editor package, toolbar, codec, ACK or SDK modification. See docs/creation-resources.md and docs/database-schema-evolution.md.

## Compatibility decision

User approved same-generation additive schemaEvolution for local templates and submissions. Do not access or convert document_templates, accept templateId, reinstate retired APIs or rewrite existing records. Back up before upgrading. Failure rolls back in transaction. Stop writes and preserve new rows before separate downgrade review.
