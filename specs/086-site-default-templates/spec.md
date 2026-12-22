# Site defaults for new documents

**Level**: full
**Status**: implemented
**Created**: 2026-12-22
**Decision**: Site administrator defaults and the storage, access and rollback rules below were explicitly approved by the requester before implementation on 2026-12-22.

## Scope

Give Web administrators one default each for rich text, spreadsheets and presentations. Use the existing template provider contract and document creation flow. Exclude Office conversion, template hosting, mandatory policies, native clients, imports, copies, automation and AI.

## Acceptance

- **AC-001**: Administrators can select, replace and clear one versioned reference per format. Reject mismatched formats, templates with parameters and stale writes. Audit successful writes.
- **AC-002**: Choosing a configured type creates in the intended destination with the pinned template. Keep blank and other template choices available. Unconfigured types and imports retain their flow.
- **AC-003**: Access is evaluated as the creator. Unavailable, changed or inaccessible templates prompt a new choice without disclosing private metadata or automatically creating a blank document.
- **AC-004**: No initialization write or migration. Defaults survive restart. Clearing restores the original flow without editing documents. Verify retained data and rollback in isolation.

## Compatibility decision

The approved 0.3.31–0.3.33 baseline has no site defaults. Use one dedicated account_settings record containing only provider, ID and pinned revision per configured format. Absence means unconfigured. Reject malformed records. Preserve previous documents, settings, plugins and the unused document_templates table. No legacy templateId reader, SDK changes or conversion. Back up before downgrade and retain the record for re-upgrade. See [plan](plan.md) and [validation](validation.md).
