# Implementation Plan: 手机文档

**Spec**: [spec.md](spec.md)
**Date**: 2026-12-26

## Summary

Doca Web 根据应用内嵌路由、设备和 DSH 来源选择界面。App 原生设置传递两项偏好。Doca 仅在用户发起后请求无工具的 AI 建议，原选区仍可安全编辑时，用户可在当前编辑器确认替换。

## Technical Context

使用固定依赖和现有编辑器 SDK。普通 Web 与 App 内嵌视图共用富文本入口。设备偏好按用户隔离，不改变服务端偏好契约。隔离 SQLite、模拟模型和合成文档用于验收。

## Constitution Check

full 级别涉及文档授权和协作编辑。已核对编辑器、协作、国际化契约与安装包。现有应用数据和编辑器格式不变，无兼容变更。测试产物放在 artifacts/verification/issue-308/。

## Decisions and boundaries

文档选区入口与包内格式浮栏解耦，窄屏固定可达。Web 和原生容器分开处理导航。新版编辑工具复用宿主命令，保留焦点与撤销。AI 服务根据当前授权的正文或服务端解析的选区构造上下文，生成建议不进入通用可写会话。关闭或切换文档废弃旧建议。应用时验证编辑资格、内容、版本、选区、评论与安全范围，复用公开编辑命令，走既有协作和服务端 ACL。相关宿主说明更新 [编辑器集成](../../docs/editor-integration.md) 和 [AI 使用](../../docs/ai-efficiency.md)。

## Acceptance mapping

| Acceptance ID | Source or contract change | Verification |
| --- | --- | --- |
| AC-001 | Web comments、App 内嵌样式 | 段落与表格选文、读回 |
| AC-002 | Web account、App settings、来源路由 | 默认值、账户、开关组合和 DSH |
| AC-003 | DocumentMode、EditorToolbar | 触控、键盘栏、横屏和普通桌面 |
| AC-004 | AI 只读建议服务与底部面板 | 授权、工具隔离、用量与取消 |
| AC-005 | DocumentEditor | 同文定位、冲突、评论、撤销 |
| AC-006 | 隔离验证 | 记录实际平台、构建与测试 |

## Validation and recovery

执行定向测试、项目测试、类型检查、构建和 SDD 检查。记录模拟器与设备覆盖范围。关闭实验可恢复普通交互。回退代码不删除用户文档或草稿。
