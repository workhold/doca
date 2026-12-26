# Enterprise Office template import

**Level**: full
**Status**: implemented
**Created**: 2026-12-22
**Decision**: The requester approved the independent 0.3.33 CLI, plugin 0.1.6, conversion, preservation and withdrawal policy before implementation on 2026-12-22. Web administration and explicit default selection were requested as a follow-up.

## Scope

Publish selected local Office templates to the official resource plugin's system library. Use a server command or Kubernetes Job, with the normal administrator boundary. Add a Web administrator workflow with an explicit file choice, private preview, compatibility review and confirmed publication. Keep ordinary document uploads, the editor protocol and plugin SDK unchanged.

## Acceptance

- **AC-001**: Preflight a read-only input directory without credentials or writes to the site. Accept DOCX, XLSX and PPTX, reject encrypted, legacy, macro-enabled and unsupported inputs. Bind explicit publication to reviewed inputs.
- **AC-002**: Produce native editable content and covers with conversion warnings. Preserve supported images as materials. Resolve explicit PPTX layout coordinates and inherited pictures where possible. Report unsupported fidelity.
- **AC-003**: Authenticate as administrator and create only. Check existing system titles and issue CLI receipts including partial progress. Never publish private files, fetch external images or silently replace templates.
- **AC-004**: Verify member creation and withdrawal in isolation. Preserve original files, existing documents, prior resources, plugin storage, SDK and unrelated site settings.
- **AC-005**: Administrators can preview all three formats in read-only mode, including supported images, and inspect warnings before publication. Reject unprivileged uploads. Preview and cancellation create no plugin records or documents.
- **AC-006**: Publish only on confirmation. Offer an unchecked default action when the separate site defaults endpoint is available. Use the reviewed revision. Handle absence, stale writes and partial failure without a second publish.

## Compatibility decision

Use only the current [creation resources contract](../../docs/creation-resources.md) and the installed plugin's HTTP API. Do not read retired tables or migrate data. Stop the job to disable import. Withdraw new templates by receipt after checking references, retaining sources and created documents. The requester asked to support direct default selection and delegated PR dependency handling on 2026-12-22. Keep the two changes independently reviewable. On 0.3.33 without site defaults, explain the unavailable option and allow publishing alone. Where present, use only the site defaults API with the current revision and new pinned reference, on explicit opt-in. No alternative storage, migration or automatic overwrite. If setting the default fails, preserve the publication. Restore the previous default before withdrawal on rollback. See [plan](plan.md) and [validation](validation.md).
