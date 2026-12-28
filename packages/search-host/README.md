# @smartdoca/search-host

`createSearchHost(provider)` coordinates source registration, indexing and
federated queries. The source owns live authorization and hydration. The
provider owns index storage and returns candidate IDs and scores. This
document describes the workspace source. Check the exports of an installed
package before relying on these options.

## Querying a source

A source may return `null` from `prepareQuery` to opt out of a request. Its
`SearchProviderQuery` may include the following fields alongside `query`.

| Field | Meaning |
| --- | --- |
| `candidateIds` | Optional allowlist. The host intersects each page with this list before authorization. |
| `filter` | Readonly array of provider expressions prepared by the trusted source. Build them from fixed fields and escaped values. Keep raw client expressions out of the array. |
| `distinct` | Provider field for grouping results before pagination. Doca groups chunks by `parent_key` for document search. |
| `vector` | Query embedding computed by the host. Doca sends it with the text query to the `default` user-provided embedder. |
| `offset` | Starting position in the provider’s raw results. |
| `limit` | Provider result limit, or batch size when `overfetch` is enabled. |
| `overfetch` | Opt into additional pages after the host discards unauthorized, duplicate or unresolvable candidates. |

The default is one provider request. With `overfetch: true`, the host asks for
up to 100 candidates per page by default and caps each page at 256. It stops
once it collects `host.query`’s offset plus limit in hydrated results for that
source, receives a short page or a page with no new IDs, reaches raw offset
10,000, or makes 128 requests. Providers must honor the requested offset and
limit. Each page goes through `authorize` followed by `hydrate`. A failed page
discards all results from that source and adds an entry to `failures`.

The host retains `providerScore` for reranking, normalizes scores per source
and applies the caller’s offset and limit after combining sources. `total`
counts the authorized, hydrated items collected before this final slice.
It can be smaller than the full set of matches.

`InMemorySearchProvider` supports grouping and pagination. Supply its
`filter(projection, expressions)` option to evaluate provider-specific filters.
It rejects vector queries and filters without an evaluator.

## Publishing a rebuild

`rebuild` writes the source snapshot into a versioned index and applies
tombstones. An optional asynchronous `beforeSwap` callback can recheck a lease
or a model configuration immediately before the host calls `swapAlias`.
Throwing aborts publication and cleans up the staged index.

Set `retainPrevious: true` to verify the active index before deleting
`previousIndex`. If the provider loses the acknowledgement during the swap,
the host preserves the staged name because it may now hold the previous
contents. Recheck the provider state before cleanup.

Doca’s Meilisearch provider uses a dedicated alias for the `doca.documents`
source `chunks`. Management checks probe a temporary index for user-provided
embeddings, per-query grouping, hybrid search and similar documents. The
query path only sends IDs to the source for authorization. A separate
metadata inventory supports reconciliation without retrieving body text or
vectors.
