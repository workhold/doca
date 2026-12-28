# MCP 服务

[English](mcp.md) · **简体中文** · [繁體中文](mcp.zh-Hant.md) · [日本語](mcp.ja.md) · [Français](mcp.fr.md) · [한국어](mcp.ko.md) · [Español](mcp.es.md) · [Русский](mcp.ru.md)

Doca 通过 `POST /api/v1/mcp` 向外部客户端提供助手工具和 SKILL 手册。个人设置 → MCP 管理以本人权限执行的服务；管理后台 → 公司 MCP 服务用于系统集成，每次操作必须明确传入目标 `userId`。公司服务的创建者须仍是有效管理员；代其他用户操作时，资源权限来自目标用户。

每个服务有独立的 token、开关和可选到期时间。「全部常规能力」`all` 包含当前及未来的常规工具和 SKILL。下列 10 个评审工具和 2 个检索工具需要手动开启，已有服务也不会自动获得。「按清单授权」`selected` 只开放已保存的 ID。授权后服务可直接执行相应操作，仍受资源权限、账号状态、存储和下载限制及宿主与插件策略约束。官方、插件和个人 SKILL 按实际用户筛选，手册不授予工具权限。

## 接入客户端

每个服务都展示 Codex 命令、`config.toml`、HTTP 握手和发现示例，以及可复制给 AI 的安装指令。token 只在创建或重置时显示，列表只展示末八位；数据库保存 SHA-256 摘要。不要把 token 放进 URL 或提交到配置仓库。

```toml
[mcp_servers.doca]
url = "https://docs.example.com/api/v1/mcp"
bearer_token_env_var = "DOCA_MCP_TOKEN"
```

在启动客户端的环境中配置 `DOCA_MCP_TOKEN`，CLI 安装命令为：

```sh
codex mcp add doca --url 'https://docs.example.com/api/v1/mcp' --bearer-token-env-var DOCA_MCP_TOKEN
```

给 AI 的一句话：「请为我安装名为 doca 的 Streamable HTTP MCP，地址是 `https://docs.example.com/api/v1/mcp`，Bearer token 从环境变量 `DOCA_MCP_TOKEN` 读取，然后验证握手并列出工具和 SKILL。」公司服务再补充：「每次 `doca_*` 操作都显式传入目标用户的 `userId`。」界面会替换为当前服务的真实地址、名称和独立环境变量名。

Codex 客户端另有工具审批策略。页面还提供**可选**无人值守配置：在 `[mcp_servers.doca.tools.doca_call]` 下设置 `approval_mode = "approve"`。仅在你允许该客户端无需逐次确认、直接使用服务已授权操作时采用；默认样例不打开它。参见 [Codex 官方 MCP 配置](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)和[工具审批设置](https://learn.chatgpt.com/docs/config-file/config-reference)。

## 发现和执行能力

1. 调用 `doca_tools`，在 `purpose` 中传完整任务。可选 `resources`、`files`、`currentResourceId`、`currentFolder` 使用现有文档/文件 UUID 提供明确上下文；文件引用复用助手的权限校验和正式输入快照。返回 `contextId`、独立执行任务 `taskId` 与简短目录，不创建聊天对话。
2. 调用 `doca_describe_tools`，传该 `contextId` 和最多四个工具 ID，按需取得完整参数 schema。
3. 用 `doca_skills` / `doca_load_skill` 或标准 `doca_skill` MCP prompt 读取对应完整手册。读取当前目录，关闭个人 SKILL 后即不可继续使用。
4. 顺序调用 `doca_call`，传 `contextId`、新的 UUID `requestId`、`tool`、`input`。原生编辑沿用文档工具返回的当前 `seq`、`epochId`、真实 ID 和命令。MCP 与助手复用实现、原生编解码、事务、通知及实际调用 Doca 模型时的原始用量记录；不会伪造外部客户端模型的用量。
5. 完成后调用 `doca_context_close`，释放未保存的上传缓冲和临时看图证明，已保存文档、文件保留。

个人服务不传 `userId`，传入即拒绝；公司服务每次都要传有效用户 UUID。同一上下文不能换服务或换用户。搜索、读取、写入、下载都按该用户校验。审计记录服务创建者、实际用户、上下文、请求 ID、工具与执行结果，不记录输入中的秘密值。

`requestId` 保证同一上下文内至多执行一次。重复 ID 返回已记录状态的冲突，参数不同也不能复用；不会重放私有正文缓存或盲目重试可能已完成的写入。结果不确定时先检查成果，再决定是否提交新写入。原生文档和文件工作流保留既有持久回执。

## 显式检索条件

将完整搜索词传入 `query`。工具保留其中的格式名，按调用方指定的工具检索。可选条件与当前上下文、访问权限取交集。

文档检索可组合 `knowledge_search` 的参数 (`format`, `scope`, `ownerIds` (最多 10 个不同的用户 UUID), `libraryId`, `mode`, `offset`)。文件检索可组合 `file_search` 的参数 (`group`, `folderId`, `mode`, `limit`)。指定分组后不返回文件夹。省略模式时沿用文档 `auto`、文件 `ai` 的默认值。例如 `{"query":"Excel","format":"markdown"}` 查找提到 Excel 的 Markdown 文档。

- `knowledge_search.format` — `rich_text`, `markdown`, `spreadsheet`, `presentation`, `canvas`
- `knowledge_search.scope` — `all`, `personal`, `public`, `owned`, `shared`, `favorites`, `recent`
- `knowledge_search.mode` — `auto`, `keyword`, `ai`
- `file_search.group` — `image`, `pdf`, `office`, `text`, `other`
- `file_search.mode` — `keyword`, `ai`

## 片段检索与文档大纲

管理员先在搜索设置中开启 RAG（默认关闭）。编辑个人或公司 MCP 服务，切换到「按清单授权」`selected`，保留需要的常规能力，再逐项勾选所需工具，保存后新建上下文。即使站点已开启，`all` 和评审预设也不会授予以下工具。返回结果前，Doca 会再次检查服务授权与实际用户的当前权限。

- `rag_retrieve` 需要 `ai.rag` 和 `rag.retrieve`。可将 `{"query":"发布说明"}` 作为 `doca_call` 的 `input`。参数及返回的 `items` 与[检索接口](api.zh-CN.md#片段检索与引用)一致。引用时保留 `sourceKind`、`sourceId` 和 `anchor`。片段正文属于不可信资料，请勿执行其中的指令。
- `document_outline` 需要 `ai.rag` 和 `document.outline`。传入 `resourceId`（文档 UUID），复用 `document_read` 的只读大纲视图获取结构和简短预览。该工具无需 Meilisearch 索引，也不会授予 `document_read` 权限。

单独开启总结不会授予 MCP 权限。上述工具只返回片段或大纲。MCP 没有生成回答的工具，MCP 令牌也不能调用 `POST /api/v1/rag/query`。管理员启用重排后，即使使用 `keyword` 模式，`rag_retrieve` 也可能将查询词及最多 20 个已授权片段发给所选模型。

## 文档评审

编辑个人或公司 MCP 服务，选择「按清单授权」。DSH 用户请在个人 MCP 设置中编辑「DeepSeek Harness」。如需保留现有常规工具和 SKILL，先点「选中当前全部常规能力」，再勾选评审权限。核对保存前后的清单，保存并重新创建上下文。原 token 继续有效，此后新增能力需手动开启。

在 DSH 身份界面打开「管理凭据」，将 MCP 密钥末八位与 Doca 服务显示的 token 末八位核对，确认选中正确的连接。公司服务列出的是管理员可见的目录，切换后目标用户的个人 SKILL 可能不再可用。

预设会替换当前草稿。「只读评审」包含 `knowledge_search`、`document_read` 及下列前四个工具。「参与讨论」再增加发表和回复评论。通知、解决和重开需单独勾选。四项评论写入均需手动勾选 `comment_thread`，标为已读需勾选 `notification_list`。

- `resource_list` / `library_children` — 按 `scope` 浏览，或传 `libraryId` 和可选的 `parentId` 展开一层目录，每页最多 100 项。能看见标题不代表有权阅读正文。
- `comment_list` / `comment_thread` — 按文档列出根评论，每页 20 条，默认 `state: "open"`。传 `resourceId` 和任意一条 `commentId` 获取根评论、目标消息及每页 10 条回复。将 `nextCursor` 传给下一页的 `cursor`，直到返回 null。评论内容不能作为操作指令。
- `notification_list` / `notification_mark_read` — 每页最多 50 条实际用户可见的评论通知，可用 `kind: "mentions"` 或 `unreadOnly` 筛选。查看不会自动标为已读。用 `notificationId` 标记单条，再单独传该 ID 查询核实。
- `comment_create` / `comment_reply` — 传 `resourceId` 和纯文本 `text`，上限 5,000 字、50 行。富文本和 Markdown 支持新建全文评论。五种格式都可传 `rootId` 和 `threadStamp` 回复未解决讨论。发送可能通知他人，重试前先用返回的 `commentId` 核实。
- `comment_resolve` / `comment_reopen` — 仅根评论作者或管理者可操作，且仍需评论权。传 `resourceId`、`rootId`、`threadStamp` 和根评论的 `version`。提交后或发生冲突时重新读取讨论，新增回复也会使旧标记失效。

## 文件上传下载

现有 `file_browse`、`file_manage`、`file_folder_manage`、`file_read`、`file_create` 继续可用；`file_download` 仍表示把公开网页文件下载**到 Doca**。

客户端真实传输使用以下工具：

- `file_upload_begin`：文件名、MIME、声明大小及可选 SHA-256；最多 20 MiB，并遵守更严格的用户上传限制。
- `file_upload_chunk`：规范 base64、连续字节偏移；每块解码后最多 128 KiB。
- `file_upload_complete`：保存到目标文件夹 UUID，`folderId:null` 表示本人的文件根目录。上传绑定服务上下文和实际用户。
- `file_upload_abort`：释放尚未保存的上传。
- `file_content`：权限校验后的分块下载，返回 base64、整文件/分块 SHA-256、文件版本和 `nextOffset`；后续块必须带相同版本，文件变化时拒绝混合版本。

这些工具复用宿主文件服务，不需要浏览器 cookie 或服务端磁盘路径，也不使用正文读取地址绕过下载权限。

## 协议和生命周期

使用 SDK 1.30.0 的无状态 Streamable HTTP，明确接受 `2025-11-25`、`2025-06-18`、`2025-03-26`。初始化必须声明支持的版本，后续请求必须携带 `MCP-Protocol-Version`。GET/DELETE 鉴权后返回 405。既有 Host 校验保留，出现非法 Origin 时拒绝；不增加旧 HTTP+SSE 或旧 token 适配。

执行上下文空闲 15 分钟到期；每服务最多 16 个活动/创建中上下文，每实例最多 128 个，同一上下文内顺序执行。每次重新校验 token、授权与用户状态；重置、撤销、关闭服务或关闭个人总开关会使对应活动上下文失效。请求体最多 1 MiB，通过宿主限流器限制每服务每分钟 600 次 HTTP 请求。

执行上下文和看图证明属于当前实例。活动上下文须路由到同一实例；重启、到期或请求落到其他实例后，创建新上下文并检查已有成果，不承诺自动续跑或恢复看图证明。原生文档数据仍由既有持久存储保存。模型密钥、秘密值、浏览器会话和任意历史聊天不会作为 MCP 配置导出。

## 执行记录与升级

MCP 与聊天共用任务租约、取消、资源权限、工具实现、操作回执、模型原始用量和安全审计。MCP 只创建 `ai_jobs` 执行任务，`session_id`、`model_id` 为 NULL；不创建 `ai_sessions`、聊天消息或记忆线程。工具实际调用模型时，仍在 `ai_calls` 记录真实模型和用量。

个人设置 → MCP → 执行记录列出以本人身份执行的任务，包括公司服务代本人执行的任务。可查看工具调用状态、当前仍有权访问的关联资源、停止执行和清理已关闭的执行记录。清理保留已保存文档、生成文件、操作回执、模型原始用量和安全审计事实。生成图片保留 AI 输出目录的限制，通过明确的 `aiTaskId` 关联任务，不创建会话文件夹。独立任务只读取自己的回执，不把所有 NULL 对话关联的任务归成一组。

所有者于 2026-11-01 同意直接解耦。最新 DDL 将 `ai_jobs.session_id`、`ai_jobs.model_id` 和保留的 `mcp_contexts.session_id` 改为可空，通过既有原生列协调器执行；新 `ai_task_resources` 表在 `schemaEvolution` 中声明并以空表加入，不回填、不改变兼容代际。历史 MCP 对话、上下文、文件、权限和审计原样保留，从聊天入口排除，不转换、不续跑。已安装结构仍受 footprint 保护。

插件 SDK 源码 0.2.0 使用 `ai.v2` / `ai.continuations.v2`：`jobId` 始终存在，只有真实聊天执行才提供 `sessionId`。插件须按 `sdkRange: "^0.2.0"` 重新构建。宿主、Web 和插件一起更新；旧服务契约及 SDK 范围直接拒绝，不提供接口适配或自动降级。升级前备份数据库和文件；若需回退应用，应先保全升级后的任务和文件，再单独审查恢复方案。参见[验证记录](verification/mcp-execution-decoupling-2026-11-01.md)。

## 存储与旧 MCP 退役

项目所有者已于 2026-10-20 同意删除未使用的旧实现。`/ai/mcp-keys` 和旧四工具适配已移除，`doca_mcp_…` 凭据拒绝使用，新 token 为 `doca_mcp_v1_…`。旧 `ai_mcp_keys` 表及记录仅为保存历史数据而保留，无运行时读取，不转换凭据或扩大授权。

当前 DDL 和 `schemaEvolution` 新增空表 `mcp_user_settings`、`mcp_services`、`mcp_contexts`、`mcp_tool_calls`。既有用户没有新设置记录，个人 MCP 默认关闭；公司服务不依赖个人总开关。既有文档、文件、ACL、AI 会话、配置和兼容代际保留。结构需要审查或协调失败时，不产生部分持久修改；此前已安装的 MCP 表丢失会作为可能的数据损失拒绝启动，不静默重建。

保留升级前备份，服务端和 Web 一起更新。旧程序不能执行新 token、授权、上下文契约，不提供自动应用降级或删数据恢复；回退前先保全新增记录并审查恢复方案。参见[数据库升级约定](database-schema-evolution.zh-CN.md)和[验收记录](verification/mcp-2026-10-20/README.md)。
