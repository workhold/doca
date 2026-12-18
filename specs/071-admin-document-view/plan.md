# Administrator document viewing implementation plan

**Spec**: [Administrator document viewing](spec.md)
**Date**: 2026-12-18

## Design

Add a Resource viewing tab under Permissions and visibility. Use server-side title search and cursor pagination. Navigate into a knowledge base and its nested pages. Use the native read-only previews with administrator-scoped URLs for document attachments.

Administration endpoints verify the current active administrator and exclude trash, knowledge books and arbitrary files. Load document state through the existing read routines inside a consistent transaction. Audit each successful access decision before returning a body or streaming an attachment. The ordinary workspace and document routes keep their current authorization.

| Acceptance ID | Implementation | Verification |
| --- | --- | --- |
| AC-001 | Admin search, directory and format previews | Browser and isolated format checks |
| AC-002 | Admin routes and ownership-bound attachment lookup | Role revocation, scoped assets, cache and deleted-resource checks |
| AC-003 | Existing security audit and read-only restoration | Audit, ACL, and state isolation checks |
| AC-004 | Personal documents tab and server-side library scope | Verify standalone and library title results independently |

## Evidence and recovery

Put generated evidence under `artifacts/verification/discussions-238-256/`. The new endpoints record access in the current security audit. No restoration, upgrade or data migration is part of enabling the tab.
