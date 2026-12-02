# 手机扫码登录与文档体验实施计划

**Spec**: [功能规格](spec.md)
**Date**: 2026-12-03

## Summary

在 0.3.5 之上接通扫码、确认、领取三个状态。手机浏览继续复用现有列表和 Web 编辑器，通过模拟器检查顶部导航、画布视口和 Slides 播放。

## Technical Context

- `apps/server/src/app/mobile-client.ts` 管理二维码签发、认证与领取。`packages/db` 在既有锁和事务内扩展目标结构。
- `apps/mobile/app/scan.tsx` 上报已扫码并等待用户确认。`apps/web/src/features/auth/qr-login.tsx` 轮询原二维码，确认后调用已登录回调。
- `apps/mobile/app/(tabs)/_layout.tsx` 放置扫码与打开链接入口。两者共用当前实例的文档链接识别，直接文档走原内嵌路由，分享链接使用现有 `/share/redeem` 预览和确认。
- 手机最近访问读取 `/resources` 返回的 `inLibrary` 和 `libraryName`。App 文档使用原 WebView 票据，宿主持有播放状态，SDK 负责幻灯片渲染。

## Constitution Check

- 认证和结构改动按 full 记录。用户已单独同意新增字段、原数据含义、客户端兼容和恢复范围。
- 协作模型、文档权限和原生 SDK 版本属于现有边界。测试采用隔离账号、文档和数据库。

## Decisions and boundaries

扫码上报使用已登录的目标实例，二维码状态查询使用浏览器私有密钥，扫码时间仅表示收到扫码。确认以条件写入防止同时覆盖账号，领取与新会话写入一起提交。失效后网页获得新二维码。旧服务端缺少扫码接口时手机进入原确认流程。

手机只展示 `/resources` 已投影的归属信息。内嵌文档的原生导航占顶部安全区。演示在内嵌视口中使用 Slides 已导出的受控播放能力，网页版沿用浏览器全屏。布局和播放由现有宿主处理。

## Acceptance mapping

| Acceptance ID | Source or contract change | Verification |
| --- | --- | --- |
| AC-001 | 手机扫码页、登录 Web、扫码状态 | 隔离 API、Web 与手机联调 |
| AC-002 | 认证条件写入、结构新增和旧客户端路径 | 移动会话回归，0.3.5 数据升级与重复启动 |
| AC-003 | 手机最近文档行 | 最近列表、库名和个人归属实测 |
| AC-004 | 画布宿主布局、内嵌播放 | 含合成内容的画布、多页演示及退出操作 |
| AC-005 | 原生导航安全区、内嵌工作区 | iOS 和 Android 模拟器顶部与返回操作 |
| AC-006 | 首页按钮、当前实例文档和分享链接 | 链接来源检查、粘贴和扫码入口、授权确认 |

## Validation and recovery

运行 SDD、文档链接、类型、移动会话、编辑器路由和实际构建检查。验证记录放在 [validation.md](validation.md)，生成日志和截图放入 `artifacts/verification/mobile-document-experience/`。数据库升级及恢复遵循已批准的规格。

功能验收后按项目统一版本发布 GitHub Release、服务端镜像和安装包。记录合并提交、标签和实际发布结果。
