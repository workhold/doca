<p align="center">
  <a href="https://i.smartdoca.cc"><img src="docs/images/doca-logo.svg" alt="Doca" width="64" height="64"></a>
</p>

<h1 align="center">Doca</h1>

<p align="center">
  Doca 是面向個人和小型團隊的開放原始碼文件與知識管理工作區。以即時協作、留言及版本記錄一起編輯富文字、Markdown、試算表、簡報和無限畫布。使用知識庫整理文件，並連接自己的 AI 模型來處理有權限存取的資料。
</p>

<p align="center">
  <a href="#使用-docker-快速啟動"><b>Docker 部署</b></a> ·
  <a href="#手機版與桌面版">下載用戶端</a> ·
  <a href="https://d.smartdoca.cc">線上試用</a> ·
  <a href="https://workhold.github.io/doca/#/zh-hant/">文件</a>
</p>

<p align="center">
  <a href="https://github.com/workhold/doca/releases/latest"><img src="https://img.shields.io/github/v/release/workhold/doca?style=flat-square&amp;color=3370ff" alt="最新發行版"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3370ff?style=flat-square" alt="MIT 授權"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · 繁體中文 · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

![Doca · 工作區](docs/images/zh-hant/workspace.jpg)

## 使用 Docker 快速啟動

請準備 Docker Engine、Docker Compose 以及網站的 HTTP(S) 公開位址。下載 Compose 檔案，填寫 `DOCA_ORIGIN` 並產生專用的憑證主金鑰，再啟動服務。

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.10/doca-compose-v0.3.10.yaml -o compose.yaml
```

```sh
docker compose up -d
docker compose ps
```

啟動後，請在終端機執行下方指令來初始化管理員。

```sh
docker compose exec doca bash docker/admin.sh bootstrap
```

[部署指南](https://workhold.github.io/doca/#/zh-hant/operations/deployment) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca)

## 手機版與桌面版

[下載 Android APK、macOS DMG 或 Windows 安裝程式](https://github.com/workhold/doca/releases/latest) · [桌面客戶端指南](docs/desktop-client.zh-Hant.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Doca 手機版的最近文件清單，顯示文件來源與權限標籤">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="Doca 手機版的 AI 助理與對話輸入區">
</p>

<p align="center"><sub>Doca 0.3.8 手機版的最近文件與 AI 助理，畫面為簡體中文介面</sub></p>

![Doca 桌面版的多分頁工作區與站台切換入口](docs/images/zh-hant/desktop-workspace.jpg)

<p align="center"><sub>Doca 0.3.0 桌面版工作區</sub></p>

## 編輯器預覽

<details>
<summary>富文字編輯器</summary>

![Doca · 富文字編輯器](docs/images/zh-hant/rich-text.jpg)

</details>

<details>
<summary>Markdown 編輯器</summary>

![Doca · Markdown 編輯器](docs/images/zh-hant/markdown.jpg)

</details>

<details>
<summary>試算表</summary>

![Doca · 試算表](docs/images/zh-hant/spreadsheet.jpg)

</details>

<details>
<summary>簡報</summary>

![Doca · 簡報](docs/images/zh-hant/slides.jpg)

</details>

<details>
<summary>無限畫布</summary>

![Doca · 無限畫布](docs/images/zh-hant/canvas.jpg)

</details>

截圖取自獨立環境中的 Doca 0.3.0，介面與示範內容均為繁體中文。

## 從原始碼開發

使用 Node.js 22 或更新版本以及專案鎖定的 pnpm 版本。

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

主程式採用 MIT 授權。外掛由各自的作者維護。 [MIT](LICENSE)

[外掛市集](https://store.smartdoca.cc)
