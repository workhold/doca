<p align="center">
  <a href="https://i.smartdoca.cc"><img src="docs/images/doca-logo.svg" alt="Doca" width="64" height="64"></a>
</p>

<h1 align="center">Doca</h1>

<p align="center"><strong>セルフホストできるオープンソースのドキュメント・ナレッジ管理ワークスペース</strong></p>

<p align="center">
  リッチテキスト · Markdown · スプレッドシート · スライド · 無限キャンバス<br>
  <a href="LICENSE">MIT ライセンス</a>で公開しています。
</p>

<p align="center">
  <a href="#docker-で始める"><b>Docker で始める</b></a> ·
  <a href="#モバイル版とデスクトップ版">アプリをダウンロード</a> ·
  <a href="https://d.smartdoca.cc">デモ</a> ·
  <a href="https://workhold.github.io/doca/#/ja/">ドキュメント</a>
</p>

<p align="center">
  <a href="https://github.com/workhold/doca/releases/latest"><img src="https://img.shields.io/github/v/release/workhold/doca?style=flat-square&amp;color=3370ff" alt="最新リリース"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3370ff?style=flat-square" alt="MIT ライセンス"></a>
</p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · 日本語 · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

## 5 つの共同編集エディター

リアルタイムで共同編集し、コメントや変更履歴を活用できます。ナレッジライブラリで資料を整理し、自分の AI モデルを接続してアクセス権のある資料を使えます。

<details>
<summary><strong>リッチテキストエディター</strong> · 計画書、ガイド、議事録</summary>

![Doca · リッチテキストエディター](docs/images/ja/rich-text.jpg)

</details>

<details>
<summary><strong>Markdown エディター</strong> · 技術メモとコードスニペット</summary>

![Doca · Markdown エディター](docs/images/ja/markdown.jpg)

</details>

<details>
<summary><strong>スプレッドシート</strong> · 予算と進捗の管理</summary>

![Doca · スプレッドシート](docs/images/ja/spreadsheet.jpg)

</details>

<details>
<summary><strong>スライド</strong> · 提案と進捗報告</summary>

![Doca · スライド](docs/images/ja/slides.jpg)

</details>

<details>
<summary><strong>無限キャンバス</strong> · フローチャートとマインドマップ</summary>

![Doca · 無限キャンバス](docs/images/ja/canvas.jpg)

</details>

日本語の画面とサンプルデータを使い、隔離された Doca 0.3.0 の環境で撮影しました。

## Docker で始める

Docker Engine、Docker Compose、サイトを公開する HTTP(S) の URL を用意します。Compose ファイルをダウンロードし、`DOCA_ORIGIN` と専用に生成した資格情報用のマスターキーを設定してから起動します。

```sh
curl -fL https://github.com/workhold/doca/releases/download/v0.3.15/doca-compose-v0.3.15.yaml -o compose.yaml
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

[プラグインストア](https://store.smartdoca.cc)
