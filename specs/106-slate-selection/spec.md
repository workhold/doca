# 富文本选区扩展与表格触控

**Level**: full
**Status**: implemented
**Created**: 2026-12-26
**Decision**: 用户同意两仓分阶段合入。先合入 Slate 并发布 0.4.45，Doca 固定正式 npm 依赖后复验手机 Web、App 和 DSH。三端和 CI 通过后合入 Doca，暂不部署。

## Scope

在 [#310](https://github.com/workhold/doca/pull/310) 的基础上，第一阶段调整两个仓库间的公开编辑器接口及协作选区写入路径，按 full 记录。范围限于富文本选区操作、表格触控和精确替换。格式工具栏、格式刷、AI 服务、设置和宿主导航不迁移。

复验 AC-004 时发现 DSH 侧栏滚动后标题与目录按钮相交。该按钮由 Doca 的 `OutlineDrawer` 固定在工作区，宿主负责将其限制在窄窗左侧留白内。按钮不遮挡标题或正文，仍能打开目录。编辑器正文宽度与其他宿主的目录布局保持不变。

## Acceptance

- **AC-001**: Slate 独立管理文本选区操作的位置与交互，支持桌面格式栏扩展、窄屏和阅读。Doca 的评论、复制与 AI 动作通过公开接口提供。拖选和键盘扩选完成后出现，媒体与代码评论仍可用。
- **AC-002**: 编辑表格时允许长按选词、横滑宽表，在独立入口操作单元格。桌面鼠标操作保留。屏外文字评论的高亮不得撑宽页面，点击评论仅在表内横向显示原文。
- **AC-003**: 精确替换只作用于确认时仍有效的原选区，包括重复文字的重叠部分。只读、过期、评论相交、复杂内容等限制不放宽，使用原有协作和撤销通路。
- **AC-004**: 对比手机 Web、App 内嵌编辑器、DSH 及普通桌面。两项手机实验仍独立默认关，DSH 不出现手机键盘工具栏或文档 AI 快捷入口。真实客户端将文档从主栏移至右侧时会重新加载地址，Doca 路由应在文档地址保留当前 DSH 来源和紧凑布局，延续评论定位，普通浏览器和主动退出紧凑布局不受影响。

## Ownership and compatibility

核对安装的 @smartdoca/slate 0.4.44、README、类型导出、FloatingToolbar、search、表格实现及对应测试。原版没有选文操作插槽，find 按不重叠匹配前进。Android 上编辑单元格长按触发菜单且选区为空。Slate 负责手势、选择、匹配和编辑命令。Doca 从 DocumentEditor 传入操作与遮挡边界，校验评论锚点、权限和实验设置。仅接入新 SDK，不引入旧 API 适配、数据迁移或协议变化。[Slate PR #35](https://github.com/smartdoca/slate/pull/35) 已合入 [5fe06f0](https://github.com/smartdoca/slate/commit/5fe06f05b8c5694bd75135e23154b910faff643f)。根项目与 `@doca/editor-conversion` 同步固定 npm 正式版 0.4.45，使用同一份 pnpm 锁文件。

[设计](plan.md) · [任务](tasks.md) · [验收](validation.md) · [编辑器集成](../../docs/editor-integration.md)
