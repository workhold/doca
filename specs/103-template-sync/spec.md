# Versioned template updates and template authoring

**Level**: full
**Status**: implemented
**Created**: 2026-12-26
**Decision**: The administrator approved the v2-only import and export boundary and the same-generation additive upgrade from 0.3.38. This affects storage, authorization and the public pack contract.

## Scope

The official pack is released independently. The Doca server, Web administration, database and documentation remain local for validation. User documents and native clients are outside this change.

## Acceptance

- **AC-001**: Each template has an immutable UUID and a positive edition in a v2 pack. Reject v1, duplicate IDs, invalid content and format changes. Leave v1.0.0 downloadable for 0.3.38.
- **AC-002**: Administrator uploads and verified downloads use one transaction. New items become drafts. Preserve the local ID, owner and publication state on upgrades, skip older or equal editions, and protect local changes with revision-bound confirmation. Never modify personal templates, submissions or existing documents.
- **AC-003**: Check official release metadata periodically after installation and on administrator request. Show initial download, update and failure states. Never auto-apply.
- **AC-004**: Add empty mapping and check tables without backfill. Allow explicit one-time administrator association of an unmapped system row. Never infer identity by name. Test retained data, concurrency, rejection and recovery on SQLite and PostgreSQL 17/18.
- **AC-005**: Template creation and editing use the document editors and toolbars. Keep template data local until explicit save and retain the self-contained content rule.

## Ownership

Doca owns template-surfaces.tsx and document editor bindings. DocumentEditor supplies EditorToolbar through Slate 0.4.44 onReady, commands and getValue. MarkdownDocument uses Markdown 0.4.10 CollaborativeMarkdownEditor and Toolbar where templates used a textarea. SpreadsheetEditor 0.2.25 exposes two-row layout. CanvasEditor 0.5.26 and PresentationWorkspace 0.3.0-alpha.9 already provide their native tools in embedded mode. Share these host settings without changing package commands, codecs, realtime, asset policy or user documents. workhold/doca-templates owns IDs, editions and release assets.

See [resources](../../docs/creation-resources.md) and [upgrade contract](../../docs/database-schema-evolution.md).
