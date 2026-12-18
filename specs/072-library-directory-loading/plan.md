# Implementation plan

[Specification](spec.md)

## Host and transport

Use the existing resource workflow and read snapshots to query the library directory. Register `GET /api/v1/resources/:id/tree` with optional `parentId` and `cursor`. The library ID anchors authorization. Restrict child lookups to a live document in that library. Return up to 100 direct children, their `hasChildren` flags and a `nextCursor` bound to the requesting account and branch. Use the existing sibling order `tree_order, created_at, id`.

Register `GET /api/v1/resources/:id/tree/path?documentId=...` to return the accessible document's directory path in one read. Check library and target readability before projecting the ancestors. Register the library landing read under `/tree/entry` with the selected UI locale. Pick the first readable root of the readable forest by the current title ordering, returning its ID. Limit the landing response to that reference.

Reuse current resource permission calculation and preserve the unauthorized node projection. Only query or project the row fields needed for the outline. Keep the whole-tree reader available for the agreed host and client combinations. Add an uncached asynchronous gzip hook for eligible JSON. Honor `Accept-Encoding`, use a 1 KiB minimum and append `Vary: Accept-Encoding`. Preserve the existing identity response for old clients and leave encoding to the browser or native HTTP transport.

## Clients

Web and the bundled desktop share one directory implementation. Start with roots, request expanded branches and merge the ancestor path for an already selected document. Fetch complete metadata when opening a node menu, which already reads the document detail. Keep the landing selection as a separate focused query so entering a library works with a closed sidebar as well.

In mobile, use the existing session-aware API and React Query for the server capability and branch requests. Give each branch its own page cursor. Represent the paging control as a list row of the normal row height so drag hit-testing still uses the rendered row index. Exclude that control from document actions and drop targets. Reuse the localized loading, more and retry controls.

## Verification

Cover directory depth and width, restricted parents, deleted and cross-library IDs, public and private outlines, cursor scope, mutation refresh and transport negotiation. Verify the shared sidebar and mobile list against isolated data. Run applicable SQLite, PostgreSQL, TypeScript, build and SDD checks. Record the scope of the browser, desktop and mobile verification separately.
