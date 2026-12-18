# Batch invitation implementation plan

**Spec**: [Batch collaborator invitations](spec.md)
**Date**: 2026-12-18

## Design

Add a batch option to the existing host permission dialog. Reuse directory search and the resource's permitted role list. Keep selections during search and use a labeled result per recipient.

Validate the submitted revision in the resource transaction. Use current directory resolution and existing ACL and invitation policy checks. The shared invitation writer processes only eligible selected people. Expected recipient rejections are reported in the result. Unexpected failures roll back the transaction. Return per-person status for granted, invited, already authorized, pending and unavailable people.

| Acceptance ID | Implementation | Verification |
| --- | --- | --- |
| AC-001 | Host permission dialog and i18n catalogs | Browser checks for selection, roles and results |
| AC-002 | Access management, invitation writer and HTTP route | Isolated route cases for invite and direct modes, association and authorization |
| AC-003 | Resource transaction and events | Stale revision, repeat submission, notification and retained record checks |

## Evidence and recovery

Put generated evidence under `artifacts/verification/discussions-238-256/`. Existing rows and the existing single-recipient contract require no changes to deploy this endpoint.
