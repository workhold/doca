<h1 align="center">Doca</h1>

<p align="center"><strong>Self-hosted workspace for documents and knowledge</strong></p>

<p align="center">Run Doca on your own server and keep documents and files in storage you manage. Doca is open source under the <a href="LICENSE"><strong>MIT License</strong></a>.</p>

<p align="center">
  <a href="#quick-start-with-docker"><strong>Self-host with Docker</strong></a> ·
  <a href="#five-collaborative-editors">Explore the editors</a> ·
  <a href="https://d.smartdoca.cc">Live demo</a> ·
  <a href="https://workhold.github.io/doca/#/en/">Documentation</a>
</p>

<p align="center">English · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src="docs/images/en/connected-clients.webp" width="1280" alt="Web, desktop, mobile, and the DeepSeek Harness plugin connect to one self-hosted Doca server">
</p>

<p align="center">
  Access the same documents and files from your browser, desktop app, phone, or DeepSeek Harness with your Doca account.<br>
  <a href="#mobile-and-desktop-apps">Download desktop and mobile apps</a> ·
  <a href="integrations/dsh-doca/README.md">Install the DSH plugin</a>
</p>

## Quick start with Docker

A fresh installation uses one Compose file, SQLite, and local file storage. It requires Docker Engine, Docker Compose, and an HTTP(S) reverse proxy. Existing installations must read the [release requirements](https://workhold.github.io/doca/#/en/releases/0.3.38) and retain their project name, volumes, databases, attachments and master key.

```sh
# 1. Download the standalone configuration into a permanent deployment directory
mkdir doca && cd doca
curl -fL https://github.com/workhold/doca/releases/download/v0.3.38/doca-compose-v0.3.38.yaml -o compose.yaml

# 2. Generate the master key with openssl rand -hex 32
# Edit compose.yaml: fill in DOCA_ORIGIN and DOCA_CREDENTIAL_MASTER_KEY
chmod 600 compose.yaml

# 3. Pull, start and wait for healthy
docker compose pull
docker compose up -d
docker compose ps

# 4. Enter the administrator login and password at the terminal prompt
docker compose exec doca bash docker/admin.sh bootstrap
```

The password must be at least 12 characters. There is no default account. Compose binds to `127.0.0.1:39120`; configure an HTTP(S) reverse proxy before browser access. SQLite, files, plugins, and the AI database persist in `doca_data`.

The [complete quick start](https://workhold.github.io/doca/#/en/getting-started/quickstart) includes `.env`, the reverse proxy, health checks, administrator recovery, and data preservation.

For native Debian 12 setup, see the [interactive Linux installer](docs/deployment.md#native-linux-installation).

<details>
<summary>Offline deployment</summary>

For servers without GitHub access, [transfer deployment files](https://workhold.github.io/doca/#/en/operations/deployment-without-github) without Git or source code. The supplier runs `node scripts/pack-deployment.mjs` to generate the bundle; the guide also includes copyable Compose, `.env`, and initialization steps. If registries are unreachable too, deliver the matching image with `docker save` / `docker load`.

</details>

[![Deploy on RepoCloud](https://d16t0pc4846x52.cloudfront.net/deploylobe.svg)](https://repocloud.io/details/Doca/)
[![Deploy on Weeny Cloud](https://weeny.cloud/deploy-on-weeny-cloud.svg)](https://weeny.cloud/deploy/doca)
[![Self-host on Simafri](https://www.simafri.com/assets/img/self-host-on-simafri.svg)](https://www.simafri.com/en/guides/self-host-doca/)

## Sponsor

[![Doca × Infistar (无限星河AI) sponsor banner](docs/images/sponsors/infistar-bilingual.jpg)](https://www.infistar.cc/register?aff=DOCA&ref_source=link)

**Doca × Infistar (无限星河AI)**｜低至官方 0.1 折 · Claude, GPT, Gemini, Grok, DeepSeek & more — one key, up to 99% off.

100% 官方纯血可验真 / 1,000+ redundant routes with auto failover / 200+ models from 16 brands under one key / Recommended by 100+ top OSS / AI assistant, browser extension & MCP ready

Sign up via [Doca’s referral link](https://www.infistar.cc/register?aff=DOCA&ref_source=link) for ¥5 free.

## Five collaborative editors

Co-edit in real time, leave comments, and review version history. Organize your documents in knowledge libraries and connect your own AI models to work with the materials you can access.

| Editor | Screenshot |
| --- | --- |
| **Rich text**<br>Plans, guides, and meeting notes | <a href="docs/images/en/rich-text.jpg"><img src="docs/images/en/rich-text.jpg" width="360" alt="Doca rich text editor displaying a team collaboration guide beside the knowledge library tree"></a> |
| **Markdown**<br>Technical notes and code snippets | <a href="docs/images/en/markdown.jpg"><img src="docs/images/en/markdown.jpg" width="360" alt="Doca Markdown editor with a development note in source and preview split view"></a> |
| **Spreadsheets**<br>Budgets and project tracking | <a href="docs/images/en/spreadsheet.jpg"><img src="docs/images/en/spreadsheet.jpg" width="360" alt="Doca spreadsheet editor with a formatted project budget"></a> |
| **Slides**<br>Presentations and project updates | <a href="docs/images/en/slides.jpg"><img src="docs/images/en/slides.jpg" width="360" alt="Doca presentation editor displaying a product introduction"></a> |
| **Infinite canvas**<br>Flowcharts and mind maps | <a href="docs/images/en/canvas.jpg"><img src="docs/images/en/canvas.jpg" width="360" alt="Doca canvas editor showing a project flowchart, mind map, and action table"></a> |

<p align="center"><sub>Editor screenshots captured from Doca 0.3.0 in English with sample content in an isolated local deployment.</sub></p>

## Mobile and desktop apps

[Download the Android APK, macOS DMG, or Windows installer](https://github.com/workhold/doca/releases/latest) · [Desktop client guide](docs/desktop-client.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Doca mobile workspace with recent documents, their locations, and access labels">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="Doca mobile AI assistant with an input box and conversation controls">
</p>

<p align="center"><sub>Doca 0.3.8 mobile workspace and AI assistant with a Simplified Chinese interface</sub></p>

![Doca desktop workspace with multiple tabs and a backend switcher](docs/images/en/desktop-workspace.jpg)

<p align="center"><sub>Doca 0.3.0 desktop workspace</sub></p>

<details>
<summary>Desktop setup and sign-in</summary>

The Doca desktop client (Windows, macOS) connects to your own Doca service: workspace windows with independent tabs, several backends at once — signing out or removing one backend closes only its own pages. Sign-in uses system-browser authorization and desktop credentials stay in a local encrypted file. Windows, tabs, and routes are saved per backend and restored on relaunch. Plugins remain installed and executed on your server and load through the authenticated proxy.

Current builds are unsigned and not notarized: on macOS, right-click the app and choose **Open** the first time; Windows may show a SmartScreen prompt. Your server must run 0.2.37 or newer. See the [desktop client guide](docs/desktop-client.md).

</details>

## What you can do

![Doca workspace with recent documents, a team knowledge library, and the AI assistant entry](docs/images/en/workspace.jpg)

- **Knowledge management.** Knowledge libraries with document trees, plus shared knowledge books with workflows, source evidence, and human review.
- **Personal AI assistant.** Work with authorized documents and files, read PDF/Office attachments, generate or edit images, and analyze webpage material. Requires configured models and services.
- **Browser extension.** Capture pages or selections in Chrome and Edge with text, source links, and images. Save to a new or existing document and organize webpages with Doca AI in the sidebar.
- **MCP services.** Connect external AI clients such as Codex to authorized Doca tools and SKILLs, using personal services or company integrations acting as a named user.
- **DeepSeek Harness plugin.** Let a DSH conversation use your authorized Doca tools to read, search and edit documents and exchange files, confirming structural changes first, and open the Doca site without leaving DSH.
- **Files and sharing.** Personal files, shared folders, invitations, permission controls, share links, search, notifications, and trash. Local or S3-compatible file storage.
- **Accounts and languages.** Use Doca in several languages. Sign in with a password, phone verification code, OIDC, Google, GitHub, WeChat QR, or QQ. External login and SMS require service configuration.
- **Self-hosting and extensions.** Docker deployment. Use SQLite for one server, or shared PostgreSQL, Redis, and file storage for multiple replicas. Business plugins use the public `@smartdoca/plugin-sdk`.

One deployment has one account system. The default image installs no quick-notes, mail, calendar, membership, or moderation plugins. Templates and materials need a separately installed provider. See [capabilities and limits](https://workhold.github.io/doca/#/en/getting-started/features).

<details>
<summary>Bring web sources into your own knowledge library</summary>

Configure a capture profile under Browser assistant in personal settings, download the site-configured extension, and load its unpacked folder in Chrome / Edge. It follows your Doca website sign-in and saves a page or selection to personal documents, a library destination, or an existing document. Installation currently uses the download package; no browser-store release is provided.

The webpage toolbar provides capture, Doca assistant, and settings. Its sidebar summarizes and organizes the active page using the site's models, metering, and approvals, with conversations available in Doca too. Source webpages appear in operated resources, and page-first conversation titles make them easier to find. See [browser assistant setup and usage](docs/browser-assistant.md).

</details>

<details>
<summary>Connect external AI clients to Doca tools and SKILLs</summary>

Doca exposes Streamable HTTP MCP so compatible clients can discover authorized tools, read SKILL manuals, and work with documents and files. Personal services act as their owner; company services support integrations with an explicit target user on every operation. Service grants and resource permissions both apply. Tokens can be reset, disabled, or revoked independently.

Enable MCP in personal settings, create a service, and copy its generated client configuration. Administrators manage company services in the administration area. Tokens are displayed only when created or reset and can be supplied through the client's environment. See [MCP services and client setup](docs/mcp.md).

</details>

<details>
<summary>Use Doca inside DeepSeek Harness</summary>

The official DeepSeek Harness (DSH) plugin brings Doca into a DSH conversation. The model reads, searches and edits documents you can access and exchanges files with the site; operations that create, move or delete ask for your confirmation first. Switch between saved Doca sites, and open the site itself in the main column or the right sidebar of DSH.

The plugin aims to keep pace with the latest DSH release. Earlier DSH versions are unsupported. Check the [required DSH version](integrations/dsh-doca/README.md#installing) before installing `@smartdoca/dsh-doca` from **Plugins → Add plugin**. Enable personal MCP on your Doca account.

</details>

## Documentation

[English](https://workhold.github.io/doca/#/en/) · [简体中文](https://workhold.github.io/doca/#/zh-cn/) · [繁體中文](https://workhold.github.io/doca/#/zh-hant/) · [日本語](https://workhold.github.io/doca/#/ja/) · [Français](https://workhold.github.io/doca/#/fr/) · [한국어](https://workhold.github.io/doca/#/ko/) · [Español](https://workhold.github.io/doca/#/es/) · [Русский](https://workhold.github.io/doca/#/ru/)

- [User guide](https://workhold.github.io/doca/#/en/getting-started/user-guide)
- [Browser assistant](docs/browser-assistant.md) · [MCP services](docs/mcp.md) · [Desktop client](docs/desktop-client.md) · [DeepSeek Harness plugin](integrations/dsh-doca/README.md)
- [Deployment and configuration](https://workhold.github.io/doca/#/en/operations/deployment)
- [Install official templates](docs/creation-resources.md) · [workhold/doca-templates](https://github.com/workhold/doca-templates)
- [Plugin development](https://workhold.github.io/doca/#/en/plugins/plugin-development)
- [HTTP API](https://workhold.github.io/doca/#/en/reference/api); the running application also provides `/api/openapi.json`.
- [Release notes](https://workhold.github.io/doca/#/en/releases/0.3.38)
- [Documentation source](docs/README.md)

For a documentation preview, run `pnpm docs:dev` and open `http://127.0.0.1:39140/#/en/`. `pnpm docs:check` verifies language editions and local links. See the GitHub Pages setup in [documentation maintenance](docs/documentation.md).

## Development

Node.js 22.12 or newer and pnpm 11.25.0:

```sh
pnpm install --frozen-lockfile
cp .env.example .env
# Set a writable absolute storage root; replace the public master-key sample for a fresh install.
pnpm dev
```

Open `http://127.0.0.1:39130`. Initialize the administrator with `bash scripts/bootstrap-admin-local.sh`. `pnpm check` runs TypeScript, tests, and the Web build. See [development](https://workhold.github.io/doca/#/en/development/development).

## Useful links

[Website (Chinese)](https://i.smartdoca.cc) · [Plugin marketplace](https://store.smartdoca.cc) · [Releases](https://github.com/workhold/doca/releases)

[Ask questions and propose features](https://github.com/workhold/doca/discussions) · [Report a bug](https://github.com/workhold/doca/issues/new/choose)

> [!NOTE]
> The [live demo](https://d.smartdoca.cc) is for exploration. Use the language menu on the sign-in screen or in the workspace header. Demo data is cleared from time to time; please do not store important data there.

## Contact the author

- Email: [smartdoca@163.com](mailto:smartdoca@163.com)
- WeChat: `smartdoca`

## License

[MIT](LICENSE). The separately published rich text, spreadsheet, Markdown, canvas, and slides editors use the same license.
