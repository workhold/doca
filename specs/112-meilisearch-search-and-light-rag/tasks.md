# Tasks: 基于 Meilisearch 的统一搜索优化与轻量 RAG 系统

**Spec**: [spec.md](./spec.md)

## Phase 0 · SDD 建档与兼容性确认门禁

- [x] T001 调研现有搜索、分块、ACL、FTS5 协调、MCP 与 Meilisearch 集成现状，在 `specs/112-meilisearch-search-and-light-rag/` 建立 `spec.md`、`plan.md`、`tasks.md`、`validation.md` 并通过 `pnpm sdd:check` / `pnpm docs:check`。AC-001, AC-002, AC-003, AC-004, AC-005, AC-006, AC-007, AC-008, AC-009, AC-010, AC-011, AC-012.
- [x] T002 就 `spec.md`“Compatibility decision”中停用旧远端 Embedding 状态机、禁止新旧混跑与不支持直接降级的策略取得所有者明确书面确认（Phase 2 兼容性实现的前置条件）。AC-002, AC-007.

## Phase 1 · P0 授权修复、DB 演进、FTS 兜底与统一分块底座

- [x] T003 修复 `apps/server/src/routes/knowledge.ts` 中 `POST /api/v1/knowledge/rebuild` 与 `POST /api/v1/knowledge/related` 的前置认证与授权，补齐文件夹直接分享与公开发布的 ACL 索引失效事件，并新增匿名/无权/撤权/回收站负向测试。AC-001.
- [x] T004 在 `packages/db/src/schema.ts`、`packages/db/src/create-schema.ts` 中将 `search_embedding_task` 与 `search_embedding_models` 标记为 `@deprecated`（仅保全，运行时零读写）；通过 `schemaEvolution` 为 `knowledge_chunks` 新增可空 `parent_key`/`format`/`library_id`/`heading`/`acl_hash`/`vector_fingerprint`/`vector_synced_at`/`vector_error` 列，为 `search_settings` 新增 `embedding_model_id`/`rerank_model_id`/`rag_enabled`（默认 `0`）/`chunk_index_version` 列，并添加运行时零读写废弃表的断言测试。AC-002.
  - Phase 1 完成 DDL、类型和文档标记，Phase 2 的 T009 完成旧路由退役与隔离库移除两表后的运行时测试。
- [x] T005 在 `packages/db/src/search-tokenizer.ts` 统一索引分词并分离两种查询语法。通过 `search-fallback.ts`、`create-schema.ts` 与协调器管理 SQLite FTS5、PostgreSQL 生成向量列、GIN 和变更队列。文档与文件共享全文查询，覆盖普通知识库标题、跨字段命中和完整分页排序键。验证三种引擎版本的升级、重复与并发启动、增量更新和受控对象异常拒绝。AC-003.
- [x] T006 新增统一结构化分块器 `packages/core/src/modules/discovery/chunking.ts`（覆盖 5 种在线文档编辑器与 `file_extracts`），在 `apps/server/src/jobs/file-processing-worker.ts` 提取完成后触发分块投影；保持文件 `source_kind = "file"` 与 `source_id = file_item.id`，写入 `parent_key = "file_obj:<storage_object_id>"`，排除知识册并验证 `knowledge_feedback`/`knowledge_links` 引用完整性。AC-004.
  - Phase 1 复审补充了 PostgreSQL 并发认领与重建互斥、SQLite 重复行清理、知识册绑定变更与旧投影清理、文件名分词用例。将回归纳入现有应用及数据库检查。AC-003, AC-004.

## Phase 2 · `SearchHost` 扩展、Meilisearch 统一分块索引与宿主向量化

- [x] T007 扩展 `packages/search-host/src/types.ts` 与 `search-host.ts` 支持 `filter`、`distinct`、`vector`、`offset` 及过取续翻页；在 `apps/server/src/services/search/meilisearch-provider.ts` 注册独立 alias 的 `chunkSearchSource`（标准字符串数组 `filterableAttributes` 含 `parent_key` 与 `reader_ids`、`swapAlias` 原子切流、运行时检查 Meilisearch `>= 1.10` 及 `userProvided`/`distinct`/`hybrid`/`/similar` 能力且不阻塞启动）。AC-005.
- [x] T008 实现 `packages/core/src/modules/discovery/search-acl.ts`（保持扁平 `reader_ids` 语义、不加 `denied_ids` 与组前缀、计算 `acl_hash`），改造 `apps/server/src/routes/search.ts` 改为正向 `reader_ids` 预过滤 + 过取 + 批量实时 `authorize()` 复核，移除 1,000 篇 `candidateIds` 硬限制并验证 1,500+ 文档及撤权/回收站/新授权场景。AC-006.
- [x] T009 新增 `apps/server/src/services/search/chunk-embedder.ts`（编辑静默防抖、`content_hash` + 模型指纹 `vector_fingerprint` 增量跳过、ACL 变更零向量重算、内网/私有模型支持、AI 用量计量与短时查询向量 LRU 缓存）；退役 `apps/server/src/routes/search-embeddings.ts` 远端 embedder 异步状态机与 `documentTemplate` 路径，验证升级降级与提示行为。AC-007.
- [x] T010 移除 `apps/server/src/routes/search.ts` 与 `packages/core/src/modules/discovery/search-intent.ts` 中 AI/Hybrid 模式下的 `textMentionsTopic` 字面硬过滤（保留 `requireEvidence` 约束），启用搜索框 `distinct: "parent_key"` 返回 `matchedHeading`、`matchedAnchor` 并保持 `/api/v1/search/documents` 与 `/api/v1/files/search` 基础返回结构兼容；更新 `packages/core/src/modules/discovery/search-reconciliation.ts` 核对分块与 `acl_hash`。AC-008.

  - 公开和个人目录的文件归属由宿主实时判定。这两个范围先按 `source_id` 对每份副本取最佳分块，宿主复核后按存储对象合并，避免同一对象的其他副本占用结果。AC-006, AC-008.

## Phase 3 · 独立轻量 RAG 检索层、对外接口与安全 MCP 授权

- [ ] T011 在 `apps/server/src/services/rag/` 下新建与 Mastra 解耦的 `RagProvider` 接口、`MeilisearchRagProvider` 与 `RagService.retrieve`；新增 `apps/server/src/routes/rag.ts` 暴露 `POST /api/v1/rag/retrieve`（`rag_enabled` 默认 `0`，使用独立会话或 RAG 作用域鉴权，支持 `maxChunksPerSource`、`includeNeighbors`、实时 ACL 复核与稳定锚点）。AC-009.
- [ ] T012 升级 `apps/server/src/services/ai/knowledge-search.ts` 并新增 `rag_retrieve` 与 `document_outline` 宿主工具，接入 `apps/server/src/services/ai/runner.ts` 与 `apps/server/src/routes/ai-mcp.ts`；新增独立 capability / 显式授权门禁并测试存量 `grant_mode = "all"` MCP 服务不会自动获得新工具。AC-010.

## Phase 4 · Rerank、受控问答、相关推荐、UI 与全量验证

- [ ] T013 在 `packages/core/src/modules/ai/config.ts` 新增可选 `rerank` / `rerankModel`（默认 `NULL`）并实现 `apps/server/src/services/ai/rerank.ts`（外发提示、超时回退 Hybrid、用量计量）；在 `RagService` 与 `routes/rag.ts` 增加独立开关控制的 `POST /api/v1/rag/query`（提示注入隔离、引用校验、流式取消）；在稳定分块检索之上接入 Meilisearch `/similar` 替换 `packages/core/src/modules/knowledge/service.ts` 的 300 条暴力相关推荐。AC-011.
- [ ] T014 更新 `apps/web/src/features/search/`（管理端 Embedding/Rerank/能力诊断/分块进度与旧配置停用提示，搜索页命中章节/锚点跳转与按需「AI 总结结果」）及 `packages/i18n/`；同步更新 `docs/api.md`、`docs/mcp.md`、`docs/file-rag-wiki-design.md`、`docs/database-schema-evolution.md`、`docs/database-schema-evolution.zh-CN.md`；执行隔离 SQLite、PostgreSQL 17/18、Meilisearch、浏览器端到端验收以及 `pnpm check`、`pnpm sdd:check`、`pnpm docs:check`，将实际命令、版本、结果与限制记入 `validation.md`。AC-012.

## References

[Doca SDD Workflow](../../docs/sdd.md) · [Module Index](../../docs/sdd-module-index.md)
