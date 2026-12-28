# Feature Specification: 基于 Meilisearch 的统一搜索优化与轻量 RAG 系统

**Level**: full
**Status**: verified
**Created**: 2026-12-28
**Decision**: 用户要求将最终定稿方案写入文档作为 Phase 0 SDD 基线。技术方向已收敛：保留并升级 Meilisearch 作为搜索与轻量 RAG 主力引擎，不引入 `@mastra/rag`，与可拔插 AI 助手解耦，v1 不纳入知识册。所有者已明确批准下方“Compatibility decision”，后续按该兼容策略实施。

## Scope

本变更基于 Doca `0.3.39`（数据库兼容代际 `doca-2026-10-12-book-payload-storage-v1`），在现有 `@smartdoca/search-host` 与 Meilisearch 架构上完成搜索优化与独立轻量 RAG 系统的统一设计：

### 纳入范围
1. **数据源（2 类）**：
   - 5 种在线文档编辑器：`rich_text`、`markdown`、`spreadsheet`、`presentation`、`canvas`。
   - 文件与附件：合并文件名、用户覆盖描述、AI 视觉描述以及 `file_extracts` 已提取正文，维持物理文件去重与多位置独立鉴权。
2. **无 Meilisearch 默认数据库全文兜底**：
   - 将 [queries.ts](../../packages/core/src/modules/resources/queries.ts) 中的 `LIKE '%...%'` 替换为共享 `unicode-segmenter` 分词的数据库全文索引：SQLite FTS5 虚拟表 `search_fts_docs`（在 [schema-reconciliation.ts](../../packages/db/src/schema-reconciliation.ts) 中实现受控虚拟表与 shadow tables 生命周期，注意 `bm25()` 升序排序）与 PostgreSQL `search_text_index`（`tsvector` + GIN）。
3. **统一分块索引与 Meilisearch 升级**：
   - 扩展 `@smartdoca/search-host` 的 `SearchProviderQuery`（支持 `filter`、`distinct`、`vector`、`offset` 与过取续翻页）。
   - 注册统一 `chunkSearchSource` 对应独立 alias，使用标准字符串数组 `filterableAttributes`（含 `parent_key` 与 `reader_ids`），通过 `swapAlias` 原子切流，旧索引保留至切换验证完成。
   - 运行时在保存连接、建索引及管理诊断时检查 Meilisearch 版本（最低 `>= 1.10`）与 `userProvided`、`distinct`、`hybrid`、`/similar` 能力，**不阻塞主服务启动**。
4. **权限模型与漏洞修复**：
   - 优先修复 [knowledge.ts](../../apps/server/src/routes/knowledge.ts) 中 `POST /api/v1/knowledge/rebuild` 与 `POST /api/v1/knowledge/related` 的鉴权缺口，并补齐文件夹直接分享、公开发布等 ACL 失效事件。
   - 采用正向 `reader_ids` 预过滤 + 过取 + `SearchHost` 批量实时 `authorize()` 复核，移除文档搜索 `candidateIds <= 1000` 硬限制。
5. **宿主侧增量 `userProvided` Embedding 与可选 Rerank**：
   - 宿主后台队列结合编辑静默防抖、`content_hash` / `vector_fingerprint` 增量跳过及 AI 用量计量生成向量（支持内网/私有模型），附带短时查询向量 LRU 缓存；停用旧 Meilisearch 远端托管 Embedding 状态机（[search-embeddings.ts](../../apps/server/src/routes/search-embeddings.ts)）。
   - 新增默认关闭的可选 Rerank 模型适配层（管理员显式选模型、提示外发风险、超时降级回 Hybrid、统一用量计量）。
6. **独立轻量 RAG 服务与安全出口**：
   - 在 `SearchHost` 之上构建与 AI 运行时零耦合的 `RagService` 与 `RagProvider` 抽象（v1 实现 `MeilisearchRagProvider`，为 v2 扩展 Qdrant / RAGFlow / LightRAG / MinerU 预留契约）。
   - 分步提供 `POST /api/v1/rag/retrieve`（默认关闭 `rag_enabled = 0`，独立会话或 RAG 作用域鉴权）、显式授权 MCP / 助手工具（`rag_retrieve`、`document_outline` 与升级后的 `knowledge_search`）、受控 `POST /api/v1/rag/query` 以及 Meilisearch `/similar` 相关推荐。

### 明确排除
- **知识册（`knowledge_books`）不纳入本次范围**：新统一搜索与轻量 RAG 不索引、不搜索知识册；本变更不删除或修改现有知识册路由、表结构和历史数据，知识册下线由后续独立变更处理。
- **不引入 `@mastra/rag`**：检索、向量化、重排、权限复核与 RAG 编排全部由 Doca 宿主拥有，不绑定 Mastra 或其他 AI 运行时。
- **不直接暴露官方 `meilisearch/meilisearch-mcp`、Meilisearch 原生 `/mcp` 或 `/chat` 端点**：此类直连方式绕过 Doca 实时 ACL、用量计量和可拔插助手契约；工具交互设计吸收进 Doca 现有 Streamable HTTP MCP（[ai-mcp.ts](../../apps/server/src/routes/ai-mcp.ts)）。
- **不引入 `denied_ids`，不迁移 `reader_ids` 格式**：依据 [policy.ts](../../packages/core/src/modules/access/policy.ts)，Doca 权限取个人权限、组权限和继承权限的最高值（个人阻断不会抹掉组授权或知识库管理下限），因此不添加 `denied_ids` 排除过滤，也不将现有扁平 `[userId, "visibility:authenticated", "visibility:public"]` 迁移为 `user:<id>` 或 `group:<id>`。
- **不重构编辑器包**：本变更归属 Doca 宿主层；仅搜索结果锚点跳转复用既有编辑器公开定位能力。

## User Scenarios & Testing

### US1 · 无外部引擎时也可进行可靠中文搜索 (Priority: P1)

1. Given 站点未启用 Meilisearch（或新分块索引正在重建），when 用户在 SQLite 或 PostgreSQL 上输入多个空格分隔的中文或英文关键词搜索文档，then 系统通过 `search_fts_docs`（SQLite FTS5，按 `bm25()` 升序）或 `search_text_index`（PostgreSQL `tsvector` + GIN）返回按相关性排序且符合实时 ACL 的结果，不再退化为整串 `LIKE '%...%'`。
2. Given 某用户的访问权限被撤销或文档移入回收站，when 该用户发起检索，then 返回结果中不包含该文档。

### US2 · 统一分块检索、长文锚点与破除 1000 篇上限 (Priority: P1)

1. Given 用户有权访问超过 1,500 篇文档以及包含 `file_extracts` 提取正文的 PDF/Office 附件，when 用户在 Meilisearch 模式下搜索长文档后半段或附件正文中的内容，then 查询通过 `reader_ids` 正向预过滤与过取召回，不被 1,000 篇 `candidateIds` 上限截断，并按 `distinct: "parent_key"` 聚合返回每篇文档/物理文件最命中的段落标题与锚点。
2. Given 用户在 AI/Hybrid 模式下查询与正文用词不同但语义相近的概念，when 系统检索，then 不再被 `textMentionsTopic` 字面硬过滤直接丢弃；若配置了明确媒体证据约束（如“包含某图片的文档”），仍保留证据过滤。

### US3 · 宿主增量向量化与权限变更零向量重算 (Priority: P1)

1. Given 管理员在后台绑定已配置的 Embedding 模型（含内网/私有地址），when 文档单段正文修改且编辑静默防抖到期，then 宿主仅重算变更分块的向量并通过 `userProvided` 写入 `_vectors`，记录 AI 用量，未变更分块跳过不消耗 Token。
2. Given 仅文档或文件夹权限发生变更而正文未变，when 同步任务运行，then 仅更新索引中的 `reader_ids` 与 `acl_hash`，不触发 Embedding 调用；权限撤销立即在实时 `authorize()` 阶段拦截结果。

### US4 · 独立轻量 RAG 检索与安全 MCP 授权 (Priority: P2)

1. Given 管理员显式开启 `rag_enabled` 并通过独立授权配置，when 外部调用方、可拔插 AI 助手或获显式授权的 MCP 服务调用 `rag_retrieve` 或 `POST /api/v1/rag/retrieve`，then 系统返回经过实时 ACL 复核、按 `maxChunksPerSource` 限流且含精确锚点与可选邻近块的片段，不依赖 Mastra 运行时。
2. Given 存量 MCP 服务使用 `grant_mode = "all"`，when 升级完成后未由用户/管理员手动开启新能力，then 该存量服务**不能**自动获得 `rag_retrieve` 或 `document_outline` 工具。

### US5 · 可选 Rerank、受控问答与语义相关推荐 (Priority: P3)

1. Given 管理员显式选择 Rerank 模型并确认召回片段会发送给所选模型，when Rerank 服务超时或故障，then 检索自动回退到 Hybrid 排序并记录诊断，不阻塞搜索请求；启用 `POST /api/v1/rag/query` 后流式返回带 `[1][2]` 引用校验且隔离提示注入的回答。
2. Given 统一分块索引与向量已稳定运行，when 调用相关推荐，then 系统通过 Meilisearch `/similar`（带权限预过滤和实时 ACL 复核）返回语义相关文档与文件。

## Acceptance

- **AC-001**: [knowledge.ts](../../apps/server/src/routes/knowledge.ts) 中 `POST /api/v1/knowledge/rebuild` 必须在执行前完成认证与目标资源授权，`POST /api/v1/knowledge/related` 必须在调用重建前完成目标资源授权；补齐文件夹直接分享与公开发布的 ACL 索引失效事件；通过匿名、无权、撤权、回收站四类负向测试。
- **AC-002**: 在当前兼容代际 `doca-2026-10-12-book-payload-storage-v1` 下通过 `createCurrentStructure` 与 `schemaEvolution` 完成数据库增量演进：`search_embedding_task` 与 `search_embedding_models` 保留在 DDL 中并在 `schema.ts`、`create-schema.ts` 与升级文档中显式标记 `@deprecated`（运行时零读写，留待下一次大代际统一 `DROP`）；复用扩展 `knowledge_chunks`（保留 `source_kind`、`source_id` 与原有 `reader_ids` 语义，新增可空 `parent_key`、`format`、`library_id`、`heading`、`acl_hash`、`vector_fingerprint`、`vector_synced_at`、`vector_error`）；扩展 `search_settings`（新增 `embedding_model_id`、`rerank_model_id`、`rag_enabled` 默认 `0`、`chunk_index_version`）。
- **AC-003**: 无 Meilisearch 时，数据库索引保留完整词序与频率，查询去重并限制到 32 词。SQLite 使用 FTS5 和升序 `bm25()`。PostgreSQL 使用 `plainto_tsquery`、生成向量与 GIN。验证普通知识库标题、带扩展名的文件、跨标题和正文命中、单字与纯符号、相关性分页、目录标题权限。常规编辑仅更新受影响的文档、知识库或文件副本。隔离验证新建、旧库升级、重复及并发启动、异常对象拒绝与从业务数据显式重建。并发同步需避免重复处理同一任务，搜索可见已提交的修改。知识册绑定变化和 SQLite 同键重复行不得造成过期命中。
- **AC-004**: 新增统一结构化分块器覆盖 5 种在线文档编辑器与 `file_extracts` 提取正文（`file-processing-worker.ts` 提取完成后触发分块投影）；文件分块严格保留 `source_kind = "file"`、`source_id = file_item.id` 并使用 `parent_key = "file_obj:<storage_object_id>"` 聚合去重，不破坏 `knowledge_feedback` 与 `knowledge_links` 引用；知识册不被索引或检索。
- **AC-005**: 扩展 `@smartdoca/search-host` 的 `SearchProviderQuery`（新增 `filter`、`distinct`、`vector`、`offset` 与过取续翻页支持），在 `MeilisearchSearchProvider` 注册统一 `chunkSearchSource` 与独立 alias，重建完成后通过 `swapAlias` 原子切换（旧索引保留至切换验证完成），`filterableAttributes` 使用兼容字符串数组（包含 `parent_key`、`reader_ids` 等字段）；在保存连接、建索引和管理诊断时运行时检查 Meilisearch 版本（`>= 1.10`）及 `userProvided`、`distinct`、`hybrid`、`/similar` 能力，不阻塞主服务启动。
- **AC-006**: 取消文档搜索 1,000 篇 `candidateIds` 硬限制，改为正向 `reader_ids` 预过滤 + 过取 + `SearchHost` 批量实时 `authorize()` 复核（结果不足一页时继续取下一批）；撤权与回收站资源在查询返回中零泄露，新授权资源在有界异步延迟内可被检索，权限变更期间不发生越权暴露。
- **AC-007**: 实现宿主侧增量 `userProvided` Embedding 管线（编辑静默防抖、`content_hash` + 模型指纹 `vector_fingerprint` 增量跳过、仅 ACL 变更零向量重算、支持内网/私有模型、记录宿主 AI 用量、短时查询向量 LRU 缓存）；退役旧远端 embedder 异步状态机与 `documentTemplate` 配置路径，重建期间通过 DB FTS 兜底关键词搜索并在管理端明确提示重新选择已有 Embedding 模型。
- **AC-008**: AI/Hybrid 模式下移除 `textMentionsTopic` 字面硬过滤（改为相关性加权与分数阈值/Rerank 控制，保留 `requireEvidence` 场景的证据约束）；搜索框查询传 `distinct: "parent_key"` 返回 `matchedHeading`、`matchedAnchor`，保持 `/api/v1/search/documents` 与 `/api/v1/files/search` 基础契约兼容；升级 `search-reconciliation.ts` 核对分块与 `acl_hash`。
- **AC-009**: 在 `SearchHost` 之上构建与 Mastra 等 AI 运行时完全解耦的独立 `RagService.retrieve` 及 `RagProvider` 抽象（v1 为 `MeilisearchRagProvider`）；新增 `POST /api/v1/rag/retrieve`，受 `rag_enabled`（默认 `0`）与独立会话/RAG 作用域鉴权保护（不隐式复用无限制 MCP Token），支持 `maxChunksPerSource`、`includeNeighbors`、实时 ACL 复核与稳定锚点。
- **AC-010**: 升级宿主工具 `knowledge_search` 并新增 `rag_retrieve`、`document_outline`，同时接入 Doca Streamable HTTP MCP；新增独立 capability / 显式授权控制，确保存量 `grant_mode = "all"` 的 MCP 服务不会自动获得新增 RAG 工具。
- **AC-011**: 实现默认关闭的可选 Rerank 适配层（`rerank_model_id` 默认 `NULL`，管理界面提示外发内容，超时自动回退 Hybrid，记录宿主 AI 用量）；实现与 `retrieve` 开关分离的受控 `POST /api/v1/rag/query`（提示注入隔离、引用校验、流式取消与计量）；在分块检索稳定后接入 Meilisearch `/similar` 升级相关推荐。
- **AC-012**: 更新 Web 管理端配置与诊断页（Embedding/Rerank 选择、旧配置停用提示、分块与向量进度、Meilisearch 能力检查）和搜索页（命中章节/锚点跳转、按需「AI 总结结果」）；同步更新 i18n 与权威文档（`docs/api.md`、`docs/mcp.md`、`docs/file-rag-wiki-design.md`、`docs/database-schema-evolution.md`、`docs/database-schema-evolution.zh-CN.md`），并通过隔离 SQLite、PostgreSQL 17/18 与 Meilisearch 验收。

### Phase 3 · AC-009、AC-010 的交付边界

- Doca 宿主负责搜索、引用和权限。分块继续使用 `document_states.text` 与文件提取投影。大纲复用 `document_read(view=outline)` 的只读输出。五种编辑器无需修改，不读取其私有格式。
- 引用在返回的 anchor JSON 中组合 heading、ordinal、content_hash 和短文本指纹。用当前授权与内容校验引用，内容变化、无法唯一定位时明确提示引用已更新或失效。不增加表列、不重写历史锚点、不承诺永久块 ID。
- 最小管理员开关沿用 `search_settings.rag_enabled`，默认关闭。HTTP 使用站点会话和独立操作授权。助手与 MCP 的新增工具受开关和操作权限限制，MCP 还需逐项显式授权。旧工具不自动扩大读取范围。
- Phase 4 再评审 `rag_query_enabled`（拟默认关闭）的独立持久化和兼容性。本期不创建该字段，不涉及问答生成、Rerank、知识册、安装器或助手切换。

### Phase 4 · AC-011、AC-012 单独确认

所有者明确同意在当前 0.3.39 兼容代际，通过最新 DDL 和 `schemaEvolution` 为 SQLite 与 PostgreSQL 增加 `search_settings.rag_query_enabled`（integer，非空，默认 0）。新旧站点均关闭问答。复用已有的 `rerank_model_id`，仅为 AI 模型配置增加可选 `rerank` 标记。已有模型不会自动获选，不改写已有模型配置、授权、数据或历史用量。不混跑两代 Web 和后端，备份、升级失败事务回滚、降级前保全新数据并恢复备份沿用下方约定。验证旧库留存、并发启动、重复启动及已安装列丢失时拒绝升级。

宿主负责重排、问答、引用、相关推荐与管理界面。现有五类编辑器的公开查找接口足以定位匹配文字，不读取私有块，不改持久化锚点。问答仅使用当前用户有权访问的证据，模型无工具权限。搜索页仅对本页授权结果按需总结。继续沿用外部 Meilisearch 部署方式，知识册不在本期检索范围。

## Architecture and contracts

- **编辑器归属结论**：本变更不涉及五种编辑器包（Slate / Markdown / Sheet / Slides / Canvas）的模型、交互或样式修改；全部检索、分块、ACL、RAG、MCP 与搜索界面均归属 **Doca 宿主仓库**。锚点跳转仅消费既有编辑器公开定位参数。
- **受影响的现有契约与源码**：
  - [packages/search-host/src/types.ts](../../packages/search-host/src/types.ts)：扩展 `SearchProviderQuery`。
  - [packages/db/src/schema.ts](../../packages/db/src/schema.ts)、[packages/db/src/create-schema.ts](../../packages/db/src/create-schema.ts)、[packages/db/src/schema-reconciliation.ts](../../packages/db/src/schema-reconciliation.ts)：增量表/列、废弃标记、SQLite FTS5 虚拟表受控识别。
  - [packages/core/src/modules/access/policy.ts](../../packages/core/src/modules/access/policy.ts)：只读复用既有权限语义（不引入 `denied_ids`）。
  - [packages/core/src/modules/knowledge/service.ts](../../packages/core/src/modules/knowledge/service.ts)：保留 `source_kind`、`source_id`、`reader_ids` 语义。
  - [apps/server/src/routes/knowledge.ts](../../apps/server/src/routes/knowledge.ts)、[apps/server/src/routes/search.ts](../../apps/server/src/routes/search.ts)、[apps/server/src/routes/search-embeddings.ts](../../apps/server/src/routes/search-embeddings.ts)、[apps/server/src/routes/ai-mcp.ts](../../apps/server/src/routes/ai-mcp.ts)。
  - [apps/server/src/jobs/file-processing-worker.ts](../../apps/server/src/jobs/file-processing-worker.ts)：`file-extract` 完成后投递分块投影。
- **需同 PR 更新的权威文档**：[docs/api.md](../../docs/api.md)、[docs/mcp.md](../../docs/mcp.md)、[docs/file-rag-wiki-design.md](../../docs/file-rag-wiki-design.md)、[docs/database-schema-evolution.md](../../docs/database-schema-evolution.md)、[docs/database-schema-evolution.zh-CN.md](../../docs/database-schema-evolution.zh-CN.md)（以及对应已维护语言版本）。
- **AI 运行时契约**：遵循 [docs/ai-runtime-contract.md](../../docs/ai-runtime-contract.md)，`RagService` 独立于 Mastra 适配器，通过宿主工具目录向任意助手运行时暴露能力。

## Compatibility decision

**当前状态：accepted（所有者已明确批准）**

- **受影响版本与持久化数据**：
  - Doca `<= 0.3.39`，数据库代际 `doca-2026-10-12-book-payload-storage-v1`。
  - SQLite / PostgreSQL 表：`search_embedding_models`（通常 0–2 行）、`search_embedding_task`（固定 1 行）、`knowledge_chunks`、`search_settings`。
  - 外部 Meilisearch 既有索引：`documents`、`files`、`knowledge-chunks` 及远端命名 embedder 配置。
- **拟议处理策略**：
  1. **保留并标记废弃（不删表、不转换旧配置）**：`search_embedding_task` 与 `search_embedding_models` 原样留在 DDL 中并标记 `@deprecated`，运行时不再读写，计划在下一次兼容代际大清理（Major Baseline Bump）时统一通过显式离线维护 `DROP`。
  2. **旧远端 Embedding 状态机退役（一次性切换，不做双轨兼容）**：停止使用 Meilisearch 远端 `openAi`/`rest` embedder、`documentTemplate` 与异步任务轮询，改为宿主 `userProvided` 向量化。AI 模型管理中的厂商、密钥与模型记录全部保留，管理员在后台重新点选已有 Embedding 模型即可触发宿主增量向量化。
  3. **既有 Meilisearch 索引与重建期间降级**：新 `chunkSearchSource` 使用独立 alias，在重建完成前旧索引原样保留；重建期间搜索降级为新版 DB 全文（SQLite FTS5 / PostgreSQL `tsvector`）并明确返回降级提示，语义检索在管理员重选模型完成向量化前返回明确未就绪状态。原子 `swapAlias` 验证通过后旧索引可由管理员清理。
  4. **存量 `knowledge_chunks` 与 `reader_ids`**：原地保留 `source_kind`、`source_id` 与现有扁平 `reader_ids` 语义，新增列均为可空或具备安全默认值的字段，不改写历史引用。
  5. **部署、混跑与恢复限制**：服务端与 Web 须同步升级，**不支持新旧服务混跑**，**不支持升级后直接降级回旧镜像**。升级前须完整备份数据库（含 SQLite WAL）、文件卷及 `DOCA_CREDENTIAL_MASTER_KEY`；结构协调失败整体事务回滚；新索引构建失败保留原 alias 与业务数据。旧版二进制不得指向已完成新结构协调并产生新写入的数据库。

## Design

详细模块设计、数据模型、并发与安全边界、验证矩阵及回滚步骤见 [plan.md](./plan.md)。

## Tasks

按 Phase 0–Phase 4 拆解的可勾选任务及验收 ID 映射见 [tasks.md](./tasks.md)。

## Validation

**Result**: passed

各阶段实际验证、隔离环境、未覆盖项和升级边界见 [validation.md](./validation.md)。Phase 4 在已有片段检索和显式授权 MCP 工具的基础上增加宿主问答、重排与语义相关推荐。验证范围限于本地，未部署。

## References

[Doca SDD Workflow](../../docs/sdd.md) · [Module Index](../../docs/sdd-module-index.md) · [Database Schema Evolution](../../docs/database-schema-evolution.zh-CN.md) · [Assistant Runtime Contract](../../docs/ai-runtime-contract.md) · [Repository Rules](../../AGENTS.md)
