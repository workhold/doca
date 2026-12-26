# Validation: 富文本选区与表格触控

**Spec**: [spec.md](spec.md)
**Result**: partial

## Build and scope

Doca 0.3.39，App 0.3.19。以 #310 合入后的 main 为基准。对 [Slate 0.4.45 候选包](https://github.com/smartdoca/slate/pull/35) 执行库构建、npm pack，用本地归档替换本轮测试的依赖链接并构建 Web。仓库固定依赖仍为 0.4.44。正式发布前，干净安装缺少新的公开 API。合入前需要更新精确版本及 pnpm 锁文件，用正式制品重验。

隔离的 SQLite、合成文档和模拟模型。仅使用本轮单独的 Android 模拟器数据和 DSH 配置。未使用生产文档或真实模型。原始日志和截图保留在本地 artifacts/verification/slate-phase1/。

## Acceptance results

| ID | 对照与结果 |
| --- | --- |
| AC-001 | 桌面选文菜单保留格式按钮与宿主评论、引用。320、375、390、430px 测量短栏边界。初版在 320px 和 Android 出现复制折行，调整后 Android 三个动作共宽约 211px、高 44px。系统菜单在上方，短栏纵坐标 316–360，键盘工具栏从 422 开始。Chromium 和 WebKit 验证代码选区按键、拖选完成后显示评论。 |
| AC-002 | 0.4.44 编辑表格长按会弹单元格菜单。Android 新版长按和双击均选词，点入后从省略号打开操作。末列评论重开后，不绘制位于屏幕外的标记。点评论后表内横移约 341px，标记落在 355–388px，表格边界 26–396px，正文宽保持 412px。独立浏览器对照桌面初态和拖选四格截图一致，右键、列宽调整 220→245、触屏插入行 4→5。 |
| AC-003 | 手机 Web 在四个相同字符中反向选择中间两个，确认后只替换中间两个，撤销恢复。Android 表格长按三个 Review 中间一个，范围为 [7,13)，预览、替换、撤销后读回原文。Slate 测试验证反向选区、失效、只读、原子节点、跨块、单元格和两个 Yjs 副本撤销。Doca 复核块 ID、偏移、原文和相交评论。 |
| AC-004 | Android API 35 模拟器、Expo Go SDK 53、WebView 124 验证实验关闭、阅读和编辑、键盘、评论发出和重开。DSH 0.3.0-rc.4 和 dsh-doca 0.2.0 通过独立配置启动本机客户端。原先主栏切右侧时丢失来源，修复后主栏、右侧往返保留两个参数，无文档 AI 和手机键盘栏。两侧均选词复制、评论和编辑保存。读回三条锚定评论，含第七列。桌面右键可用，Option 加右方向键移动宽表时表外正文位置不变。 |

## Reproduction

使用 [浏览器验收脚本](../../scripts/qa-phone-documents.mts)，生产构建后运行 `pnpm exec tsx scripts/qa-phone-documents.mts`。默认本机 Chrome，另可设置 `DOCA_PHONE_BROWSER=webkit` 运行 Playwright WebKit。手机浏览器以原生 Range 构造确定的文字范围，Android 单独用原生触摸和 Gboard，DSH 以本地客户端操作。

## Exclusions

本轮未在实体手机、iOS App、实体触控板或 PostgreSQL 专项环境验收。浏览器 WebKit 和 Android 模拟器不能证明 iOS 真机体验。未部署、发布 npm 包或合并新 PR。未更改协作协议、持久化格式、评论数据或权限策略。

## Local checks and limits

- Slate 最终提交 `6a92fa0`，归档 shasum `7de904a63477a9709cff5d235fe1d5cfeae13c8c`。库构建、类型检查、Node ESM、66 个文件 299 项通过。桌面选区增加了模型更新晚于 pointerup 的回归用例。触屏使用 mousedown 保持焦点，使 WebKit 能正常派发 click。
- Doca 在候选包下执行 Web 和 App 类型检查、生产构建。首轮 `pnpm test --maxWorkers=5` 通过 3936 项、跳过 11 项。更新表格高亮后的六进程重跑有 4 个超时与 3 个异步状态或次数断言失败。用两个进程复测涉及的全部 5 个文件，269 项通过。末次构建另跑 8 个相关文件 176 项通过。DSH 检查 320 项通过，5 个外部 HTTP 契约测试跳过。SDD 13 项、文档 6 项通过。
- 最后生产构建运行 Chrome 与 Playwright WebKit 手机脚本，包含新窗口和桌面选文。两个引擎也通过代码选区浮栏和表格复制、替换、撤销脚本。额外运行的旧 qa-rich-text-folding-code-comments 脚本无法点击未悬停的章节按钮。临时补悬停后，#310 与候选构建均在“对端仍然展开”处失败。当前编辑模式按契约共享折叠状态，未更改该行为或把这条旧脚本计为通过。
- Android 与 DSH 是分批联调。Android 最后验证的版本含键盘动画时重排，动画初始瞬间可能沿用原位置，稳定后菜单在 473px 视口内从 8px 到 246–248px。DSH 自动纵向滚动后观察到目录浮钮轻微压住标题边缘，Cmd+Shift+Left 一次没有显示浮栏，刷新后鼠标拖选成功。最后的桌面模型延迟修正通过包测试和桌面浏览器验证，未重新跑原生 DSH 快捷键。
