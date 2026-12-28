# Implementation Plan: 基于 Meilisearch 的统一搜索优化与轻量 RAG 系统

**Spec**: [spec.md](./spec.md)
**Date**: 2026-12-28

## Summary

基于 Doca `0.3.39` 现有 `@smartdoca/search-host`、Meilisearch 集成、`projection_jobs` 队列、`file_extracts`、`knowledge_chunks` 和 `aiConfig`，在不动知识册、不引入 `@mastra/rag` 的前提下，分 4 个实施阶段完成搜索系统优化与独立轻量 RAG 系统建设：

- **Phase 0**：完成本 SDD 文档包（`specs/112-meilisearch-search-and-light-rag/`），兼容性决策已获得所有者确认。
- **Phase 1**：修复 P0 授权漏洞与补齐 ACL 失效事件；执行数据库增量演进与旧表 `@deprecated` 标记；交付 SQLite FTS5 / PostgreSQL 全文兜底与统一结构化分块底座（`AC-001`–`AC-004`）。
- **Phase 2**：扩展 `SearchHost` 查询契约；上线 Meilisearch 统一 `chunkSearchSource`（独立 alias + 原子 `swapAlias` + 运行时版本/能力检查）；实现正向 `reader_ids` 预过滤 + 过取翻页 + 批量实时 `authorize()`；交付宿主增量 `userProvided` Embedding 并退役旧远端状态机；解除 1,000 篇限制与 AI 模式字面硬过滤（`AC-005`–`AC-008`）。
- **Phase 3**：构建独立 `RagService.retrieve` + `RagProvider` 抽象、`POST /api/v1/rag/retrieve`（`rag_enabled` 默认 `0`）以及显式授权的 MCP / 助手工具（`AC-009`–`AC-010`）。
- **Phase 4**：交付可选 Rerank 适配层、受控 `POST /api/v1/rag/query`、Meilisearch `/similar` 相关推荐、管理与搜索 Web UI、i18n 与契约文档更新及全量验收（`AC-011`–`AC-012`）。

## Technical Context

- **仓库结构**：`apps/server`、`apps/web`、`packages/db`、`packages/core`、`packages/search-host`、`packages/i18n`。
- **运行时与依赖版本**：以仓库根目录 `package.json` 与 `pnpm-lock.yaml` 为准（Node `>=22`，已有 `unicode-segmenter`、`@ai-sdk/*`、`better-sqlite3`、`pg`、`kysely`、`@modelcontextprotocol/sdk`）；不引入 `@mastra/rag`。
- **外部引擎基线**：Meilisearch 最低目标版本 `>= 1.10`，通过运行时 `GET /version` 与能力探针验证 `userProvided`、`distinct`、`hybrid` 与 `/similar`，不阻塞主服务启动。
- **持久化演进**：遵循 [database-schema-evolution.zh-CN.md](../../docs/database-schema-evolution.zh-CN.md)，维持兼容代际 `doca-2026-10-12-book-payload-storage-v1` 不变；新表/新列登记于 `schemaEvolution`；旧表 `search_embedding_task`、`search_embedding_models` 仅标记 `@deprecated` 保全。
- **检查基线**：`pnpm sdd:check`、`pnpm docs:check`、`pnpm typecheck`、`pnpm test`、隔离 SQLite / PostgreSQL 17/18 升级回归、真实或模拟 Meilisearch 集成测试。

## Constitution Check

- **分层与验收**：已按 `full` 级建立 `spec.md`、`plan.md`、`tasks.md`、`validation.md`，并定义唯一验收 ID `AC-001`–`AC-012`。
- **契约诚实性**：明确区分已实现基线（如现有 `search-host`、`knowledge_chunks`、`file_extracts`）与拟议能力（如 `chunkSearchSource`、`RagService`、`rag_retrieve`、`rerank_model_id`）。
- **兼容性前置确认**：`search_embedding_task` / `search_embedding_models` 停用、远端 Embedding 状态机退役、禁止混跑与直接降级已单独列在 `spec.md`“Compatibility decision”中，**已获得所有者明确确认，可进入 Phase 2 兼容性编码**。
- **宿主权威与最小权限**：认证、授权、安全审计与原始 AI 用量事实全部由宿主拥有；MCP 新增工具默认不放行给存量 `grant_mode = "all"` 服务；`rag_enabled` 默认 `0`。
- **证据与隔离**：所有测试均在隔离临时数据库、合成文档与测试索引上运行；原始报告与截图写入 `artifacts/verification/112-meilisearch-search-and-light-rag/`。

## Decisions and boundaries

### 1. 数据库全文检索与索引生命周期

- 宿主负责权限、业务数据、文本投影与检索。编辑器继续提供已有的 `document_states.text`，本阶段不改编辑器 SDK 或文档格式。
- [搜索索引结构](../../packages/db/src/search-fallback.ts)与主结构在同一结构锁及事务下安装。仅在首次安装或显式维护时全量构建。已安装对象缺失或定义不符时，启动和 `validateSchema` 均拒绝继续。正常重启不改触发器。
- SQLite 虚拟表 `search_fts_docs` 使用两个不参与分词的标识列 `source_key`、`source_kind` 和两个文本列。校验虚拟表及五张附属表的名称、归属和结构。按 `bm25(search_fts_docs, 0, 0, 10.0, 1.0) ASC` 排序，标题权重为正文的十倍。
- PostgreSQL 在当前 schema 的 `search_text_index` 保留标题与正文生成向量列。标题和合并向量各有 GIN 索引。使用 `plainto_tsquery('simple', ...)` 与 `ts_rank_cd` 降序，不解析 SQLite 查询语法。
- 写入时由来源触发器按类型和 ID 合并变更，同一存储对象的提取结果和描述更新会通知每个文件副本。知识册绑定变化同时通知对应资源和直属附件。被排除的文档重建时清理旧片段、自动相似关系和对应索引投影，保留业务数据与人工整理的关系。
- 查询同步在事务内每批领取至多 128 个键，回滚时保留待处理记录。PostgreSQL 只处理删除队列时实际返回的键。独立同步先跳过锁定行，提交已完成的工作后，再在新事务中等待尚未完成的键。调用方已有事务时保留原事务原子性。显式重建先锁队列再清索引。SQLite 通过整数 rowid 范围加速定位，按完整来源标识清理范围内所有重复行，保留碰撞的其他来源。
- 文件名中的点号可能被运行时分词器保留在单词中。索引与查询一致地提取各个有效词，避免整段文件名丢失。
- 索引保留全文、词序和词频。只在构造查询时去重并限制到 32 词。普通知识库标题与仅含标题的目录可检索，知识册及其附件排除。全文模式允许关键词分布在标题和正文。分页依据相关性、业务排序值和 ID，游标记录相同的三项。无效的搜索游标返回 400 并要求重新查询。

### 2. `knowledge_chunks` 身份与 ACL 语义保护
- 保留现有 `source_kind`、`source_id` 语义（文件仍为 `source_kind = "file"`、`source_id = file_item.id`），确保 `knowledge_feedback.chunk_id` 与 `knowledge_links.from_id/to_id` 不中断。
- 新增 `parent_key` 列专门用于物理文件去重与搜索框 `distinct` 聚合（文档为 `doc:<resource_id>`，文件为 `file_obj:<storage_object_id>`）。
- 保留现有扁平 `reader_ids` 格式（`[userId, "visibility:authenticated", "visibility:public"]`），不加入 `group:<groupId>` 或 `user:<id>` 前缀；**不引入 `denied_ids`**（与 [policy.ts](../../packages/core/src/modules/access/policy.ts) 的最高权限合并规则保持一致）。
- 新增 `acl_hash` 仅用于判定权限快照变化，驱动局部字段更新而不重算向量。
- 仅 ACL 变化时保留相同内容的向量同步状态，正文哈希变化时清空对应状态。知识片段沿用每个来源最多 40 块的限制，单段超过 3500 个 UTF-16 单元则继续分块。数据库全文索引独立读取完整文本。

### 3. `SearchHost` 扩展与原子切换
- 在 [packages/search-host/src/types.ts](../../packages/search-host/src/types.ts) 中为 `SearchProviderQuery` 增加可选字段：`filter`、`distinct`、`vector`、`offset`（与过取上限配合）。
- 新增统一 `chunkSearchSource`（独立 descriptor、schemaVersion 与 alias），`MeilisearchSearchProvider` 统一使用标准字符串数组 `filterableAttributes`（含 `parent_key`、`source_kind`、`format`、`library_id`、`owner_id`、`reader_ids`、`updated_at_ts`）。
- 索引全量重建写入带随机标识的物理索引，完成后通过 `swapAlias` 原子切流。切换前失败保留原 alias。切换应答丢失或切换后数量不符时保留可能承载上版的索引，继续用数据库全文检索，等待重试。
- 查询执行“正向 `reader_ids` 预过滤 → 过取 Top-K → 批量实时 `authorize()` → 不足一页继续拉取下一批”闭环，彻底移除 1,000 篇 `candidateIds` 硬限制。

#### Phase 2 实施细节

- 宿主沿用模块挂载的来源注册判断文档与文件是否可用。内置投影只写 `doca.documents/chunks`，其他插件仍有自己的索引。重建租约每 30 秒续期。写入和切换前复核租约、连接代次和模型指纹，远端返回成功后再按正文哈希记录向量回执。
- `search` 和 `search-file` 事件与知识分块回调按来源合并成 `search-chunk` 任务，静默 2 秒再同步。周期对账只取远端元数据，完整分页后以本地当前权限、内容、锚点和向量指纹核对。`search-repair` 等待已存在的来源任务，避免在编辑期间提前调用模型。
- 查询每批默认 100 个候选，同一来源最多检查 10,000 个候选和 128 页，重复页提前结束。宿主只返回当前有权读取的结果和锚点。分页用额外一项授权结果计算 `nextOffset`，`total` 仅统计已确认的结果，避免暴露索引的全局命中数。显式 AI 文档搜索在向量不可用时提示 503，自动模式和文件搜索可回退关键词。明确要求附件证据的请求仍须满足文件证据约束。
- 内置文档和文件的搜索索引与授权属于 Doca 宿主。使用已有 `document_states.text` 和文件提取结果，不修改编辑器的模型、选区或持久化协议。

### 4. 宿主 `userProvided` Embedding、Rerank 与独立 `RagService`
- 宿主在后台队列通过编辑静默防抖 + `vector_fingerprint = sha256(modelFingerprint + content_hash)` 增量调用已配置 Embedding 模型（兼容 OpenAI、豆包多模态及内网 Ollama/vLLM 代理），写入原始 AI 用量记录，以小批次提交 `_vectors: { default: { embeddings, regenerate: false } }`。
- 查询向量采用有界短时内存 LRU 缓存（如 5 分钟 / 500 条），避免翻页重复调用模型。
- `RagService` 与 `RagProvider` 位于 `apps/server/src/services/rag/`，完全不导入 Mastra；`POST /api/v1/rag/retrieve` 与 `POST /api/v1/rag/query` 使用独立开关、独立鉴权范围（不隐式复用无限制 MCP Token）。
- `rag_retrieve` 与 `document_outline` 接入 Doca Streamable HTTP MCP 时，增加显式 capability / 工具授权门禁，确保 `grant_mode = "all"` 的存量 MCP 服务不会自动获权。
- Rerank 默认关闭（`rerank_model_id = NULL`），仅在管理员选定模型并确认外发提示后对通过 ACL 的 Top 20–30 候选执行，超时自动回退 Hybrid 排序。

### 5. 拒绝的替代方案
- **不引入 `@mastra/rag`**：会耦合 AI 运行时，且 `MastraVector` 抽象会丢掉 Meilisearch 混合检索、`distinct` 与过滤能力。
- **不直接部署官方 `meilisearch-mcp` 或启用 Meilisearch `/chat`**：绕过 Doca 细粒度实时 ACL、计量与助手契约。
- **不在 v1 强换 Qdrant / LanceDB / RAGFlow / LightRAG**：优先榨干现有 Meilisearch 投入并保住搜索框联想与拼写容错体验；通过 `RagProvider` 为 v2 留出扩展口。
- **不在本变更中下线或修改知识册**：按所有者决策仅从新搜索与轻量 RAG 范围中排除。

## Acceptance mapping

| Acceptance ID | Source or contract change | Verification |
| --- | --- | --- |
| AC-001 | `apps/server/src/routes/knowledge.ts`, `packages/core/src/modules/{access,discovery,automation}/*` | 匿名、无权、撤权、回收站负向测试与 ACL 失效事件测试 |
| AC-002 | `packages/db/src/{schema,create-schema}.ts`, `docs/database-schema-evolution*.md` | 隔离 SQLite 与 PG 17/18 旧库升级测试、废弃表零读写断言 |
| AC-003 | `packages/db/src/schema-reconciliation.ts`, `packages/core/src/modules/discovery/search-tokenizer.ts`, `packages/core/src/modules/resources/queries.ts` | SQLite FTS5 shadow tables 识别/损坏拒绝/升序 `bm25()` + PG `tsvector` + 重复/并发启动测试 |
| AC-004 | `packages/core/src/modules/discovery/chunking.ts`, `apps/server/src/jobs/file-processing-worker.ts` | 5 种文档与 `file_extracts` 分块锚点测试、`parent_key` 去重与历史引用完整性测试、知识册排除测试 |
| AC-005 | `packages/search-host/src/*`, `apps/server/src/services/search/meilisearch-provider.ts` | 统一 `chunkSearchSource`、`swapAlias` 原子切流、标准 `filterableAttributes`、版本/能力探针测试 |
| AC-006 | `apps/server/src/routes/search.ts`, `packages/core/src/modules/discovery/search-acl.ts` | 1,500+ 文档无截断检索、过取翻页、撤权/回收站零泄露与新授权最终可检索测试 |
| AC-007 | `apps/server/src/services/search/chunk-embedder.ts`, `apps/server/src/routes/search-embeddings.ts` | 防抖增量跳过、ACL 变更零向量重算、内网模型模拟、计量记录与旧状态机退役测试 |
| AC-008 | `apps/server/src/routes/{search,files}.ts`, `packages/core/src/modules/discovery/{search-intent,search-reconciliation}.ts` | AI/Hybrid 语义召回保留、`requireEvidence` 保留、`distinct: "parent_key"` 返回契约与分块对账测试 |
| AC-009 | `apps/server/src/services/rag/*`, `apps/server/src/routes/rag.ts` | `rag_enabled=0` 默认拦截、独立鉴权范围、ACL 复核、`maxChunksPerSource` 与邻近块扩读测试 |
| AC-010 | `apps/server/src/routes/ai-mcp.ts`, `apps/server/src/services/ai/{knowledge-search,runner}.ts` | 存量 `grant_mode="all"` MCP 不自动放行新工具、显式授权后 `rag_retrieve`/`document_outline` 可用 |
| AC-011 | `apps/server/src/services/ai/rerank.ts`, `apps/server/src/services/rag/{service,query}.ts`, `packages/core/src/modules/ai/config.ts` | Rerank 默认关闭/超时降级/计量、`rag/query` 提示注入隔离与引用校验、`/similar` 权限过滤测试 |
| AC-012 | `apps/web/src/features/search/*`, `packages/i18n/*`, `docs/*` | Web 管理端与搜索页隔离浏览器验收、`pnpm check`、`pnpm sdd:check`、`pnpm docs:check` |

## Validation and recovery

- **隔离验证**：使用独立临时 SQLite、PostgreSQL 17/18 独立 schema 以及测试 Meilisearch 实例（版本 `>= 1.10`）；禁止在用户文档或生产索引上执行重建与测试。
- **证据目录**：所有原始日志、JSON 报告与浏览器截图统一输出至 `artifacts/verification/112-meilisearch-search-and-light-rag/`。
- **备份与恢复**：
  - 升级前备份数据库（含 SQLite WAL）、文件卷及 `DOCA_CREDENTIAL_MASTER_KEY`。
  - 启动结构协调在结构锁事务内执行，任一检查失败整体回滚。
  - Meilisearch 新分块索引构建失败时保留原 alias 与数据，搜索维持 DB FTS 兜底；管理员修复后可重试重建。
  - 不支持新旧版本混跑与直接降级；如需回退须停止新服务写入、保全新增数据并基于升级前备份另行评审恢复方案。

## Phase 3 implementation boundaries

Search continues to expose IDs only. For RAG, read the authorized shortlist's indexed hashes in one batch under matching Meilisearch index timestamps. If the index changed during ranking and lookup, retry once per retrieval mode. Reject stale ordinals, recheck live content and access for each chunk, and return only the current host projection. This does not change the index configuration. Resolve references using a unique matching heading, hash and short fingerprint, allowing the ordinal to move. Ambiguous or changed references return 409 and inaccessible sources return 404.

Reuse the existing SearchHost chunk source and projection hashes. Check the live actor, site switch, capability, tool scope and source permissions before releasing text, including neighbors. Count neighbors toward per-source and global limits. Keep retrieval independent of assistant runtimes. Use a dedicated authenticated citation check for stale anchors and never relocate by heading alone. Do not mint a new API key or grant direct HTTP access to MCP credentials.

Keep existing storage formats and derive the enriched citation from live authorized chunks. Preserve the DB-only keyword path for SDD 111. Centralize explicit MCP tool grants for the catalog, settings and calls. The settings UI only changes the dedicated retrieval switch. Verify disabled and revoked access, limits, stale references, empty and selected scopes, existing MCP services, true engine retrieval and administrator settings with isolated data.

## Phase 4 implementation boundaries

- AC-011 在 `services/rag/query.ts` 组织问答。在发往所选文本模型前和输出前复查来源。系统指令与不受信任的证据分离，无工具或历史会话。仅在整份结构化回答校验后发送带编号的纯文本与引用。流式响应支持断开取消，共用查询向量只在最后一位等待者取消时中止。
- `services/ai/rerank.ts` 只接收核权后的候选，外发前检查模型配置与授权。两秒内未取得完整合法排序则保留召回顺序。使用宿主计量，重排保留助手任务归属，问答、重排忽略供应商用量中夹带的原始文本。
- `services/search/similar.ts` 使用真实分块向量检索并复核两端与隐藏关系，语义推荐最多六条，另合并当前可见的整理关联。语义路径避开全量候选扫描，未启用向量时沿用原词项路径。图谱与主题不复用过时的语义分数。
- AC-012 在宿主管理界面独立配置问答、检索与重排，呈现外发确认、进度与诊断。搜索结果页使用有界来源列表和现有 `find` 路由，定位同名标题时可能匹配首个结果。无需新增编辑器接口、安装器或独立代理。
- 在现有代际增加已单独确认的问答开关，默认关闭。复用已有重排模型 ID，旧配置不自动获得可选标记。按[升级约定](../../docs/database-schema-evolution.zh-CN.md)执行原子协调、备份与恢复。验证证据保存在 `artifacts/verification/112-phase4/`。

## References

[Doca SDD Workflow](../../docs/sdd.md) · [Module Index](../../docs/sdd-module-index.md) · [Database Schema Evolution](../../docs/database-schema-evolution.zh-CN.md) · [HTTP API](../../docs/api.md) · [MCP](../../docs/mcp.md)
