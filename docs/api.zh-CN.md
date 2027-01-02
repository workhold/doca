# HTTP API

[English](api.md) · **简体中文** · [繁體中文](api.zh-Hant.md) · [日本語](api.ja.md) · [Français](api.fr.md) · [한국어](api.ko.md) · [Español](api.es.md) · [Русский](api.ru.md)

本页为宿主 0.2.23 的主要接口索引。运行中的 `/api/openapi.json` 提供已注册路由及 schema，服务端代码是授权、未标注字段和行为限制的最终依据。旧接口记录见[研发资料](research.zh-CN.md)，不能据此调用当前发行版。

## 个人外观

`GET /me` 返回当前账号的偏好。通过 `PUT /me/preferences` 提交版本、外观、密度及排序字段，`theme` 支持 `light`、`soft` 和 `dark`。版本过期时返回 HTTP 409。提交成功后，同账号的连接收到 `preferences.changed` 并重新读取设置。

## 通用约定

下表路径以 `/api/v1` 为前缀。浏览器使用 HttpOnly 会话 Cookie；写请求要求配置的 Host 和同源 Origin。原生客户端使用宿主认证 Bearer 会话，插件 WebView 使用受限的插件会话。公开资源只开放其实际允许的读入口。

Android 0.3.4 在 `POST /auth/login` 上发送 `x-doca-client: mobile` 和 `x-doca-client-platform: android`。Doca 0.3.4 返回不会自动到期的原生 `sessionToken`，不设置浏览器 Cookie。旧会话继续按原有效期使用，服务端仍可撤销令牌。

元数据 `version`、配置 `revision`、正文 `seq`/`epochId` 各有职责；读取最新值后提交。409 表示冲突或协议/状态不支持，不自动强制覆盖。分页参数因接口而异，按 `nextCursor` 或 `nextOffset` 继续。无内容阅读权通常返回 404，系统管理权不会授予私有正文访问。

## 账号与管理

| 接口 | 用途与权限 |
| --- | --- |
| `GET /bootstrap` | 当前用户、站点、能力和已加载插件；不返回密钥 |
| `POST /auth/login`、`POST /auth/logout` | 密码登录 / 退出 |
| `POST /auth/register` | 按站点准入规则注册；pending 不发会话 |
| `GET /me` | 本人资料和偏好 |
| `GET /auth/providers` | 可用身份源 |
| `GET /admin/users` | 管理员用户查询，支持 status/q/cursor |
| `PATCH /admin/users/:id` | `{status:active\|disabled}`，启停普通用户；pending 必须走注册审批 |
| `GET /admin/registration-reviews` | 管理员审批列表 |
| `POST /admin/registration-reviews/:id` | `{decision:approved\|rejected,message?}`，独立审批 |
| `GET /admin/stats` | 聚合统计，不授予内容权限 |
| `GET /admin/release-check` | 读取本地版本检查状态，仅限系统管理员 |
| `PUT /admin/release-check` | 用 `{enabled: boolean}` 修改部署级开关并返回状态，仅限系统管理员 |
| `GET /admin/document-resources` | 管理员按 `kind=library` 或 `kind=document` 查询知识库或个人文档。库内目录指定 `libraryId`，可加 `parentId`。跨库和个人文档用 `kind=document&scope=allDocuments`，知识册用 `kind=library&scope=books`。筛选和分页见下文。 |
| `POST /admin/document-resources/:id/restore` | 在用系统管理员提交 `{version}`，把已删除资源和同批子文档恢复到回收站。已删除的父级须先恢复。安全审计记录受影响 ID，返回 `{ok,count}`。 |
| `GET /admin/document-resources/:id/preview` | 管理员只读预览当前正文，查看记录写入安全审计。 |
| `GET /admin/document-resources/:id/assets/:assetId` | 管理员读取绑定到当前文档的附件。支持 `download=1`，读取记录写入安全审计。 |
| `GET /admin/users/:id/resource-handover` | 停用账号的资源清单，仅管理员可用 |
| `POST /admin/users/:id/resource-handover/preview`、`POST /admin/users/:id/resource-handover/execute` | 预览／确认所选所有权和授权变更，见[资源交接](admin-resource-handover.zh-CN.md) |

管理员查询默认只列正常资源，按标题升序排列。`status` 可选 `active`（正常）、`trash`（回收站）、`deleted`（已删除）、`all`（全部）。`q` 匹配名称，`author` 匹配当前所有者的昵称、公开 ID 或登录名，均为字面子串。文档可按 `format` 筛选。ISO 时间戳下界 `createdFrom`、`updatedFrom` 包含端点，上界 `createdBefore`、`updatedBefore` 不含端点。`sort` 支持 `created_at`、`updated_at`、`title`，`order` 支持 `asc`、`desc`，同值按 ID 升序。仅在同一筛选和排序下将 `nextCursor` 作为 `cursor` 续查。返回项包含 `status`、`version`、`created_at` 和 `updated_at`。三种状态均可审计预览文档和读取绑定附件，不含知识册成果。

联系方式验证码、恢复、身份绑定、安全验证、账号策略和外部身份回调见[身份认证](authentication.zh-CN.md)。服务凭据见[凭据说明](service-credentials.zh-CN.md)，插件凭证使用独立[加密服务](plugin-credentials.zh-CN.md)。

## 文档、权限与历史

| 接口 | 用途 |
| --- | --- |
| `GET /resources`、`GET /resources/:id` | 经过权限过滤的列表 / 详情 |
| `POST /resources` | 创建文档或知识库；文档格式为 rich_text/markdown/spreadsheet/presentation/canvas |
| `PATCH /resources/:id` | 带 version 修改元数据 |
| `PUT /resources/:id/permissions` | 带 version 配置权限 |
| `POST /resources/:id/member-invitations` | 一次最多添加 50 人。请求体为 `{revision, members: [{userId, role, includeDescendants?}], message?}`。返回当前 `revision` 和逐人的 `items`，含 `userId` 和 `status`（`granted`、`invited`、`existing`、`pending` 或 `unavailable`）。权限修订过期时返回 409。 |
| `POST /resources/:id/transfer`、`POST /resources/:id/move` | 所有权转移 / 移动 |
| `POST /resources/:id/copy` | 创建独立副本 |
| `POST /resources/:id/trash`、`POST /resources/:id/restore` | 回收站删除 / 恢复 |
| `POST /resources/:id/purge`, `POST /trash/purge` | 提交 `{version}` 将回收站子树标为已删除，或用 `{targets:[{id,version}]}` 确认完整清单（最多 1000 项）。返回 `{ok,count}`。保留数据，仅系统管理员可恢复到回收站。 |
| `GET /resources/:id/versions`、`POST /resources/:id/versions` | 历史列表 / 手动快照 |
| `GET/PUT /admin/history-sampling` | 仅限有效的系统管理员。读取或提交 `{ enabled, revision }`，默认关闭。仅对开启后新建的快照生效。过期版本返回 409，实际变更写入安全审计。 |
| `GET /resources/:id/versions/current` | 需要历史读取权限。返回当前已提交内容的只读预览，`id` 为 `current`，`createdAt` 为读取时间，`currentSeq` 为正文序号。不会创建快照。 |
| `GET /resources/:id/versions/:versionId` | 预览；表格、幻灯片、画布的 canRestore 为 false |
| `POST /resources/:id/versions/:versionId/restore` | `{expectedSeq}`，管理者恢复富文本/Markdown |
| `POST /share/redeem` | 登录后预览或接受文档链接 |

正文编辑使用 `/api/v1/ws`，见[协同](collaboration.zh-CN.md)。权限字段、来源和继承见[权限](permission-inheritance.zh-CN.md)；分享及历史见[文档指南](document-experience.zh-CN.md)。

## 评论、通知与发现

评论创建使用 `POST /resources/:id/comments`，请求为 `{richBody,parentId,anchor?}`。`richBody` 是 version 1 的结构化评论，不接受旧纯文本 `body` 请求。修改使用 `PATCH /resources/:id/comments/:commentId`，带评论 version 及 richBody/deleted/resolved 操作。单层回复、图片、提及和锚点限制见[评论与通知](comments-and-community.zh-CN.md)。

`PUT /resources/:id/comments/:commentId/reaction` 接收 `{emoji, enabled}`。登录用户需要有评论权限，只能设置自己的回应。评论及其根评论必须在当前资源内且未删除。重复提交相同状态幂等。允许值见[表情列表](../packages/core/src/modules/interactions/comment-emoji.ts)。响应的 `reactions` 数组按表情分组，每组包含 `{emoji, count, mine, names}`，依次表示表情、总人数、自己是否已回应、按回应顺序排列的最多三个显示名。资源详情、评论分页和指定评论查询均返回该数组，已删除评论返回空数组。

`GET /resources/:id/comments/:commentId/reaction-people?emoji=…&cursor=…` 返回单个表情的 `{items: string[], nextCursor: string | null}`。表情需做 URL 编码，首页不传游标。每页重新检查文档阅读权限，并要求评论和根评论均属于该文档且未删除。每页最多 20 个显示名，按回应时间、用户 ID 升序排列，同名用户分别列出。游标只能用于同一篇文档、同一条评论的同一表情，返回 null 表示没有下一页。

`GET /resources/:id/comments/:commentId/reaction-participants?emoji=…&cursor=…` 返回 `{items: {name: string, userId: string | null}[], nextCursor: string | null}`。权限检查、每页人数、排序和游标范围与 `reaction-people` 一致。登录读者可以通过用户 ID 打开对应的用户卡片，同名用户也能区分。匿名读者收到的每条记录中，userId 均为 null。

两个接口同时提供。0.3.34 客户端仍从 `reaction-people` 获取姓名字符串数组。建议先升级服务端，确保名单持续可用。新客户端连接旧服务端时，名单浮层提示重试，文档、评论正文和表情汇总仍可查看。

通知使用 `GET /notifications`、`POST /notifications/read`、`POST /notifications/read-all`。WebSocket 失效事件触发重新读取；列表重新鉴权。发现、收录、最近访问和邀请接口见[发现说明](public-resource-discovery.zh-CN.md)；引用和附件下载见[编辑器集成](editor-integration.zh-CN.md)。

## 搜索

规范 112 第二阶段要求服务端与 Web 同步升级。`GET /search/documents` 和 `GET /files/search` 逐项复核访问权限。分块命中时，结果项可包含 `matchedHeading` 和 `matchedAnchor`。混合检索支持同义表达，不强制字面命中。Meilisearch 不可用或重建时，关键词搜索使用数据库全文检索。向量不可用时，文件搜索回退到关键词。升级后如保留了旧向量索引或模型选择，但未绑定 Hub 向量化槽位，Doca 会保留索引，文档搜索改用数据库关键词检索，即使指定 `mode=ai` 也一样。其他情况下，显式请求语义搜索且语义搜索不可用时返回 HTTP 503。

「关键词」和「语义」均保留完整搜索词，包括 `profile`、`Word` 和 `Excel`。请通过来源标签以及 `format`、`scope` 等显式条件缩小范围。AI 总结是独立操作。

登录后可用 `GET /search/status` 查看本地配置和索引就绪状态。响应只含 `status`，取值为 `disabled`, `pending`, `building`, `ready`, `unavailable`。两个搜索接口即使没有命中也返回实际执行的 `mode`（`keyword` 或 `ai`）。文件搜索从语义回退到关键词时还会返回 `notice="semantic_fallback"`。请按来源分别标注。旧服务未提供模式时不显示匹配方式。

`GET /admin/search` 返回 `capabilities` 下的 `ready`、`version` 或 `error`，以及 `indexing`、`lastError` 和 `embedding.status`。Meilisearch 须通过能力检查。`PUT /admin/search` 保存配置，`POST /admin/search/reindex` 重建索引，`POST /admin/search/reconcile` 发起对账，`PUT /admin/search/relevance` 调整相关度门槛。图片识别偏好不触发 OCR。

`GET /admin/search/embeddings` 返回 Hub 已绑定的模型或 `modelId: null`，以及 `generation`、`aiRevision` 和 `minScore`。`PUT /admin/search/embeddings` 返回 `410 ai_hub_required`。请通过 `PUT /admin/ai/hub/unified/slots/embedding` 绑定已验证的模型，提交 `modelId`、槽位的 `revision` 和 `confirmExternal: true`。收到 `409 ai_hub_rebuild_required` 后，须经管理员确认再加上 `confirmRebuild: true`。HTTP 202 仅表示重建已排队，新绑定在索引切换验证通过后生效。

Doca 将片段和查询词发送给所选模型，通过 `userProvided` 向 Meilisearch 提供向量。每次请求受 `ai.call` 策略控制，后台建索引用量归属 `site:search-index`，查询用量归属请求人。命中缓存不调用模型。

## 片段检索与引用

管理员通过 `GET /admin/search/rag` 和 `PUT /admin/search/rag` 读取或设置 `{enabled: boolean}`。默认关闭，变更记入安全审计。下列两个 POST 接口都需要 Doca 会话以及 `ai.rag` 和 `rag.retrieve` 权限，不能用 MCP 令牌访问。参数错误返回 400，缺少会话返回 401，开关关闭（`rag_disabled`）或策略拒绝返回 403。

`POST /rag/retrieve` 要求传入 `query`（去除首尾空白后 1–500 个字符）。可选字段包括 `sourceKind`（`document` 或 `file`，默认都搜）、`mode`（默认 `auto`，可选 `keyword` 或 `ai`）、`limit`（1–20，默认 8）、`maxChunksPerSource`（1–8，默认 3）和 `includeNeighbors`（默认 `false`）。Meilisearch 分块索引不可用时返回 503（`rag_unavailable`）。如保留的旧索引可读且 Hub 向量化槽位未绑定，`ai` 和 `auto` 都使用关键词检索。其他情况下，向量不可用时只有 `auto` 会回退到关键词检索。

例如，提交 `{"query":"发布说明","sourceKind":"document","includeNeighbors":true}` 会返回 `{items}`。每项包含 `sourceKind`、`sourceId`、`title`、`format`、`text`、`score`、`neighbor` 和 `anchor`。Doca 逐项复核权限与内容。相邻片段仅填补剩余名额，`score` 为 `null`，同样受总数、单个来源数量及正文合计 24,000 个 UTF-16 码元的限制。

校验引用时，只将返回的 `{sourceKind, sourceId, anchor}` 发给 `POST /rag/resolve`。原样保留锚点中的 `heading`、`ordinal`、`content_hash`、`fingerprint`。即使序号改变，只要能唯一匹配原片段，仍会返回当前片段。来源不可访问时返回 404。内容变化或匹配不唯一时返回 409（`rag_reference_stale`），请重新检索后再引用。

## 搜索结果总结与相关推荐

规范 112 第四阶段中，管理员通过 `GET /admin/search/rag/query` 和 `PUT /admin/search/rag/query` 读取或设置 `{enabled: boolean}`。问答开关独立于检索，默认关闭，变更记入安全审计。问答接口只接受 Doca 会话，生成回答和校验引用都需要 `ai.rag`、`rag.query` 和 `ai.create`。`GET /rag/query/status` 根据权限和可用模型返回 `{enabled}`。

`POST /rag/query` 的 `query` 和可选 `mode` 与检索接口相同。要限定在列表结果内总结，需同时传入 `documentIds` 和 `fileIds`，每类最多 100 项。空数组排除该类来源，同时省略两项则搜索全部可读来源。

Doca 使用 Hub 的 `search_summary` 槽位，未绑定时沿用 `chat`。两项都未绑定时无法生成总结。发送问题、标题及最多 8 个片段（每个来源最多 3 个，正文合计最多 24,000 个 UTF-16 码元）前会复核权限和原文。模型将这些内容作为不可信数据处理，不能使用工具。没有片段时跳过生成。单台服务器上同一用户的第 3 个并发请求返回 429。断开连接可取消请求，超时为 60 秒。

按行解析 `application/x-ndjson`，根据 `type` 处理事件。

- `progress` 的 `stage` 为 `retrieving` 或 `generating`。
- 模型完成生成且 Doca 核验引用编号、权限和当前原文后，`delta` 才会返回带 `[1]` 等标记的 `text`。
- `done` 的 `citations` 每项包含 `{index, sourceKind, sourceId, title, anchor}`。没有证据时引用为空数组，无正文。校验时只将 `{sourceKind, sourceId, anchor}` 发给 `POST /rag/query/resolve`，404 和 409 的含义与检索引用相同。
- 收到带 `code` 的 `error` 或在 `done` 前断流时，丢弃未完成的正文。

`GET /admin/search/rag/rerank` 返回当前 Hub 选择的 `{models, modelId, revision}`。`PUT /admin/search/rag/rerank` 返回 `410 ai_hub_required`。请改用 `PUT /admin/ai/hub/unified/slots/rerank`，提交 `modelId`、槽位的 `revision` 和 `confirmExternal: true`。未绑定时跳过重排。

开启重排后，即使在 `keyword` 模式下，检索和总结也可能将查询词及最多 20 个已授权片段发给重排模型。重排和回答生成均受 `ai.call` 策略控制并记录用量。失败或超时（2 秒）时保留原排序。

`GET /admin/search` 提供 `progress.chunks`、`progress.vectors` 和 `progress.failed`。启用搜索并选择向量模型后，`POST /knowledge/related` 通过 Meilisearch `/similar` 为文档和文件查找相关内容。Doca 复核来源与目标权限，排除已隐藏项并去重，返回最多 6 条语义推荐以及已有且有权查看的 `organize` 整理关联，合计最多 40 条。索引未就绪时返回 503。此模式下，`GET /knowledge/graph` 不返回历史 `similar` 推荐。

## 文件与存储

资产上传：`POST /assets?purpose=&filename=&resourceId=`，支持 avatar/cover/attachment/comment_image，按用途校验权限。下载：`GET /assets/:id/content`；强制下载加 `?download=1`。头像/封面/评论图片最大 5 MiB，正文附件最大 20 MiB。普通平台文件通过 `/files` 系列接口上传，使用独立限额及分片流程。

`GET /admin/storage` 只读展示部署后端；`PUT /admin/storage` 返回 405。后端和凭据通过环境变量配置，详见[文件存储](storage.zh-CN.md)。

## AI、知识与插件

统一使用 Hub 后，`GET /admin/ai` 和旧配置预览、导入及回滚接口已移除。请在 Doca AI Hub 配置连接并绑定槽位。Doca Skill 仍通过 `GET` 和 `PUT` 访问 `/admin/ai/hub/unified/official-skills`。

AI 会话和任务位于 `/ai`，模型工具受会话范围、真实资源权限和审批约束。`POST /ai/jobs/:id/approval` 接受 `{approvalId,approved}`，仅任务所属用户可决定；审批不改变用户原有资源权限。

`POST /mcp` 使用独立服务 Bearer token 提供 Streamable HTTP。个人设置使用 `GET/PUT /me/mcp` 和 `/me/mcp-services`；公司集成使用 `/admin/mcp-services`，每次 MCP 操作须传目标 `userId`。服务更新、重置 token 和撤销均要求当前 revision；token 仅在创建/重置后显示。详见 [MCP 配置、工具发现和文件传输](mcp.zh-CN.md)。

知识册命令、编排运行、人工待办与来源订阅见[知识册](knowledge-books.zh-CN.md)；统一来源在 `/content`，见[内容协议](plugin-content.zh-CN.md)。已安装插件业务路由为 `/plugins/:pluginId/...`，实际可用性取决于当前加载的包。宿主没有随手记或邮箱专用业务 API，见[功能与边界](features.zh-CN.md)。

## 健康与源码

`GET /health`、`GET /live`、`GET /ready` 不带 `/api/v1` 前缀；响应报告宿主版本。ready 检查数据库及已配置的 Redis，不代替完整外部服务验收。

路由来源：[应用](../apps/server/src/app/create-app.ts)、[路由目录](../apps/server/src/routes)、[历史接口](../apps/server/src/routes/experience.ts)、[实时网关](../apps/server/src/services/realtime/gateway.ts)。
