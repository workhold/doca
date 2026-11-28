# @smartdoca/dsh-doca

Doca 的官方 DeepSeek Harness（DSH）插件：让 DSH 里的模型能读写 Doca，写操作先经 DSH 确认，并在右侧栏里阅读文档、搜索、回看操作记录。设计文档在 `artifacts/dsh-doca-plugin/design/`（未入库前以仓库的 artifacts 目录为准；落地 PR 会把设计文档随本目录一起入库）。

**状态**：开发中，尚未接入仓库的根检查（typecheck / vitest / CI 都不扫 `integrations/`）。接入在落地的同一个 PR 里做：`pnpm-workspace.yaml` 加 `integrations/*`、CI 加路径触发与检查步骤、SDD 规格按 standard 级另立（`specs/`）。

## 界面入口

- 点左侧栏的 **Doca**，在中间大视图打开真实 Doca 网站（紧凑版式），与右侧浏览器标签共享网页登录；面板头部可 **更换连接**（切换站点）或一键 **在右侧打开**，把当前页面移交到会话侧栏的浏览器标签（没有可用会话时面板保持不变）。未连接时会显示提示。
- 在有标题的会话中，点标题旁的 **Doca**：这个按钮是**表面切换器**——Doca 在中间大视图时就移交到右侧浏览器标签，已在右侧时就唤回中间；两者都不在时默认在右侧打开。右侧工作台标签只保留**「本次会话」活动记录**和**连接设置**（浏览和搜索由真实网站承担）；其顶部的 **在中间打开** 按钮也能唤回中间。没有可用 Browser 时回到工作台并显示普通网页链接。

## 连接自建站点

首次打开时，按顺序填写 **服务地址、用户名、密码**。默认地址为空；除本机回环地址外，请使用 HTTPS。已有 `serverUrl` 和 `tokenRef` 的配置继续使用原连接，不要求重新登录。公司服务继续通过现有配置指定令牌和用户 ID，不通过此表单替换。

在 Doca 工作台的连接状态栏点 **更换连接**。插件在候选站点创建独立的个人 MCP 服务，验证后才一起保存地址和新的令牌引用。旧令牌不参与候选站点的验证，也不会被覆盖或撤销。密码与临时登录会话不写入 Harness。需要回退时，把配置改回原 `serverUrl` 和 `tokenRef`；已不再使用的个人服务可以在 Doca 的 MCP 设置中手动撤销。

工作台提供快速搜索和只读阅读预览。点 **打开 Doca 文档** 打开真实 Doca 的紧凑文档列表，可进入文档和知识库。桌面端优先把网页放进 Harness 会话侧栏的浏览器标签页：从左侧入口打开时会先回到保留的会话再在那里打开；只有没有任何可用会话、或 Browser 不可用时才打开系统浏览器。网页使用自己的登录会话，不会接收插件的 MCP 令牌。完整编辑仍在 Doca 网页里进行。

已知限制：网页端首次登录后，Doca 会按其既有登录逻辑落到普通首页；再点一次 Harness 里的 Doca 入口即可回到紧凑列表（浏览器后退也可以）。修复它需要改动 Doca 的登录返回流程，超出本阶段的边界。

## 开发

```bash
npx pnpm@11.25.0 install
npx pnpm@11.25.0 test      # vitest 单元测试（全部走内存适配器，不碰网络）
npx pnpm@11.25.0 build     # tsc 宿主半部 + esbuild 界面半部
npx pnpm@11.25.0 check     # typecheck + test + build
```

本目录自带独立的 node_modules 和锁文件，不触碰 doca 根目录的安装。

## 结构

- `src/` 宿主半部（运行在 DSH 服务进程）：`wire/` Doca 线路接缝、`traits/` 助手工具归类表、`gate/` 确认门、`ledger/` 操作记录、`contexts/` 执行上下文、`reading/` 读取与搜索、`transfer/` 文件传输、`queries/` Typert 查询面、`skill/` 技能、`config.ts`、`index.ts` 入口。
- `client/` 界面半部（运行在 DSH 界面，esbuild 打成单文件 CJS 包进 `window.__ModuleLoader__.load`）：`index.ts` 入口，标签页注册陆续落地。
- `test/` 单元测试；`build.mjs` 界面包构建（种子外部依赖表来自 DSH `platform.ts`，升级 DSH 时先核对）。

## 版本约束

- `engines.dsh` 锁定 `>=0.2.2-rc.2 <0.3.0`。预发布号必须写进范围，否则 `0.2.2-rc.x` 匹配不上 `>=0.2.2`。升级 DSH 后先验证再放宽。
- 运行时依赖精确固定版本（npm 的 latest 标签不可信）：将来引入 `@deepseek-ai/dsh-typert-protocol` 时按目标 DSH 版本钉死。
- 不声明也不安装 `@deepseek-ai/cordis`：它在公开 npm 上只有预发布版本，而运行时由 DSH 宿主提供；本目录的 DSH 类型全部手写在 `src/dsh-types.ts`，升级 DSH 时对照核实。
