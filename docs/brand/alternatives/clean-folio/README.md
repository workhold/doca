# Doca Clean Folio 备用方案

这是 Doca 的备用品牌方案，基于 Gemini 提出的 `Clean Folio` B 方案，并使用 B′ 优化源文件生成。它保留对称打开书页、靛蓝到紫罗兰渐变和薄荷青书脊，同时降低阴影与外框高光，并圆润化书脊上下端点。

## 状态

- 方案状态：备用方案
- 当前产品接入：无
- 当前正式 Logo：未修改
- GitHub 组织头像：已使用 `canonical/doca-github.png` 更新 `workhold` 组织头像
- GitHub Social preview：已配置新版 `canonical/doca-social-preview.png`，用于仓库分享链接预览

GitHub 的仓库设置页在上传完成回调中出现前端报错，页面可能仍显示上传入口。服务器端的 `og:image` 已指向 GitHub 的仓库存储图，并与本地 PNG 的 SHA-256 一致。

## 文件

- `canonical/doca-mark.svg`：唯一矢量源文件
- `canonical/doca-mark-1024.png`、`2048`、`4096`：高清导出
- `canonical/doca-github.png`：512×512 GitHub 头像
- `canonical/doca-social-preview.png`：1280×640 GitHub Social preview 横幅
- `canonical/doca-social-preview@2x.png`：2560×1280 高清横幅
- `canonical/doca-social-preview.svg`：Social preview 矢量源文件
- `web/favicon.svg`
- `docs/doca-logo.svg`、`docs/doca-mark.svg`、`docs/doca-github.png`
- `browser-extension/icon.svg`、`icon.png`
- `desktop/icon.svg`、`icon-source.png`、PNG 尺寸集、`icon.icns`、`icon.ico`
- `mobile/icon.svg`、`icon.png`、`adaptive-icon.svg`、`adaptive-icon.png`

目录中的副本都由 `canonical/doca-mark.svg` 生成，未接入 Doca 现有代码路径。
