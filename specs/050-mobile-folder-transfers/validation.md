# 验证记录

[规格](spec.md)

**Result**: partial

验证日期 2026-12-07。使用隔离的 SQLite 实例、账号、目录和测试文件。设备为 Android 15 模拟器和 iOS 27 arm64 模拟器。

| 验收 | 0.3.14 功能构建的实测结果 |
| --- | --- |
| AC-001 | Android 从系统文件选择器一次上传两个文本文件。再次上传时同时选择一个超限文件和一个合规文件，界面报告成功 1/2 并列出失败文件。iOS 从系统相册一次上传两张指定 PNG。服务端读取核对了文件名和大小。 |
| AC-002 | 两端均在 Doca 文件夹全选两个文件，通过系统选择目标，分别保存为原格式文件，逐字节核对通过。Android 目标内原有同名文件的字节保持原样，导出的文件有独立名称。 |
| AC-003 | 两端取消系统保存均保留勾选并清理导出暂存文件。文件接口回归覆盖共享目录授权、读取及上传限制。本批次选取文件的缓存清理和超限提示本地化在 0.3.15 最终构建复核。 |
| AC-004 | `pnpm sdd:check`、`pnpm docs:check`、`pnpm typecheck`、`pnpm --filter @doca/mobile typecheck` 和 `git diff --check` 通过。`pnpm test tests/mobile-folder-transfers.test.ts tests/files.test.ts tests/i18n.test.ts tests/mobile-workspace-path.test.ts` 通过，共 64 项。 |

候选包的 Android 证书摘要与 0.3.14 发行包一致。iOS 模拟器构建使用 Xcode 27 和仓库登记的 fmt 补丁。此记录范围为模拟器与隔离服务。真机、外部云盘提供程序和正式发行包的结果需分别核对。
