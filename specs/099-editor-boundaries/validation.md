# Local verification

**Spec**: [Scope](spec.md)

**Result**: partial

Local verification covered current SDK paths. Historical anchor, clipboard fallback and gallery decisions remain open. No release or deployment.

## Packages

| Acceptance | Source base | Local version | Verification |
| --- | --- | --- | --- |
| AC-001 | Slate 3691dc2 | 0.4.44 | Typecheck, library build, 282 tests passed |
| AC-002 | Sheet 06dac7d | 0.2.25 | Build, 188 source tests passed and 1 skipped |
| AC-003 | Canvas 8c053ee | 0.5.26 | Library build, 30 model and presence tests passed, declaration checks passed |
| AC-004 | Slides ba9d0e3 | 0.3.0-alpha.9 | Build, 207 tests passed and 3 skipped |
| AC-004 | Markdown fe62ed4 | 0.4.10 | Library build, 35 contract, idle, Markdown file and PDF tests passed |

Each base includes additional uncommitted changes. See the [local installation instructions](plan.md). The development workspace overrides contained the archive hashes. [Release verification](../102-official-templates-release/validation.md) covers the later registry installation. The Doca build uses one copy of each of Slate and Markdown across the host and the private conversion package.

## Host and browser

- AC-001. The installed Slate codecs for both a mention and a document reference map the text after the atom back to the same character. Isolated Chromium and WebKit checks passed for code selection toolbar timing. A separate in-memory Chromium check verified shared folding across tabs, nested expansion and quoting selected source text.
- AC-002. An isolated Sheet session verified row numbering after insertion, newly inserted records, disjoint membership with split columns and rejection of an unrelated epoch. The built Web app passed all nine cases in `scripts/qa-sheet-comment-freeze.mts`, including hidden axes and unequal dimensions. The native link shortcut initially lost priority to Univer after rerender. A stable capture listener fixed the issue and the shortcut now opens the native form.
- AC-003 and AC-004. `scripts/qa-mobile-canvas-layout.mts` passed on Chromium and WebKit. `scripts/qa-office-shortcuts.mts` passed for rich text IME and history, Slides links and commands, Sheet links, and shortcut menus across all five formats.
- AC-005 and AC-006. `pnpm test --maxWorkers=5` passed 3,892 tests with 11 skipped in 383 files using an isolated Python environment with WeasyPrint 70.0. The first run identified a missing package manifest and a cross-package relative import. Both were corrected by exposing the workspace conversion package. The full run preceded final lockfile deduplication. After deduplication 339 focused tests passed with 2 skipped in 52 files using the same five archives. The build, typecheck and shortcuts check passed again.
- AC-006. `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm typecheck`, `pnpm sdd:check`, `pnpm docs:check` and whitespace checks were run locally. Raw output is under `artifacts/verification/editor-boundaries/`. All browser fixtures used synthetic content. No user document, stored baseline or production instance was used.

## Limits and diagnostics

- The unfiltered Sheet test command also picked up two copies of an old reproduction under ignored `artifacts/`. They expect an unexpanded filter ending at 31 and observed 42. The source result above uses `yarn test src --maxWorkers=3 --exclude 'artifacts/**'`. The reproductions are unchanged.
- The historical `qa-rich-text-folding-code-comments.mts` assumes a permanently clickable toggle and a local-only editor fold. It timed out on the hidden control and, after a diagnostic hover, rejected a shared fold. [Shared folding](../065-shared-heading-folds/spec.md) supersedes that expectation. The script is unchanged. The newer source toolbar checks and the isolated shared-fold check cover the current actions, without claiming that every historical scenario was rerun.
- Node 24.15.0 produced an engine warning for the separate DSH integration. The package manager also reported peer warnings. The Web build reported large chunks. No platform deployment or registry publication was tested.

## AC-007 and AC-008 · 新旧版本逐项核对

旧版取自 Doca 8ec81630，使用原锁文件安装 Slate 0.4.43、Sheet 0.2.24、Markdown 0.4.9、Slides 0.3.0-alpha.8 和 Canvas 0.5.25。新版采用上表的本地构建。两边分别启动独立的应用和内存 SQLite，按相同输入生成文档。所有下列检查都使用合成数据。每项结果仅覆盖所列操作和环境。

| 编辑器 | 检查项目 | 旧版与新版结果 | 复查入口 |
| --- | --- | --- | --- |
| 富文本 | 工具栏、标题、段落、代码块、表格、文字选择浮层、超链接表单 | 稳定状态下位置、字号、间距、对齐和焦点一致 | qa-editor-parity |
| 富文本 | 输入法、撤销顺序、保存重开、查找替换、段落左中右对齐、快捷键帮助 | 两版通过 | qa-office-shortcuts |
| 富文本 | 选区迅速收起后立即按 Ctrl/Cmd+K | 旧版偶发焦点被编辑区抢回。新版由 Doca 在保存选区后调用 Slate 的 blur，再聚焦宿主表单。已复测输入、关闭和焦点返回 | qa-editor-parity，DOCA_RAPID_LINK=1 |
| 富文本 | 代码和 Mermaid 选区工具栏、长代码滚动、链接、双端历史 | 两版在 Chromium 和 WebKit 通过 | qa-rich-code-selection-toolbar、qa-document-link-and-code-editing |
| 富文本 | 图片等媒体复制、拖动预览、取消、移动、撤销、只读与同步 | 两版在 Chromium 和 WebKit 通过 | qa-rich-media-move |
| 富文本 | 单元格全选、复制、替换、撤销，表格行列拖动预览 | 两版在 Chromium 和 WebKit 通过，拖动预览不写入 | qa-rich-table-cell-select-all、qa-rich-table-resize |
| 富文本 | 单元格连续输入、撤销重做、自动历史、对端一致性 | 两版通过 | qa-rich-table-history |
| 表格 | 工具栏组、按钮、公式输入区和网格，快捷键打开与关闭链接窗口 | 修复新版左上角错位。1440、1024、820 宽度的弹窗坐标和尺寸与旧版一致，含折叠菜单 | qa-editor-parity、qa-office-shortcuts |
| 表格 | 冻结行列下定位评论、隐藏行列、不同尺寸、缩放 | 两版通过 9 种定位场景 | qa-sheet-comment-freeze |
| 表格 | 冻结窗格内编辑、滚动、缩放、帮助及保存快捷键 | 两版通过 | qa-sheet-edit-freeze，DOCA_QA_SAVE_SHORTCUT=1 |
| 表格 | 滑块、加减缩放、刷新、跨文档、不同账号、只读、拒绝写入、空闲 | 两版通过，缩放和空闲不改变文档 | qa-sheet-zoom |
| 表格 | 筛选确认与追加、撤销重做、持久确认、对端同步、重载和四端空闲 | 两版通过 | qa-sheet-filter-range |
| Markdown | 工具栏、源码、分栏、预览、选区浮层、查找与滚动定位 | 两版通过，比较源码和预览两栏的实际位置 | qa-editor-parity |
| Markdown | 输入、撤销重做、保存和重载 | 两版通过 | qa-editor-parity |
| 画布 | 初始视图、模板、对象选择、撤销、定位、复制、表格操作菜单 | 两版通过 | qa-editor-parity、qa-canvas-navigation |
| 画布 | 用户提及、文档粘贴、键盘撤销重做、附件预览、只读重载、双端空闲 | 两版通过。新版开发服务器首次思维导图弹窗超时，独立复测全部通过 | qa-canvas-inline-upgrade |
| 画布 | 手机侧栏、滚动、宽画布适配、搜索、桌面恢复 | 两版在 Chromium 和 WebKit 通过。等待画面完成绘制后使用原颜色阈值，避免缩放值先更新导致误判 | qa-mobile-canvas-layout |
| 演示 | 工具栏、缩略图、页面、链接弹窗、焦点及关闭、新建、复制、撤销重做 | 两版通过 | qa-editor-parity、qa-office-shortcuts |
| 演示 | 文字预设、字体搜索、字符间距、独立边距、表格剪贴板、行列拖动、重载 | 两版通过 | qa-slides-native-upgrade |
| 通用 | 五类文档历史差异、导航、快捷键入口、复制链接与权限拒绝 | 两版通过 | qa-history-diff、qa-office-shortcuts、qa-copy-document-link |

### 复现与测量

1. 用 Git 导出旧版，按各自的锁文件独立安装并构建。将同一份 `scripts/qa-editor-parity.mts` 放到两边的 scripts 目录，用不同输出目录分别执行 `DOCA_QA_OUTPUT=artifacts/verification/parity pnpm exec tsx scripts/qa-editor-parity.mts`。两个进程并发时需要不同的 `DOCA_QA_PORT`。
2. Chrome 覆盖 1440×900 亮色桌面、1024×768 深色、820×960 平板宽度和 390×844 触控手机布局。用 `DOCA_ENGINE=webkit DOCA_PROFILES=mobile` 单独复测手机。手机使用浏览器模拟及实际 WebView 注入脚本，没有运行实体手机。另用 `DOCA_PARITY_EARLY=1` 检查新版在 HTML 根节点尚未创建时的早期注入。
3. 用 `node scripts/qa-editor-compare.mjs <旧版输出目录> <新版输出目录>` 比对。对每个状态核对控件顺序及可用性、选中状态、实际坐标、宽高、相邻间距和文本行框。每个可见样本还比较 29 个计算样式值，含四边内外边距、行列间隔、对齐、字号、字重、行高、换行和溢出。比较器对任何像素差返回非零退出码。保留原始截图和复测证据，不自动忽略差异。

### 最终结果

- Chrome 30 组、WebKit 5 组，共 35 组。两套浏览器操作均无页面错误，5,275 条元素布局记录、全部控件状态和 29 项计算样式逐项一致。富文本表单另测快速收起选区并立即打开链接，实际输入网址、关闭及焦点返回均通过。
- 32 组原图逐像素一致。Chrome 的 820 像素表格主界面和链接弹窗各有 12 个边缘像素不同，单通道最大差为 7/255。复测两版分别重现了对方的像素结果。手机画布有 119 个像素相差 1/255，旧版另一次渲染和本次新版逐像素相同。因此 Chrome 的严格像素检查返回 1，WebKit 返回 0。未发现可重复的版本间布局偏移。
- 最新构建、宿主类型检查、SDD 和文档检查通过。最终 52 个相关测试文件共 339 项通过，2 项跳过。Sheet 源码 188 项通过，1 项跳过。首次全量测试计数见上文，未作为最终修改后的全量复测结果。覆盖列出的交互与视口，未穷举所有语言、全部弹窗、浏览器或实体设备。
- 交互报告在 `artifacts/verification/editor-boundaries/parity/editor-comparison.html`。原始结果为 `old-signoff.data`、`new-signoff.data` 以及两个 `*-editor-parity-webkit.data` 目录。报告包含两版原图，可离线查看。已在 Chrome 验证 35 个场景可读取及切换。

### AC-009 · 改动归属

Doca 和五个子包的 AGENTS.md 要求开发前按行为逐项判断归属。宿主调用点和实际 SDK 导出是首要依据。当前改动中 Sheet 原生弹窗定位归 Sheet，文档链接表单交接焦点及 WebView 注入时机归 Doca。规则同步进编辑器集成技能、SDD 流程、规格覆盖模板及 PR 模板。流程要求开发者给出理由，结构检查无法替代归属判断。

### AC-002, AC-004, AC-006 · 协同补测

以下为独立补测记录，使用隔离文档和临时数据库。新版使用 [Office 表格粘贴修复](../100-office-table-paste/spec.md) 后的本地包。

- 新旧构建分别运行 scripts/qa-offline-workspace.mts，各通过 19 项检查。以旧构建为前置条件，新构建另通过 2 项离线缓存更新检查，验证旧服务工作线程控制时获取新版入口及正常激活之后停服启动。两端验证五种编辑器的远端选区、指针或光标在纯净模式隐藏，切回编辑后恢复。离线时分别输入富文本、Markdown、表格数字，绘制矩形和添加幻灯片。每种操作都验证本地存在待同步更新、服务端序号未变化，重连后待同步更新清空且服务端序号增加。富文本额外核对焦点、离线刷新后待同步更新的 ID 和字节、服务重启后新客户端读回、只读副本与撤权。
- Redis 隔离实例下，协同、在线状态、选区、评论定位、跨进程事件等 17 个测试文件共 130 项通过。PostgreSQL 17、18 分别配合 Redis 验证集群、协同、事件投递与数据库相关的 8 个文件，各 45 项通过。各轮用例有交集。
- EXLSX_BENCH=1 的表格结构性能用例通过，包含 10 万个已填充单元格的双端更新及无回写断言。表格冻结、缩放和隐藏行列等 9 个评论定位场景通过。
- 演示子包在独立演示服务运行 EPPT_INTEGRATION=1、EPPT_PERF=1 的 3 项测试，覆盖保存确认去重、只读写入拒绝、PPTX 上传及 500 页文稿同步。该服务与 Doca 浏览器联调分别验证。
- scripts/qa-comments-v2-2026-10-22.mts 在生产构建下完成五个编辑器的评论、键盘输入、删除与取消、解决与恢复和窄屏检查。画布样例额外发送一条图片回复，删除时按数据库中未删除的回复 ID 核对显示行。五个页面同时挂载 61 秒，正文写入为 0。校验期间另一个仅表格的独立样例同样无正文写入。
- 全量 pnpm test --maxWorkers=5 在 SQLite 与隔离 Redis 下通过 3,895 项，跳过的 8 项 PostgreSQL 条件用例已在上述两轮数据库检查内通过。Sheet 源码测试通过 190 项，单独补跑了默认跳过的结构性能测试。pnpm build、pnpm typecheck 及三个回归脚本单独的 TypeScript 检查通过。浏览器执行后对测试数据创建者的管理员字段类型及脚本类型标注做了整理。
- 日志及截图保存在 artifacts/verification/editor-boundaries/collab-review/。这些检查不覆盖所有操作的任意网络中断时序。
