# Administrator document viewing

**Level**: full
**Status**: accepted
**Created**: 2026-12-18
**Decision**: Implement [discussion #238](https://github.com/workhold/doca/discussions/238) following the user's approval to support both requests. The feature extends who can read private content through administration. During preview, the maintainer approved a separate personal document list and browsing library documents inside their library.

## Scope

Doca 0.3.25 Web and desktop administration. System administrators can find current knowledge bases and documents, including independent personal documents, and open a read-only preview. Scope covers the five native document formats and files attached to the document. History, trash, standalone files, knowledge books and business moderation are outside this scope.

## Acceptance

- **AC-001**: A system administrator can find a private knowledge base or document by title, browse documents and nested pages of the base and read the latest saved document in the appropriate preview. Pagination covers lists larger than one page.
- **AC-002**: Only an active system administrator can use the dedicated list, preview and document attachment endpoints. A preview only serves assets bound to its document, and all responses containing private content use private no-store caching.
- **AC-003**: Successful document and attachment reads record the actual administrator and resource IDs in the security audit. Viewing creates no collaborator grants, workspace visits, editor sessions or persisted content changes. Existing normal interfaces use regular resource ACLs.

- **AC-004**: The Personal documents tab shows only standalone documents. The Knowledge bases tab provides access to library documents, including nested pages. Title searches follow the selected scope.

## Architecture and contracts

Use dedicated administration routes with the existing native read-only previews, storage streamer and security audit service. Update [permissions](../../docs/permission-inheritance.md) and the [HTTP API reference](../../docs/api.md). This administrative access does not implement a moderation workflow or expose privileged reads to plugin or public content APIs.

## Compatibility decision

This is an additive read surface. It uses current document codecs and the existing security audit record. It introduces no schema changes, conversion, old API adapter or change to legacy preview switches.

[Plan](plan.md) · [Tasks](tasks.md) · [Validation](validation.md)
