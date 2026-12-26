# Language-specific template libraries

**Level**: full
**Status**: implemented
**Created**: 2026-12-26
**Decision**: The user approved independent releases for each of Doca's eight languages, the retained v2 payload, and a nullable source language in this schema generation. Only template releases may be published. Host changes stay local. This affects storage and the download contract.

## Scope

Extend [103](../103-template-sync/spec.md). The template repository owns localized examples, persistent UUIDs, validation and releases. Doca owns selection, server fetch, verification and storage in its admin workflow. No editor model, plugin API, language catalog ownership or collaboration changes. Follow [resources](../../docs/creation-resources.md), [i18n](../../docs/i18n.md) and [schema](../../docs/database-schema-evolution.md).

## Acceptance

- **AC-001**: Ship five editable examples per locale under templates/locale/format. Enforce worldwide UUID uniqueness and immutable format and locale. Preserve simplified Chinese UUIDs, filenames and native payloads.
- **AC-002**: A language selection initially matches the UI locale. Independent version tags and checksums allow each language to update separately. The server only downloads matching official assets and monitors installed languages.
- **AC-003**: Use identical UUID and edition rules for uploads and downloads. Reject mismatched known languages and keep languages side by side. Bind overwrite confirmation to language. Preserve publication, user edits and document independence.
- **AC-004**: Add nullable template_sources.locale without backfill. Preserve the previous official cache and historical rows. Resolve known old IDs from a manifest without assigning unknown rows a language. Reject v1 on the new host, keep v1.0.0 for 0.3.38. Test isolated SQLite and PostgreSQL 17/18.

## Release scope

The subsequent user request to publish Doca supersedes the local-only delivery limit in 103 and 104. Ship both changes in Doca 0.3.39 through the existing GitHub, desktop, Linux and Docker Hub workflows. Keep the published editor versions and approved storage decisions unchanged.

- **AC-005**: Verify release metadata, upgrade instructions, checks and distribution assets for Doca 0.3.39. Keep the template libraries on their independent tags.
