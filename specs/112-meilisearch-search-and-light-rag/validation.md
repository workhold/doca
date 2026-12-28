# Validation: 基于 Meilisearch 的统一搜索优化与轻量 RAG 系统

**Spec**: [spec.md](./spec.md)
**Result**: partial

## Scope

- 创建日期：2026-12-28。
- 基线版本：Doca `0.3.39`，数据库兼容代际 `doca-2026-10-12-book-payload-storage-v1`。
- 计划验证环境：隔离临时 SQLite、PostgreSQL 17/18 独立 schema、测试 Meilisearch 实例（`>= 1.10`）、隔离合成文档与测试账号（禁止使用用户文档或生产索引）。

## Acceptance results

| Acceptance ID | Command or observation | Result and limits |
| --- | --- | --- |
| AC-001 | `knowledge-records`、`folder-sharing`、`search-fallback-ranking` | 通过。匿名、无权、撤权后读者快照尚未刷新、移入回收站、图谱旧关联、目录内受限正文均有负向检查。分享和发布后文件投影重新入队。 |
| AC-002 | `database-schema`、`schema-reconciliation`、`schema-reconciliation-postgres`、`schema-column-alignment`、0.3.39 建库升级 | 结构与历史数据保留通过。Phase 2 在隔离库移除两张旧表后完成管理、重建、向量写入和查询测试，旧配置未转换。 |
| AC-003 | `search-fallback`、`search-fallback-ranking`、`search-fallback-schema`、`search-ranking`、`search-engine`、`search-filters` | SQLite、PostgreSQL 17 和 18 验证了真实查询与重启。正文末尾、重复词、英文 OR、标题与正文跨列、普通知识库标题、206 条三页排序、单字与纯符号、增量删除与回滚、错误对象拒绝均有覆盖。 |
| AC-004 | `discovery-chunking`、`knowledge-records`、`search-ranking`、`files` | 5 种格式使用合成文本投影。覆盖长段续切、标题锚点、提取结果保留、附件投影与多位置访问、知识册排除、ACL 变化保留向量状态及正文变化清空状态。 |
| AC-005 | `search-host-overfetch`、`meilisearch-provider-chunks`、`meilisearch-provider-live`、`search-chunk-lease` | 通过。实际测试 Meilisearch 1.59.0 的能力探测、独立索引、原子切换与向量保留。低版本和缺失能力使用模拟 HTTP 测试，未逐版验证 1.10 起的所有发行版。 |
| AC-006 | `search-chunk-source`、`search-chunks-live`、`search-engine`、`search-filters` | 通过。实际索引 1,502 篇文档及两份同对象文件，核对尾部命中、授权后新增、撤权和回收站即时不可见、ACL 最终收敛及文件副本隔离。独立引擎用例跨过 1,500 个不可返回的候选。 |
| AC-007 | `search-embeddings`、`ai-embeddings`、`search-chunk-sync`、`search-embeddings-ui`、Chrome | 通过。真实引擎与本地模拟模型组合验证编辑静默、权限变化不重新计算向量、缓存、计量、失败降级及关闭模型。未调用外部收费模型。 |
| AC-008 | `search-intent`、`search-chunk-sync`、`search-reconciliation`、`files`、`ai-session-file-folders` | 通过。受控向量让 vehicle 命中 Automobile，验证无字面交集时的取舍和文档及文件锚点。查验附件证据、过期授权、异常清单、过期租约、重试与切换失败。 |
| AC-009 | 计划执行 `rag_enabled=0` 默认拦截、独立鉴权作用域、`POST /api/v1/rag/retrieve` 实时 ACL 复核与 `maxChunksPerSource`/邻近块测试 | pending（Phase 3 待执行） |
| AC-010 | 计划执行存量 `grant_mode="all"` MCP 不自动放行新工具、显式授权后 `rag_retrieve`/`document_outline` 与无 Mastra 耦合测试 | pending（Phase 3 待执行） |
| AC-011 | 计划执行 Rerank 默认关闭/超时降级/计量、`POST /api/v1/rag/query` 提示注入隔离与引用校验及 `/similar` 权限过滤测试 | pending（Phase 4 待执行） |
| AC-012 | 计划执行管理端与搜索页隔离浏览器验收、`pnpm check`、`pnpm sdd:check`、`pnpm docs:check` | pending（Phase 4 待执行） |

## Evidence and exclusions

### Phase 1

本地验证基于 `f1edcfd2` 的隔离工作区，使用 Node.js 24.22.3、pnpm 11.25.0 和合成账号。证据根目录为 `artifacts/verification/112-meilisearch-search-and-light-rag/`。没有操作用户文档或生产索引。

- 修复前复现了 PostgreSQL 跨字段及库标题漏检、SQLite 已安装对象丢失时校验通过、已回收文档的旧关联显示标题、匿名读取图谱触发索引补建、已绑定知识册的旧标题仍被搜索。对应日志见 `pg-first.log`、`schema-guards-red.log`、`graph-red.log`、`graph-anon.log`、`book-binding-red.log`。
- SQLite 3.53.4 使用 `pnpm exec vitest run tests/search-fallback*.test.ts tests/search-ranking.test.ts tests/search-engine.test.ts tests/search-filters.test.ts tests/schema-column-alignment.test.ts tests/knowledge-records.test.ts tests/discovery-chunking.test.ts tests/files.test.ts tests/folder-sharing.test.ts tests/database-schema.test.ts tests/schema-reconciliation.test.ts --maxWorkers=1`，13 个文件 83 项通过，跳过 5 个 PostgreSQL 专用用例。见 `closeout/verified-sqlite.log`。
- PostgreSQL 17.12 和 18.7 使用独立的本地 Unix socket 实例，每个用例用独立 schema。指定 `DOCA_TEST_POSTGRES` 后运行 `pnpm exec vitest run tests/search-fallback*.test.ts tests/search-ranking.test.ts tests/search-engine.test.ts tests/search-filters.test.ts tests/schema-column-alignment.test.ts tests/schema-reconciliation-postgres.test.ts --maxWorkers=1`。每个版本 8 个文件 36 项通过，跳过 8 个 SQLite 专用用例。见 `closeout/verified-17.log` 和 `closeout/verified-18.log`。
- 使用 `git archive 3aecfca5 packages/db` 提取 `v0.3.39` 数据库代码，由旧版 `openDatabase` 建库并写入合成数据。三种引擎版本均用两个独立连接并发启动候选版本，关闭重开，验证用户、资源、正文、片段、搜索设置及两张旧 Embedding 表共 7 张表的原字段值，核对新列默认值与跨字段检索。清空隔离样本的派生索引内容后显式重建，结果恢复。见 `upgrade.mts` 与 `closeout/verified-upgrade.log`。本轮未启动旧版完整应用，也没有模拟物理磁盘损坏。
- 中间一轮在全量测试尚在运行时新增了知识册绑定回归，`review-full.log` 记录 1 个标题断言失败。同期开启的 PG 17 回归中，资产列升级和 206 行排序超时。后者在单独运行时也能复现，`plan17.log` 显示外层从全文命中开始，内层重复执行资源权限计算。改为仅在可能返回知识库的查询中按非空主键集合排除知识册。PG 17 和 18 的 206 条合成首屏（含计数、同步、执行计划采集）分别用时 248 ms、252 ms，标题模式分别用时 356 ms、344 ms。见 `plan-17-regular.log`、`plan-18-regular.log` 和对应的 `titles` 日志。资产列用例在独立复跑时通过，没有调整测试超时或断言。
- SQLite 定位实验见 `fts-sqlite-cast-explain.log`。直接按两个未索引字段删除会扫描全表。改为按整数 rowid 范围定位后复核完整来源 ID，冲突、同一对象的多个副本和批次边界均有用例。该实验只测查找与删除，不能代表端到端吞吐。
- Phase 1 复审中，PostgreSQL 持锁测试复现了另一来源的更新被阻塞，以及显式重建与同步先在行上相互等待，见 `closeout/pg-red.log`。修复后使用两个事务验证了未锁定的键先提交、搜索等到结果完整、另一事务已提交的索引行版本保持不变、重建先等待队列锁。可串行化隔离下也可能发生重试，本次未测量生产写放大倍数。
- SQLite 重现知识册绑定残留，以及同一 rowid 范围内同键重复行在更新和删除后的残留。还发现 `Intl.Segmenter` 可能将 `notes.txt` 作为一个单词，导致有效文本全部丢失。见 `review3-book-duplicates-red.log` 和 `review3-file-tokens-red.log`。修复后两种数据库均验证绑定与解绑、只更新配置时不入队、共享文件副本隔离以及文件名和扩展名检索。SQLite 另验证同一范围内其他来源不受影响。
- 知识册旧投影的失败用例见 `book-projection-red.log`。重建后清理同 ID 文档的旧片段和双向自动相似关系，保留同 ID 文件、人工关系及历史反馈。使用受控 `KnowledgeIndexer` 验证删除通知和重复重建，未实连远端索引。
- 复审后按顺序运行 `pnpm typecheck` 与 `pnpm test --maxWorkers=4`。PDF 通过 `DOCA_PDF_PYTHON` 指向隔离的 WeasyPrint 70.0。401 个测试文件通过、3 个文件跳过，4,056 项通过、16 项跳过、0 项失败。默认环境跳过的 3 个新增 PostgreSQL 并发用例均已在两个版本上单独通过。前后核对了 28 个变更源码、工作流、清单及测试文件的摘要。见 `closeout/type.log`、`closeout/full.log`、`closeout/sources.sha` 与 `closeout/sources-after.log`。复审前的基线见 `stable-full.log`（4,050 项通过、13 项跳过）。
- 另通过 `pnpm sdd:check`、PR 分类与验收引用检查、`pnpm docs:check`、`pnpm test:docs`（6 项）及 `git diff --cached --check`。
- 提交后 PostgreSQL 17 和 18 的 `0.2.29` 旧库回归在 `search_settings` 失败。原校验将旧行和包含新增字段的完整行直接比对。修订的 `scripts/verify-mcp-execution-decoupling.mts` 在旧版本中写入自定义搜索配置和真实片段，显式核对 4 个设置字段及 8 个片段字段的新增默认值，保留全部历史列的整行校验。隔离运行 `DOCA_QA_ISOLATED=1 pnpm exec tsx scripts/verify-mcp-execution-decoupling.mts <sqlite|postgres>`，在 SQLite、PostgreSQL 17.12 和 18.7 上均先复现再通过 138 张表、三次重复或并发启动及异常拒绝校验。见 `deploy-ci/red-*.log` 和 `deploy-ci/check-*.log`。此补充仅修改验证脚本与本记录，应用代码与上轮全量测试相同。
- 分块沿用每来源最多 40 块。全文索引独立读取原始文本，不受该上限影响。未进入 Phase 2，未执行外部模型调用或真实 Meilisearch 新分块索引切换。

### Phase 2

本阶段以合入 #322 的 `d6361f8f` 为基线。使用合成数据、本机隔离服务和临时数据库。原始证据放在 `artifacts/verification/112-phase2/`。

- `TEST_DOCA_CHUNK_MEILI` 和 `DOCA_TEST_MEILISEARCH_URL` 指向本机一次性 Meilisearch 1.59.0。分别运行宿主和引擎集成。模型通过受控 HTTP 响应返回测试向量。此实验验证调用路径、请求和返回契约，不衡量模型的真实召回质量。
- Chrome 159 在本地登录管理页，启用连接、选择已有模型并等待重建。检查 AI 搜索命中锚点与两条用量，390 像素宽度切回仅关键词后显式 AI 搜索提示未就绪。详见 `embedding/web-live.json` 和同目录截图。没有操作内部部署或用户文档。
- 首轮回归发现旧测试仍以文档 ID 代替分块 ID，模型用例读取了尚未完成的缓存与计量实现。已在隔离测试中改为实际分块、核对权限过滤和有效空结果。PostgreSQL 的测试改为逐轮等待后台事务提交，向量更新需等待非空的新回执才能判定成功。
- 对账曾绕过编辑静默期并向模型发送中间稿。新增用例要求只处理最后一次编辑。另用两个独立服务实例覆盖旧删除标记、配置变更、过期写入、清单损坏与退避重试。

- 文件范围的回归测试先复现了共享、公开、个人三个范围提前去重导致的漏搜。共享检索按文件所有者初筛，公开与个人检索对副本逐项复核所属目录，再按对象合并。另验证同时命中本副本的覆盖描述和存储对象原始描述，其他副本的私有描述不会参与本副本匹配。
- `pnpm build` 通过，Vite 提示存在大于 500 kB 的构建块。`pnpm check:dsh-doca` 通过，337 项成功、5 项跳过。DSH 在本轮仅执行插件的类型、测试和构建检查。
- `pnpm sdd:check`、`pnpm docs:check`、`pnpm test:docs`（6 项）、`pnpm docs:build`（8 种语言、874 份文档版本）通过。

- `pnpm typecheck` 和 `pnpm test:sdd`（13 项）通过。在 PostgreSQL 17.12、18.7 的私有 Unix 套接字实例上使用 `DOCA_TEST_POSTGRES` 和 `TEST_DOCA_CHUNK_MEILI`，执行 `pnpm exec vitest run tests/search-chunk*.test.ts tests/search-engine.test.ts tests/search-filters.test.ts tests/ai-embeddings.test.ts tests/search-embeddings.test.ts tests/search-reconciliation.test.ts tests/knowledge-records.test.ts tests/search-source-integration.test.ts tests/server-plugin-search.test.ts --maxWorkers=1`。两次均为 12 文件、56 项全部通过，见 `pg17-complete.log`、`pg18-complete.log`。测试工具仅将内存数据库用例切换到隔离的 PostgreSQL schema，显式文件路径的重启用例继续使用 SQLite。

- `pnpm test --maxWorkers=4` 使用 WeasyPrint 70.0，同时设置上述两个真实引擎测试变量。410 个文件通过，3 个文件跳过，4,080 项通过，16 项跳过，0 项失败。最终结果见 `full-verified.log`。早期的 `full.log` 和 `full-final.log` 分别记录旧配置测试及共享副本回归的失败，不作为成功证据。跳过项未计入通过数。

## Contracts and compatibility

- Phase 1 已更新 `docs/database-schema-evolution.md`、`docs/database-schema-evolution.zh-CN.md` 及数据库字段清单。Phase 2 同步更新数据库升级约束、API 与功能说明、SearchHost、文件检索和对账文档。MCP 工具维持原状。
- 兼容性单独确认状态：**已确认**。停用旧远端 Embedding 状态机、禁止新旧混跑与直接降级的具体决策见 [spec.md](./spec.md#compatibility-decision)。本轮覆盖至 Phase 2。
