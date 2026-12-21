<h1 align="center">Doca</h1>

<p align="center"><strong>可自行託管的文件與知識管理工作區</strong></p>

<p align="center">在自己的伺服器上部署 Doca，將文件和檔案存放在你管理的儲存空間。專案以 <a href="LICENSE"><strong>MIT 授權</strong></a> 開放原始碼。</p>

<p align="center">
  <a href="#使用-docker-快速啟動"><strong>使用 Docker 自行託管</strong></a> ·
  <a href="#五種協作編輯器">查看五種編輯器</a> ·
  <a href="https://d.smartdoca.cc">線上試用</a> ·
  <a href="https://workhold.github.io/doca/#/zh-hant/">文件</a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · 繁體中文 · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src="docs/images/zh-hant/connected-clients.webp" width="1280" alt="網頁版、桌面版、手機版與 DeepSeek Harness 外掛連線至同一套自行託管的 Doca 服務">
</p>

<p align="center">
  使用同一個 Doca 帳號，在網頁版、桌面版、手機版及 DeepSeek Harness 存取同一個站台的文件和檔案。<br>
  <a href="#手機版與桌面版">下載桌面版和手機版</a> ·
  <a href="integrations/dsh-doca/README.zh-CN.md">安裝 DSH 外掛</a>
</p>

## 使用 Docker 快速啟動

請準備 Docker Engine、Docker Compose 以及網站的 HTTP(S) 公開位址。下載 Compose 檔案，填寫 `DOCA_ORIGIN` 並產生專用的憑證主金鑰，再啟動服務。

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.33/doca-compose-v0.3.33.yaml -o compose.yaml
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

![Doca · 工作區](docs/images/zh-hant/workspace.jpg)

## Sponsor

[![Doca × Infistar (无限星河AI) sponsor banner](docs/images/sponsors/infistar-bilingual.jpg)](https://www.infistar.cc/register?aff=DOCA&ref_source=link)

**Doca × Infistar (无限星河AI)**｜低至官方 0.1 折 · Claude, GPT, Gemini, Grok, DeepSeek & more — one key, up to 99% off.

100% 官方纯血可验真 / 1,000+ redundant routes with auto failover / 200+ models from 16 brands under one key / Recommended by 100+ top OSS / AI assistant, browser extension & MCP ready

Sign up via [Doca’s referral link](https://www.infistar.cc/register?aff=DOCA&ref_source=link) for ¥5 free.

## 五種協作編輯器

即時共同編輯、留言和檢視版本記錄。用知識庫整理文件，也可以連接自己的 AI 模型來處理有權限存取的資料。

| 編輯器 | 介面預覽 |
| --- | --- |
| **富文字編輯器**<br>撰寫計畫、指南與會議記錄 | <a href="docs/images/zh-hant/rich-text.jpg"><img src="docs/images/zh-hant/rich-text.jpg" width="360" alt="Doca · 富文字編輯器"></a> |
| **Markdown 編輯器**<br>整理技術筆記與程式碼片段 | <a href="docs/images/zh-hant/markdown.jpg"><img src="docs/images/zh-hant/markdown.jpg" width="360" alt="Doca · Markdown 編輯器"></a> |
| **試算表**<br>管理預算與專案進度 | <a href="docs/images/zh-hant/spreadsheet.jpg"><img src="docs/images/zh-hant/spreadsheet.jpg" width="360" alt="Doca · 試算表"></a> |
| **簡報**<br>製作提案與專案簡報 | <a href="docs/images/zh-hant/slides.jpg"><img src="docs/images/zh-hant/slides.jpg" width="360" alt="Doca · 簡報"></a> |
| **無限畫布**<br>繪製流程圖與心智圖 | <a href="docs/images/zh-hant/canvas.jpg"><img src="docs/images/zh-hant/canvas.jpg" width="360" alt="Doca · 無限畫布"></a> |

截圖取自獨立環境中的 Doca 0.3.0，介面與示範內容均為繁體中文。

## 手機版與桌面版

[下載 Android APK、macOS DMG 或 Windows 安裝程式](https://github.com/workhold/doca/releases/latest) · [桌面客戶端指南](docs/desktop-client.zh-Hant.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Doca 手機版的最近文件清單，顯示文件來源與權限標籤">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="Doca 手機版的 AI 助理與對話輸入區">
</p>

<p align="center"><sub>Doca 0.3.8 手機版的最近文件與 AI 助理，畫面為簡體中文介面</sub></p>

![Doca 桌面版的多分頁工作區與站台切換入口](docs/images/zh-hant/desktop-workspace.jpg)

<p align="center"><sub>Doca 0.3.0 桌面版工作區</sub></p>

## 從原始碼開發

使用 Node.js 22 或更新版本以及專案鎖定的 pnpm 版本。

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

主程式採用 MIT 授權。外掛由各自的作者維護。 [MIT](LICENSE)

[官方網站](https://i.smartdoca.cc) · [外掛市集](https://store.smartdoca.cc)
