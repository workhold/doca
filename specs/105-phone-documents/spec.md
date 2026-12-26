# 手机富文本评论、编辑和 AI 辅助编辑

**Level**: full
**Status**: verified
**Created**: 2026-12-26
**Decision**: 用户要求解决 #308，手机 Web 与 App 共用两个独立、默认关闭的实验选项。保留 @smartdoca/slate 0.4.44。DSH 使用紧凑桌面交互，无手机键盘控件和文档内 AI 快捷入口。

## Scope

基线 Doca 0.3.39、App 0.3.19。富文本编辑时宿主把评论追加在宽 429 px 的包内栏后，组合后达 502 px，无法在手机滑到末尾。App 同时隐藏内容评论。覆盖普通段落和表格中的选文。AI 预览涉及授权、协作选区和内容写入边界，按 full 记录。

## Acceptance

- **AC-001**: 两项实验均关时，窄屏选文仍可直接评论。App 内嵌界面可显示、关闭并重开内容评论，沿用连接、演示、权限和锚点规则。
- **AC-002**: Web 和 App 个人设置分别按站点与用户记住新版手机文档编辑和 AI 辅助编辑。两项初始关闭，允许四种组合。桌面不启用手机功能。DSH 紧凑文档隐藏 Doca 注入的 AI 快捷入口和手机键盘栏，保留各编辑器的评论。
- **AC-003**: 新版手机富文本以阅读打开，允许有编辑权限的人进入和退出编辑。格式命令在键盘上方分组，可滑动和收起。宽表在局部滚动。App 新版编辑与评论按钮在滚动正文上方保留独立位置。横竖屏菜单可达，保留活动文档。
- **AC-004**: AI 开启后，在文档内打开助手。全文总结、提取待办和提问只读，选区可精简、润色、纠错、扩写、翻译和自定义。面板支持复制或取消，生成过程无写入工具，模型权限与计量沿用宿主。
- **AC-005**: 仅在确认后对仍有效的单段纯文本或单元格内纯文本执行替换。已覆盖评论、复杂格式、只读或文档变更时不允许直接替换。沿用正常编辑撤销和协作路径。
- **AC-006**: 以隔离数据验证手机浏览器和 App 内嵌文档、DSH 及常规桌面回归。记录实际运行平台和未测项。

## Architecture and contracts

Doca 的 DocumentEditor、SelectionCommentAction、EditorToolbar、AIProvider 以及 App 文档容器负责入口、布局、评论、模型调用及授权。已检查安装包 README、导出类型、实现、选区测试及独立窄屏复现。Slate 拥有选区、命令与撤销。使用公开的 selectedTextRange、selectionBounds、selectionSegments、retainSelection、find/replace、commands、query 和 data-compact-editor，复用现有 Yjs 同步。详见 [设计](plan.md)。

DSH 使用现有来源与布局参数。已从调用处对照各安装包的 README、导出、实现和宿主测试脚本。Markdown 0.4.10 与 Canvas 0.5.26 通过 selectionActions、Sheet 0.2.25 通过 menus、Slides 0.3.0-alpha.9 通过 renderCommentAction 接收扩展。各包拥有选择和渲染，Doca 决定是否传入 AI 动作及目录入口。DSH 自身助手和 MCP 不在范围内。

## Compatibility decision

新增本机显式偏好与只读建议请求。现有偏好 API、草稿、数据库、序列化、编辑器 SDK、协作与评论格式均不变。无旧版读取、双写、迁移或版本适配。撤销实验无需转换任何文档。

## References

[问题](https://github.com/workhold/doca/issues/308) · [任务](tasks.md) · [验收](validation.md) · [流程](../../docs/sdd.md)
