<h1 align="center">Doca</h1>

<p align="center"><strong>セルフホストできるドキュメント・ナレッジ管理ワークスペース</strong></p>

<p align="center">自分のサーバーに Doca を導入し、管理するストレージにドキュメントやファイルを保存できます。Doca は <a href="LICENSE"><strong>MIT ライセンス</strong></a>で公開しています。</p>

<p align="center">
  <a href="#docker-で始める"><strong>Docker でセルフホスト</strong></a> ·
  <a href="#5-つの共同編集エディター">エディターを見る</a> ·
  <a href="https://d.smartdoca.cc">デモ</a> ·
  <a href="https://workhold.github.io/doca/#/ja/">ドキュメント</a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · 日本語 · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src="docs/images/ja/connected-clients.webp" width="1280" alt="Web 版、デスクトップ版、モバイル版、DeepSeek Harness プラグインが同じセルフホスト型 Doca サーバーに接続">
</p>

<p align="center">
  同じ Doca アカウントで、Web 版、デスクトップ版、モバイル版、DeepSeek Harness から同じサイトのドキュメントやファイルにアクセスできます。<br>
  <a href="#モバイル版とデスクトップ版">デスクトップ版とモバイル版をダウンロード</a> ·
  <a href="integrations/dsh-doca/README.md">DSH プラグインをインストール</a>
</p>

## Docker で始める

Docker Engine、Docker Compose、サイトを公開する HTTP(S) の URL を用意します。Compose ファイルをダウンロードし、`DOCA_ORIGIN` と専用に生成した資格情報用のマスターキーを設定してから起動します。

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.33/doca-compose-v0.3.33.yaml -o compose.yaml
```

```sh
docker compose up -d
docker compose ps
```

起動後、端末から以下のコマンドで管理者を初期化します。

```sh
docker compose exec doca bash docker/admin.sh bootstrap
```

[デプロイガイド](https://workhold.github.io/doca/#/ja/operations/deployment) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca)

![Doca · ワークスペース](docs/images/ja/workspace.jpg)

## Sponsor

[![Doca × Infistar (无限星河AI) sponsor banner](docs/images/sponsors/infistar-bilingual.jpg)](https://www.infistar.cc/register?aff=DOCA&ref_source=link)

**Doca × Infistar (无限星河AI)**｜低至官方 0.1 折 · Claude, GPT, Gemini, Grok, DeepSeek & more — one key, up to 99% off.

100% 官方纯血可验真 / 1,000+ redundant routes with auto failover / 200+ models from 16 brands under one key / Recommended by 100+ top OSS / AI assistant, browser extension & MCP ready

Sign up via [Doca’s referral link](https://www.infistar.cc/register?aff=DOCA&ref_source=link) for ¥5 free.

## 5 つの共同編集エディター

リアルタイムで共同編集し、コメントや変更履歴を活用できます。ナレッジライブラリで資料を整理し、自分の AI モデルを接続してアクセス権のある資料を使えます。

| エディター | 画面プレビュー |
| --- | --- |
| **リッチテキストエディター**<br>計画書、ガイド、議事録 | <a href="docs/images/ja/rich-text.jpg"><img src="docs/images/ja/rich-text.jpg" width="360" alt="Doca · リッチテキストエディター"></a> |
| **Markdown エディター**<br>技術メモとコードスニペット | <a href="docs/images/ja/markdown.jpg"><img src="docs/images/ja/markdown.jpg" width="360" alt="Doca · Markdown エディター"></a> |
| **スプレッドシート**<br>予算と進捗の管理 | <a href="docs/images/ja/spreadsheet.jpg"><img src="docs/images/ja/spreadsheet.jpg" width="360" alt="Doca · スプレッドシート"></a> |
| **スライド**<br>提案と進捗報告 | <a href="docs/images/ja/slides.jpg"><img src="docs/images/ja/slides.jpg" width="360" alt="Doca · スライド"></a> |
| **無限キャンバス**<br>フローチャートとマインドマップ | <a href="docs/images/ja/canvas.jpg"><img src="docs/images/ja/canvas.jpg" width="360" alt="Doca · 無限キャンバス"></a> |

日本語の画面とサンプルデータを使い、隔離された Doca 0.3.0 の環境で撮影しました。

## モバイル版とデスクトップ版

[Android APK、macOS DMG、Windows インストーラーをダウンロード](https://github.com/workhold/doca/releases/latest) · [デスクトップ版ガイド](docs/desktop-client.ja.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="最近のドキュメントの保存先とアクセス権が表示された Doca モバイル版の作業スペース">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="入力欄と会話操作が表示された Doca モバイル版の AI アシスタント">
</p>

<p align="center"><sub>Doca 0.3.8 モバイル版の最近のドキュメントと AI アシスタント（簡体字中国語）</sub></p>

![複数のタブとサーバー切り替えが表示された Doca デスクトップ版の作業スペース](docs/images/ja/desktop-workspace.jpg)

<p align="center"><sub>Doca 0.3.0 デスクトップ版の作業スペース</sub></p>

## ソースコードから開発する

Node.js 22 以降と、プロジェクトで指定された pnpm のバージョンを使用します。

```sh
git clone https://github.com/workhold/doca.git
cd doca
pnpm install --frozen-lockfile
pnpm dev
```

本体のライセンスは MIT です。プラグインは各作者が管理しています。 [MIT](LICENSE)

[公式サイト（中国語）](https://i.smartdoca.cc) · [プラグインストア](https://store.smartdoca.cc)
