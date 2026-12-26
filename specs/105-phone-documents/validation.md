# Validation: 手机文档

**Spec**: [spec.md](spec.md)
**Result**: passed

## Scope

2026-12-26，本地 Doca 0.3.39、App 0.3.19、Slate 0.4.44。使用隔离的 SQLite 数据库、临时账号、合成文档和模拟模型。浏览器运行生产构建，原生交互使用 Android API 35 模拟器、WebView 124、Expo Go SDK 53。下列结果限于本次本地验证。

## Acceptance results

| 验收项 | 操作和结果 |
| --- | --- |
| AC-001 | 原选区栏组合后宽 502px，评论位于横坐标 444–474。现在评论独立显示。手机 Web 在 320、375、390、430px 下均可见，在 320 和 390px 下分别发送表格与正文评论并刷新读回。Android 关闭两项实验，在表格内点入再双击选词，点评论后输入、发送、关闭、重开，核对原文和评论内容。阅读模式长按选词后，系统菜单和评论按钮分开显示。 |
| AC-002 | Web 和 App 均核对两个开关默认关及四种组合。App 重启保留设置，关闭 AI 实验仍可进入原独立助手。隔离测试覆盖用户、站点和存储失败。DSH 来源经过文档列表到达富文本，开关均开时仍没有键盘工具栏和 AI 快捷入口。 |
| AC-003 | 阅读、编辑、完成，底部横滑工具栏和收键盘按钮均已操作。App 新版按钮初版悬浮在表格文字上。改由宿主顶栏占位，内嵌回归在阅读、编辑、打开评论三种状态下滚动后测得按钮底边 44px、正文起点 45px。Android 在键盘显示与隐藏时可见高度为 786 → 473 → 786，评论、AI 输入和格式栏可达。Chrome 触屏模拟下，320、390、430px 页面分别横滑表格 182、112、72px，页面宽度不变。844×390 横屏保留当前编辑状态。在独立实例另测选区加粗及撤销、对齐、待办、字号、颜色、链接和插入菜单，568×248 下媒体弹窗可滚至底部。 |
| AC-004 | 手机 Web 和 App 均打开全文摘要和选文建议，查看预览。核对模型调用不带工具、服务端按权限读取、用量记录、选文和文档版本校验、异常与取消处理。切换改写操作时旧建议清除。 |
| AC-005 | 手机 Web 选中段落中的 Agenda，确认后只改选文，撤销并刷新恢复。Android 对表格内 Review 润色、替换、撤销。另一标签页在建议生成后新增相交评论，原面板提示变化且禁止替换。服务端测试覆盖只读、评论、复杂结构、空格、换行和并发更新。Android 首次混合操作观察到协作序号增长，无法单独归因。在新的隔离库逐步复测，阅读、评论、摘要和取消改写后序号保持 0，正文不变。 |
| AC-006 | 普通 Chrome 桌面与 DSH 来源页逐一选择富文本、Markdown、表格、画布、演示内容。普通页有引用与助手，DSH 页没有，均保留评论。DSH 来源页缩至 320px 后可点选区评论。Web 原生选区与 Android 原生手势分开验证。 |

## Reproduction and checks

- `pnpm build` 后运行 [手机浏览器回归](../../scripts/qa-phone-documents.mts)，命令为 `pnpm exec tsx scripts/qa-phone-documents.mts`。脚本使用本机 Chrome、独立服务和浏览器 Range 建立选区，原生长按、双击和输入法另用 Android 触控验证。
- `pnpm typecheck`、`pnpm --dir apps/mobile typecheck`、`pnpm build`、Android 和 iOS 生产 JS bundle 均通过。
- `pnpm test --maxWorkers=6` 使用本地 WeasyPrint 70.0 渲染环境，3,936 项通过，11 项跳过。覆盖 [手机选区](../../tests/phone-documents.test.ts)、[开关](../../tests/phone-betas.test.ts)、[工具栏](../../tests/phone-toolbar.test.ts)、[助手面板](../../tests/phone-assistant.test.ts)、[服务端建议](../../tests/ai-document-suggestion.test.ts)。
- `pnpm check:dsh-doca` 类型、测试、构建通过，320 项通过，5 项需要外部服务的 HTTP 契约测试跳过。
- `pnpm test:sdd` 13 项、`pnpm test:docs` 6 项通过。文档和规格分别用 `pnpm docs:check`、`pnpm sdd:check` 核对。

## Evidence and exclusions

本地截图和日志在 `artifacts/verification/issue-308/`，不随代码提交。Android 使用模拟器竖屏，iOS 仅打包。未在实体手机、iOS 运行时或实际 DSH 客户端内验收，未调用外部模型或生产服务，未运行 PostgreSQL 专项。Android 编辑表格时长按仍可能打开编辑器的单元格菜单，点入后双击选词可评论。窄屏不显示包内长浮栏，未公开独立命令的格式刷也不在短菜单中。无法唯一定位的重叠重复文字仅可复制建议。

## Contracts and compatibility

见 [编辑器集成](../../docs/editor-integration.md#embedded-documents-on-mobile) 和 [AI 建议](../../docs/ai-efficiency.md)。未修改编辑器包、既有协作协议、数据库、预设权限或已存文档格式。两个开关只记录本机偏好，无历史数据迁移。未部署。
