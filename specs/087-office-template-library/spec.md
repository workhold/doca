# Enterprise Office template import

**Level**: full
**Status**: implemented
**Created**: 2026-12-22
**Decision**: The requester approved the independent 0.3.33 CLI, plugin 0.1.6, conversion, preservation and withdrawal policy before implementation on 2026-12-22.

## Scope

Publish selected local Office templates to the official resource plugin's system library. Use a server command or Kubernetes Job, with the normal administrator boundary. Browser uploads remain available. No new editor protocol, file server, implicit upload, public API or default setting.

## Acceptance

- **AC-001**: Preflight a read-only input directory without credentials or writes to the site. Accept DOCX, XLSX and PPTX, reject encrypted, legacy, macro-enabled and unsupported inputs. Bind explicit publication to reviewed inputs.
- **AC-002**: Produce native editable content and covers with conversion warnings. Preserve supported images as materials. Resolve explicit PPTX layout coordinates and inherited pictures where possible. Report unsupported fidelity.
- **AC-003**: Authenticate as administrator and create only. Check existing system titles and issue receipts including partial progress. Never publish private files, fetch external images or silently replace templates.
- **AC-004**: Verify member creation and withdrawal in isolation. Preserve original files, existing documents, prior resources, plugin storage, SDK and site settings.

## Compatibility decision

Use only the current [creation resources contract](../../docs/creation-resources.md) and the installed plugin's HTTP API. Do not read retired tables or migrate data. Stop the job to disable import. Withdraw new templates by receipt after checking references, retaining sources and created documents. No dependency on site defaults. See [plan](plan.md) and [validation](validation.md).
