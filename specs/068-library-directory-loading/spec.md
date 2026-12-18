# On-demand knowledge library directories

**Level**: full

**Status**: verified

**Created**: 2026-12-18

**Decision**: Implement paged directory reads and gzip for [issue #237](https://github.com/workhold/doca/issues/237). The maintainer explicitly approved capability-gated compatibility across Web, desktop and mobile and requested gzip.

## Scope

The baseline is Doca 0.3.25 at `a7816449`. The Web sidebar, bundled desktop sidebar and native mobile library screen browse ordinary knowledge libraries. Web and desktop keep opening the first readable document from the library landing. The existing whole-tree API and its consumers, including destination pickers, can receive gzip. The feature adds a public HTTP query contract and applies the existing directory and document access rules at distinct entry points.

## Acceptance

- **AC-001**: Web, desktop and mobile request one page of library roots on entry. Expanding a node requests its direct children. A branch containing more than 100 siblings offers continued loading in stable tree order. Directory rows carry their display and move fields and indicate whether children exist. Web and desktop landing resolve the first readable document using the current locale without downloading the library list.
- **AC-002**: A user who can read a library can browse the same outline today, including grayed-out nodes and readable children under them. A document share by itself grants no library outline or ancestor path. Library access, parent membership, deleted nodes, cursor scope and document opening are checked by the host. A direct link to a readable document opens its ancestor path even when a sibling page has yet to load.
- **AC-003**: Branch loading, empty, error and retry states are visible when relevant. Paging joins pages without duplicates. Create, move, reorder, delete and refresh bring the visible directory back in sync using the existing authorized commands. Other pending reads cannot reintroduce stale directory data.
- **AC-004**: A live bootstrap advertises the new query contract. A new client uses it when advertised and uses the existing whole-tree API with an older host. An old client can still use the whole-tree API on a new host. A failed advertised query surfaces its error.
- **AC-005**: Large successful JSON responses from the new queries and old whole-tree query support negotiated gzip. Decompressing the response yields the same JSON. Resource responses retain their private cache policy. Validate byte size and compare the directory query against a representative large isolated library.

## Contracts and compatibility

[Resource directory](../../docs/large-list-audit.md), [permission inheritance](../../docs/permission-inheritance.md), [desktop transport](../../docs/desktop-client.md) and [deployment](../../docs/deployment.md) describe the affected interfaces.

The approved compatibility decision applies to Doca 0.3.25 and earlier clients and hosts that already implement `tree=true`. The upgraded host adds explicit `capabilities.libraryTreePaging` on bootstrap. Old clients continue reading the existing `/api/v1/resources?libraryId=...&tree=true` shape. Upgraded clients use that mode when the host omits the flag. Authentication and query errors in the advertised mode remain visible to the caller. All clients negotiate HTTP gzip through `Accept-Encoding`; identity responses use the original JSON shape. The change reads existing library relations and ACL records and requires no migration. Test both host modes and authorization on isolated data. Roll back the host and Web together. Upgraded native bundles then select the whole-tree query from the rolled-back bootstrap.
