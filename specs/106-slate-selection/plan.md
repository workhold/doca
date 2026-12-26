# Implementation Plan: 富文本选区

**Spec**: [spec.md](spec.md)

## Summary

Slate 通过 selectionActions 公开当前文字范围和带版本的替换目标，Doca 提供业务按钮。使用本地打包的 SDK 在隔离数据上联调，正式依赖走 npm。

## Technical Context

Slate 负责监听选择和视口变化、工具栏位置、触控与鼠标区分。宿主保留周边页面、键盘工具栏和非文本评论。原 textRangeRects 提供原始范围，revealBlock 展开折叠。Slate 新增表内可见文字矩形和横向定位，Doca 负责判断评论导航时机和纵向滚动。复用 replace 和 Yjs 撤销，不修改文档格式或服务端建议协议。

## Constitution Check

跨仓 SDK 与协作写入边界按 full 处理。核对两仓归属及编辑器、协作、国际化契约。无持久化变更，回退两仓代码和依赖即可，无需处理数据。

## Acceptance mapping

| 验收 | 实现 | 验证 |
| --- | --- | --- |
| AC-001 | Slate FloatingToolbar 和 Doca DocumentEditor | 独立交互测试，评论入口与读回 |
| AC-002 | Slate 表格与紧凑样式 | 触屏长按、横滑、鼠标菜单、屏外文字高亮裁剪和定位 |
| AC-003 | Slate search 与宿主锚点校验 | 正反向重叠选区、冲突、Yjs 与撤销 |
| AC-004 | Doca 宿主布局与路由 | 独立数据和各端验证，覆盖 DSH 右侧新窗口无原标签页存储的情况 |

## Validation and recovery

运行两仓测试、类型检查、生产构建和 Doca SDD、文档检查。记录候选包、平台、排除项和正式发版前置条件。
