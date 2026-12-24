# Restore a document and compare with current content

**Level**: full
**Status**: verified
**Created**: 2026-12-24
**Decision**: Address the reported Web restore failure and add confirmation and current comparison. The change touches collaborative restore and adds an authorized read endpoint.

## Scope

Doca 0.3.35 Web history and the host history service. Slate 0.4.42 rejects ordinary reconciliation of table axes. Keep the current restore permissions, format limits, sequence check, pre-restore recovery point and live session. The user also requested a release after the fix. Prepare Doca 0.3.36 using the existing tag and image workflows. No native UI, retention, schema, SDK or protocol changes.

## Acceptance

- **AC-001**: Restore changed rich-text tables as one committed update in the same epoch, retaining original IDs, content and a recovery point. Stale or unauthorized restores cannot commit.
- **AC-002**: Show an anchored confirmation for a supported restore. Cancel sends no request. Confirmation sends one request with the preview sequence. A failure leaves the preview open with a single error.
- **AC-003**: Select one snapshot, even the only one, to compare with current committed content. Label the current side. Support all five formats, retain two-snapshot comparison and avoid writes or stale results.
- **AC-004**: Require history access for current reads. Document the endpoint and behavior, localize controls in all eight catalogs and verify with isolated data.
- **AC-005**: Align application, desktop, Compose and release documentation versions. Verify the release candidate before tagging and track publication separately.

## Contracts and compatibility

See [plan](plan.md), [document behavior](../../docs/document-experience.md#history-and-restore), [API](../../docs/api.md) and [collaboration](../../docs/collaboration-sdk-contract.md). No compatibility decision is introduced. Use existing exact schema readers, archive verification and native commands. Leave recovery metadata checks, stored formats, checkpoints and old-format policies unchanged.
