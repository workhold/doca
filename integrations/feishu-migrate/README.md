# Feishu migration plugin

**English** · [简体中文](#飞书迁移插件)

This plugin migrates supported Feishu Wiki/docx pages and standalone spreadsheets into Doca. It runs as an independent Doca plugin and uses the public Plugin SDK, host-managed plugin storage, authenticated Doca HTTP APIs, and Doca's built-in identity and permission checks. It requires no Doca core changes.

## Code boundary

All Feishu migration runtime logic lives in this directory: Feishu API access, scanning and conversion, migration jobs, plugin storage, routes, and the plugin UI. The Doca host source does not contain Feishu-specific routes, schema, IAM behavior, or migration code. Changes elsewhere in the repository only register the plugin's workspace checks and CI job, document the module, and exercise the built ZIP/directory package through the generic plugin host. The host-side smoke test is test code, not production migration logic.

## Features

- Scan a Feishu Wiki tree or selected docx, spreadsheet, Base, and board links. The plugin does not crawl an entire Feishu tenant.
- Migrate supported rich text, images, attachments, document comments, and standalone spreadsheet values, formulas, merged cells, and cell comments.
- Render embedded Feishu spreadsheets as tables in the destination document.
- Preserve parent/child ordering, resumable jobs, checkpoints, retry, permissions checks, import reconciliation, and spreadsheet read-back verification.
- Configure Feishu credentials per target library. The Doca host stores secrets through its managed credential service; plugin tables store credential references.
- Repair destinations created by the older embedded-spreadsheet behavior.
- Provide administrator-wide and library-owner/manager views. Doca writes use the signed-in user's Doca session.

## Requirements and setup

- Doca 0.3.25 with Plugin SDK 0.2.x; this contribution candidate targets SDK 0.2.0 (`sdkRange: "^0.2.0"`).
- Node.js 22 or newer and pnpm 11.25.0 for development checks.
- A Feishu custom app with the permissions required by the setup panel. Grant access to each source document or library separately. The plugin does not provide Feishu OAuth.
- A Doca account with permission to create documents in the target library. Library-scoped settings require the library owner or manager; site-wide task operations require a Doca administrator.

Configure the Feishu app in the plugin settings, then follow the permission links or copy the permission JSON provided by the UI. Use the least required permissions and grant the app access to the relevant Feishu content. Credentials are stored by Doca's host-managed credential service, not in plugin settings rows.

## Import limits and unsupported content

Official Doca 0.3.25 accepts at most 768 KiB of serialized initial document content and a 4 MiB request body. Doca also enforces a document-structure limit. The plugin checks the byte limit before import and reports host rejections clearly. It does not raise host limits or split one source document into multiple Doca documents; split oversized content in Feishu before retrying.

Base (bitable) and standalone boards are recorded as unsupported source links. A board embedded in a docx can be copied as an image. Embedded spreadsheets become document tables and do not retain every spreadsheet style or interactive feature. Spreadsheet verification checks structure and values, not visual fidelity or recalculated formula results. Some Feishu content types may be represented by a note rather than converted.

## Build and verify

From the Doca repository root:

```bash
pnpm --dir integrations/feishu-migrate check
```

This runs TypeScript checks, plugin tests, a syntax check of the Web entry, the server bundle build, and isolated official-host smoke tests for directory import and ZIP upload followed by restart and restoration. The build writes `dist/server.js`; the Web entry and styles are served from `web/`. `pnpm check:feishu-migrate` runs the same checks through the repository scripts.

Use Doca's normal plugin upload/store process to install a built package, then restart the host. See [Plugin development](../../docs/plugin-development.md) and [Plugin deployment](../../docs/plugin-deployment.md) for the host installation contract.

## Data and identity

The plugin ID is `doca.feishu-migrate`; `doca.dataVersion` is `3`. Migration jobs, mappings, and credential references use host-managed plugin storage. This candidate does not change the plugin schema, convert existing data, or add host database tables. The former `wandro.feishu-migrate` identity is a separate storage namespace: its data and credentials remain untouched and are not visible to this plugin. No automatic migration between the IDs is provided.

## License

The repository and this plugin are licensed under MIT; see the [repository license](../../LICENSE). The plugin uses the repository's pinned Doca packages and `fflate`; their license notices remain applicable.

---

# 飞书迁移插件

本插件把支持的飞书知识库/docx 和独立电子表格迁移到 Doca。它作为独立 Doca 插件运行，使用公开 Plugin SDK、宿主管理的插件存储、经身份验证的 Doca HTTP API，以及 Doca 内置的身份验证和权限检查，不要求修改 Doca 核心源码。

## 代码边界

飞书迁移的运行时代码都在本目录：飞书 API 访问、扫描和转换、迁移任务、插件存储、路由及插件界面。Doca 宿主源码没有加入飞书专用路由、数据结构、IAM 行为或迁移实现。仓库其他位置的改动仅用于注册插件工作区检查和 CI、登记模块文档，以及通过通用插件宿主测试构建后的 ZIP/目录包。宿主冒烟测试属于测试代码，不是生产迁移逻辑。

## 功能

- 扫描飞书知识库目录或指定的 docx、电子表格、多维表格和画板链接；不会遍历整个飞书租户。
- 迁移支持的富文本、图片、附件、文档评论，以及独立表格的值、公式、合并单元格和单元格批注。
- 将飞书文档中的内嵌表格转换为目标文档正文表格。
- 保留父子顺序，支持任务断点、检查点、重试、权限复核、导入结果核对和电子表格读回验证。
- 按目标知识库配置飞书凭证。密钥由 Doca 宿主凭证服务保存，插件表只保存凭证引用。
- 修复旧版将内嵌电子表格创建为同级文档的迁移结果。
- 提供平台管理员和知识库 owner/manager 对应的任务视图；写入 Doca 时使用当前登录用户的会话。

## 环境与配置

- Doca 0.3.25 与 Plugin SDK 0.2.x；本候选分支按 SDK 0.2.0（`sdkRange: "^0.2.0"`）适配。
- 开发检查需要 Node.js 22 或更高版本和 pnpm 11.25.0。
- 飞书自建应用及设置页列出的权限。应用还必须被单独加入对应的飞书文档或知识库；本插件不提供飞书 OAuth。
- Doca 账号须有权在目标知识库创建文档。知识库配置由 owner/manager 操作；全站任务由 Doca 管理员操作。

在插件设置里配置飞书应用，并按界面提供的权限入口或权限 JSON 开通权限。只申请最小必需权限，并向应用授权需要迁移的飞书内容。密钥通过 Doca 宿主凭证服务保存，不写入插件设置表。

## 导入限制与暂不支持的内容

官方 Doca 0.3.25 的单次初始文档导入内容上限为 768 KiB，请求体上限为 4 MiB；Doca 还会检查文档结构大小。插件会在导入前检查字节数，并清楚报告宿主拒绝的结果。插件不会调高宿主限制，也不会把一个源文档拆成多个 Doca 文档；超限时请先在飞书拆分内容再重试。

多维表格和独立画板只记录为暂不支持的源链接。docx 内的画板可作为图片复制。内嵌电子表格转为正文表格，不保留所有表格样式或交互能力。表格校验检查结构和值，不保证视觉效果或公式重新计算结果。部分飞书内容类型会以说明文字保留，而不是转换。

## 构建与验证

在 Doca 仓库根目录运行：

```bash
pnpm --dir integrations/feishu-migrate check
```

该命令运行 TypeScript 检查、插件测试、Web 入口语法检查、服务端 bundle 构建，并在隔离的官方 Doca 宿主中分别冒烟验证目录导入，以及 ZIP 上传后重启恢复。构建产物为 `dist/server.js`；Web 入口和样式从 `web/` 提供。`pnpm check:feishu-migrate` 通过仓库根脚本运行相同检查。

使用 Doca 的常规插件上传/商店流程安装构建后的包，然后重启宿主。安装契约参见[插件开发说明](../../docs/plugin-development.md)和[插件部署说明](../../docs/plugin-deployment.md)。

## 数据与身份

插件 ID 为 `doca.feishu-migrate`，`doca.dataVersion` 为 `3`。迁移任务、映射和凭证引用均存放在宿主管理的插件存储中。候选分支不改变插件表结构、不转换已有数据，也不新增宿主数据库表。原 `wandro.feishu-migrate` 是独立存储命名空间，其数据和凭证保持原样，但新插件不会读取这些数据；两个 ID 之间不提供自动迁移。

## 许可

仓库和本插件使用 MIT 许可证，详见[仓库许可文件](../../LICENSE)。插件使用仓库锁定的 Doca 包及 `fflate`，须同时遵守其许可证声明。
