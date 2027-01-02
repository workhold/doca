# HTTP API

**English** · [简体中文](api.zh-CN.md) · [繁體中文](api.zh-Hant.md) · [日本語](api.ja.md) · [Français](api.fr.md) · [한국어](api.ko.md) · [Español](api.es.md) · [Русский](api.ru.md)

This is an index of principal host 0.2.23 routes. The running `/api/openapi.json` describes registered routes and schemas; server code defines authorization, unannotated fields, and behavior limits. Former interfaces are retained in [research](research.md) and cannot be assumed available today.

## Personal appearance

`GET /me` returns the authenticated account’s preferences. `PUT /me/preferences` accepts `light`, `soft`, or `dark` as `theme`, together with the current preferences revision and the existing density and sort fields. A stale revision returns HTTP 409. Connected sessions for that account receive `preferences.changed` after a successful commit and read their own current preferences.

## Conventions

Table paths have the `/api/v1` prefix. Browsers use HttpOnly session cookies; writes require the configured Host and same-origin Origin. Native clients use host-authenticated Bearer sessions; plugin WebViews use scoped plugin sessions. Public resources expose only their authorized read paths.

Android 0.3.4 sends `x-doca-client: mobile` and `x-doca-client-platform: android` to `POST /auth/login`. Doca 0.3.4 returns the native `sessionToken` without setting a browser cookie. The token has no automatic expiry. Existing timed sessions and server-side revocation continue under the original rules.

Metadata `version`, configuration `revision`, and content `seq`/`epochId` have different roles. Read current values before writing. A 409 indicates a conflict or unsupported protocol/state, never permission to overwrite. Pagination varies by route; follow `nextCursor` or `nextOffset`. Missing content access generally returns 404; system administration grants no private-content access.

## Accounts and administration

| Route | Purpose and permission |
| --- | --- |
| `GET /bootstrap` | Current user, site, capabilities, loaded plugins; no secrets |
| `POST /auth/login`, `POST /auth/logout` | Password login / logout |
| `POST /auth/register` | Registration under admission policy; pending receives no session |
| `GET /me` | Own profile and preferences |
| `GET /auth/providers` | Available identity providers |
| `GET /admin/users` | Administrator user query with status/q/cursor |
| `PATCH /admin/users/:id` | `{status:active\|disabled}`, ordinary user enable/disable; pending requires registration review |
| `GET /admin/registration-reviews` | Administrator review list |
| `POST /admin/registration-reviews/:id` | `{decision:approved\|rejected,message?}`, dedicated review |
| `GET /admin/stats` | Aggregate statistics without content permission |
| `GET /admin/release-check` | Read locally stored server version check status. System administrators only |
| `PUT /admin/release-check` | Set `{enabled: boolean}` for the deployment and return its status. System administrators only |
| `GET /admin/document-resources` | Use `kind=library` or `kind=document` (personal). For a directory pass `libraryId` and optionally `parentId`. For a flat search pass `scope=allDocuments` with document, or `scope=books` with library. Filters and pagination are described below. |
| `POST /admin/document-resources/:id/restore` | Active administrators can return a deleted resource and its same-batch descendants to trash with `{version}`. Return a deleted parent first. Records the affected IDs in security audit and returns `{ok,count}`. |
| `GET /admin/document-resources/:id/preview` | Administrator-only current native document preview. The request records a security audit entry. |
| `GET /admin/document-resources/:id/assets/:assetId` | Administrator-only read of a current attachment bound to the document. Supports `download=1` and records a security audit entry. |
| `GET /admin/users/:id/resource-handover` | Disabled-account resource inventory; administrator only |
| `POST /admin/users/:id/resource-handover/preview`, `POST /admin/users/:id/resource-handover/execute` | Preview / confirm selected ownership and grants; see [resource handover](admin-resource-handover.md) |

Administrator search defaults to active items sorted by title. Use `status=active`, `trash`, `deleted` or `all`. Match literal substrings with `q` (title) and `author` (current owner nickname, public ID or login). Documents accept `format`. ISO timestamps `createdFrom` and `updatedFrom` are inclusive, `createdBefore` and `updatedBefore` exclusive. Use `sort=created_at`, `updated_at` or `title` with `order=asc` or `desc`. Ties use ascending ID. Send `nextCursor` as `cursor` only for the same filters and ordering. Results include `status`, `version`, `created_at` and `updated_at`. Audited previews and bound attachment reads cover all three states and exclude knowledge books.

Contact verification, recovery, identity linking, security verification, account policy, and callbacks are in [authentication](authentication.md). Platform credentials use [service settings](service-credentials.md); plugins use a separate [encrypted credential service](plugin-credentials.md).

## Documents, permissions, and history

| Route | Purpose |
| --- | --- |
| `GET /resources`, `GET /resources/:id` | Authorized list / detail |
| `POST /resources` | Create document/library; document format is rich_text/markdown/spreadsheet/presentation/canvas |
| `PATCH /resources/:id` | Metadata update with version |
| `PUT /resources/:id/permissions` | Permission configuration with version |
| `POST /resources/:id/member-invitations` | Add up to 50 people with `{revision, members: [{userId, role, includeDescendants?}], message?}`. Returns the current `revision` and per-person `items` with `userId` and `status` (`granted`, `invited`, `existing`, `pending`, or `unavailable`). A stale revision returns 409. |
| `POST /resources/:id/transfer`, `POST /resources/:id/move` | Ownership transfer / move |
| `POST /resources/:id/copy` | Independent copy |
| `POST /resources/:id/trash`, `POST /resources/:id/restore` | Trash / restore |
| `POST /resources/:id/purge`, `POST /trash/purge` | Remove a trashed subtree with `{version}` or a complete list with `{targets:[{id,version}]}` (up to 1,000). Returns `{ok,count}`. Data remains stored and only an administrator can return it to trash. |
| `GET /resources/:id/versions`, `POST /resources/:id/versions` | History / manual snapshot |
| `GET/PUT /admin/history-sampling` | Active system administrators read or submit `{ enabled, revision }`. Off by default. Applies only to snapshots created since enabling. Stale revisions return 409. Actual changes enter security audit. |
| `GET /resources/:id/versions/current` | Read the latest committed content with history access. Returns a read-only preview with `id: "current"`, read time in `createdAt`, and `currentSeq`. Creates no snapshot. |
| `GET /resources/:id/versions/:versionId` | Preview; spreadsheet/slide/canvas canRestore is false |
| `POST /resources/:id/versions/:versionId/restore` | `{expectedSeq}`, manager restore for rich text/Markdown |
| `POST /share/redeem` | Signed-in preview or acceptance of a document link |

Content editing uses `/api/v1/ws`; see [collaboration](collaboration.md). Fields, grant sources, and inheritance are in [permissions](permission-inheritance.md). Sharing and history are in the [document guide](document-experience.md).

## Comments, notifications, and discovery

Create a comment with `POST /resources/:id/comments` and `{richBody,parentId,anchor?}`. `richBody` is a version 1 structured comment; the former plain-text `body` request is rejected. Update with `PATCH /resources/:id/comments/:commentId`, supplying comment version and richBody/deleted/resolved. Single-level replies, images, mentions, and anchors are described in [comments and notifications](comments-and-community.md).

`PUT /resources/:id/comments/:commentId/reaction` accepts `{emoji, enabled}`. An authenticated commenter or higher sets their own choice on an undeleted message with a live root in this resource. Repeating the same request is idempotent. The [picker list](../packages/core/src/modules/interactions/comment-emoji.ts) defines allowed values. The response contains `reactions`, an array of `{emoji, count, mine, names}` groups. Names are up to three display names in reaction order. Resource detail and comment pages, including targeted reads, include this array on each message. Deleted messages have an empty array.

`GET /resources/:id/comments/:commentId/reaction-people?emoji=…&cursor=…` returns `{items: string[], nextCursor: string | null}` for one emoji. Pass the URL-encoded emoji and omit the cursor on the first page. Each page checks read access and requires a live message and root in that document. Each page contains up to 20 display names ordered by reaction time and user ID. Different people can have the same name. Use the returned cursor only with the same document, message and emoji. A null cursor marks the end.

`GET /resources/:id/comments/:commentId/reaction-participants?emoji=…&cursor=…` returns `{items: {name: string, userId: string | null}[], nextCursor: string | null}`. It uses the same access checks, page size, ordering and cursor scope as `reaction-people`. Signed-in readers can use the user ID to open a profile even when names match. Anonymous readers receive null for each userId.

Both routes are available. Clients from 0.3.34 continue to receive strings from `reaction-people`. Upgrade the server first to keep lists available. If the new client connects to an older server, the participant list offers retry while the document, comments and reaction summaries remain available.

Notifications use `GET /notifications`, `POST /notifications/read`, and `POST /notifications/read-all`. WebSocket invalidations trigger a fresh authorized read. Discovery, collections, recent activity, and invitations are in [discovery](public-resource-discovery.md); references and asset downloads are in [editor integration](editor-integration.md).

## Search

Phase 2 of spec 112 applies to the updated server and Web client together. `GET /search/documents` and `GET /files/search` recheck access to every result. Chunk hits can add `matchedHeading` and `matchedAnchor` to a result item. Hybrid hits may match a synonym without the literal query. Keyword search uses database full-text search when Meilisearch is unavailable or rebuilding. Without vectors, file search falls back to keywords. If an upgrade leaves a previous vector index or selection without a Hub embedding binding, Doca preserves the index and serves document searches from database keywords even with `mode=ai`. Other explicit semantic document requests return HTTP 503 when unavailable.

Keyword and Semantic keep the full query, including words such as `profile`, `Word` and `Excel`. Narrow results with the source tabs and explicit filters such as `format` and `scope`. AI summaries are separate.

Signed-in clients can read `GET /search/status` to check local configuration and index readiness. The response contains only `status`, with a value of `disabled`, `pending`, `building`, `ready` or `unavailable`. Both search routes return the actual `mode` (`keyword` or `ai`) even for zero hits. A file request that falls back from semantic search also returns `notice="semantic_fallback"`. Label each source separately. Omit the label if an older service does not report the mode.

`GET /admin/search` reports `capabilities.ready`, `version` or `error` under `capabilities`, plus `indexing`, `lastError` and `embedding.status`. Meilisearch must pass a capability check. Use `PUT /admin/search` for settings, `POST /admin/search/reindex` to rebuild, `POST /admin/search/reconcile` to reconcile and `PUT /admin/search/relevance` for the score threshold. The image recognition preference does not run OCR.

`GET /admin/search/embeddings` reports the bound Hub model or `modelId: null`, along with `generation`, `aiRevision` and `minScore`. `PUT /admin/search/embeddings` returns `410 ai_hub_required`. Bind a verified model via `PUT /admin/ai/hub/unified/slots/embedding` with `modelId`, the slot `revision` and `confirmExternal: true`. If Doca returns `409 ai_hub_rebuild_required`, confirm the rebuild with the administrator before adding `confirmRebuild: true`. HTTP 202 queues a rebuild. The new binding takes effect only after a verified index swap.

Doca sends chunks and queries to the chosen model and supplies vectors to Meilisearch via `userProvided`. Each attempt follows `ai.call` policy. Indexing usage belongs to `site:search-index`, query usage to the requester. A cache hit makes no model call.

## Passage retrieval and citations

Administrators read or set `{enabled: boolean}` with `GET /admin/search/rag` and `PUT /admin/search/rag`. The switch defaults to off. Changes enter the security audit. Both POST routes require a Doca session, `ai.rag` and `rag.retrieve`. An MCP token cannot authenticate these routes. Invalid fields return 400, a missing session 401 and a disabled switch (`rag_disabled`) or denied operation 403.

`POST /rag/retrieve` accepts a trimmed `query` (1–500 characters). Optional fields are `sourceKind` (`document` or `file`, both by default), `mode` (`auto` by default, `keyword` or `ai`), `limit` (1–20, default 8), `maxChunksPerSource` (1–8, default 3) and `includeNeighbors` (default `false`). An unavailable Meilisearch chunk index returns 503 (`rag_unavailable`). With a readable retained index and no Hub embedding binding, `ai` and `auto` both use keywords. Otherwise only `auto` can fall back to keywords when vectors are unavailable.

`{"query":"release notes","sourceKind":"document","includeNeighbors":true}` returns `{items}`. Each item includes `sourceKind`, `sourceId`, `title`, `format`, `text`, `score`, `neighbor` and `anchor`. Doca rechecks access and content for each passage. Adjacent passages fill remaining slots with `score: null` and count toward both limits and the total of 24,000 UTF-16 code units of text.

To verify a citation, send only the returned `{sourceKind, sourceId, anchor}` to `POST /rag/resolve`. Preserve all anchor fields (`heading`, `ordinal`, `content_hash`, `fingerprint`). A unique unchanged passage can move to a new ordinal. The response is the current passage. Inaccessible sources return 404. Changed or ambiguous citations return 409 (`rag_reference_stale`). Retrieve again before quoting.

## Search summaries and related results

In spec 112 Phase 4, administrators use `GET /admin/search/rag/query` and `PUT /admin/search/rag/query` with `{enabled: boolean}`. This audited switch defaults to off and is independent of retrieval. Query routes require a Doca session. Generating answers and resolving citations require `ai.rag`, `rag.query` and `ai.create`. `GET /rag/query/status` reports `{enabled}` based on access and model availability.

`POST /rag/query` takes the same `query` and optional `mode` as retrieval. To limit the summary to listed results, pass both `documentIds` and `fileIds` (up to 100 each). An empty array excludes that type. If you omit both, Doca searches all readable sources.

Doca uses the Hub `search_summary` binding or, if unbound, `chat`. Without either binding, summaries are unavailable. Before sending the question, titles and up to 8 passages (3 per source, 24,000 UTF-16 units total), it rechecks permissions and content. The model receives untrusted data and no tools. With no passages, Doca skips generation. A third concurrent request per user on one server returns 429. Disconnect to cancel. The timeout is 60 seconds.

Read the `application/x-ndjson` stream one line at a time. Use `type` to identify each event.

- `progress` reports `stage` as `retrieving` or `generating`.
- `delta` carries `text` with labels such as `[1]` only after generation finishes and Doca checks citation IDs, permissions and current passages.
- `done` supplies `citations` with `{index, sourceKind, sourceId, title, anchor}`. Without evidence, expect an empty list and no text. Send only `{sourceKind, sourceId, anchor}` to `POST /rag/query/resolve` for the same 404 and 409 checks as retrieval.
- On `error` with a `code` or a stream ending before `done`, discard partial text.

`GET /admin/search/rag/rerank` returns `{models, modelId, revision}` for the current Hub selection. `PUT /admin/search/rag/rerank` returns `410 ai_hub_required`. Use `PUT /admin/ai/hub/unified/slots/rerank` with `modelId`, the slot `revision` and `confirmExternal: true`. Without a binding Doca skips reranking.

Even in `keyword` mode, retrieval and summaries can send the query and up to 20 authorized passages to this model. Doca checks `ai.call` and meters both reranking and generation. A failure or two-second timeout preserves the original order.

`GET /admin/search` includes `progress.chunks`, `progress.vectors` and `progress.failed`. With search and an embedding model enabled, `POST /knowledge/related` uses Meilisearch `/similar` for documents and files. Doca checks both ends, excludes hidden and duplicate results and returns up to six semantic matches alongside existing authorized `organize` links (40 links total at most). An unready index returns 503. In this mode, `GET /knowledge/graph` omits previous `similar` recommendations.

## Files and storage

Asset upload uses `POST /assets?purpose=&filename=&resourceId=` with avatar/cover/attachment/comment_image and purpose-specific authorization. Download uses `GET /assets/:id/content`, with `?download=1` for attachment disposition. Avatar/cover/comment images allow 5 MiB; document attachments allow 20 MiB. Ordinary platform files use `/files` routes with separate limits and multipart workflows.

`GET /admin/storage` reports the deployment backend; `PUT /admin/storage` returns 405. Environment variables configure backends and credentials; see [file storage](storage.md).

## AI, knowledge, and plugins

The Hub-only update removes `GET /admin/ai` and the legacy preview, import and rollback routes. Configure connections and slots in Doca AI Hub. Doca Skill still uses `GET` and `PUT` on `/admin/ai/hub/unified/official-skills`.

AI sessions and jobs use `/ai`. Tools honor session scope, actual resource permissions, and approval. `POST /ai/jobs/:id/approval` takes `{approvalId,approved}` from the job's owner; approval does not change resource ACLs.

`POST /mcp` exposes Streamable HTTP with a dedicated service Bearer token. Personal settings use `GET/PUT /me/mcp` and `/me/mcp-services`; company integrations use `/admin/mcp-services` and must pass the target `userId` on every MCP operation. Service update/reset/revocation require the current revision. Tokens are shown only on creation/reset. See [MCP configuration, tool discovery and file transfers](mcp.md).

Knowledge-book commands, workflow runs, human tasks and source subscriptions are described in [knowledge books](knowledge-books.md). Unified sources use `/content`; see the [content protocol](plugin-content.md). Installed plugin business routes use `/plugins/:pluginId/...` and depend on the loaded release. The host has no quick-notes or mail business API; see [capabilities and limits](features.md).

## Health and source

`GET /health`, `GET /live`, and `GET /ready` omit the `/api/v1` prefix and report host version. Readiness checks the database and configured Redis; it does not verify every external service.

Source: [application](../apps/server/src/app/create-app.ts), [route directory](../apps/server/src/routes), [history](../apps/server/src/routes/experience.ts), [realtime gateway](../apps/server/src/services/realtime/gateway.ts).
