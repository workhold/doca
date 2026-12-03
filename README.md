<p align="center">
  <a href="https://i.smartdoca.cc"><img src="docs/images/doca-logo.svg" alt="Doca" width="72" height="72"></a>
</p>

<h1 align="center">Doca</h1>

<p align="center">
  <b>Your documents. Your knowledge. Your workspace.</b><br>
  Open-source document management, a knowledge base, and real-time collaborative editing<br>
  for individuals and small teams. Self-hosted, with a personal AI assistant.
</p>

<p align="center">
  <a href="https://github.com/workhold/doca/releases"><img src="https://img.shields.io/github/v/release/workhold/doca?style=flat-square&amp;color=3370ff" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3370ff?style=flat-square" alt="License: MIT"></a>
  <a href="#quick-start-with-docker"><img src="https://img.shields.io/badge/deploy-Docker-2496ed?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Deploy with Docker"></a>
  <img src="https://img.shields.io/badge/editors-5_formats-6750a4?style=flat-square" alt="Five document formats">
</p>

<p align="center">
  <a href="https://workhold.github.io/doca/#/en/"><b>Documentation →</b></a> &nbsp;·&nbsp;
  <a href="https://d.smartdoca.cc">Live demo</a> &nbsp;·&nbsp;
  <a href="https://store.smartdoca.cc">Plugin marketplace</a> &nbsp;·&nbsp;
  <a href="https://i.smartdoca.cc">Website (Chinese)</a> &nbsp;·&nbsp;
  <a href="#quick-start-with-docker">Self-host Doca</a>
</p>

<p align="center">English · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

**中文简介：** Doca 是面向个人和小团队的开源文档管理与知识库系统，支持多人协同编辑、在线文档、Markdown、在线表格、幻灯片、无限画布和 AI 助手，可通过 Docker 私有化部署。

Doca puts **online documents, Markdown, spreadsheets, slides, infinite canvas, knowledge management, and team collaboration** in one place. Capture personal notes, build team knowledge, and connect your own AI models to help with the work.

![Doca workspace with recent documents, a team knowledge library, and the AI assistant entry](docs/images/en/workspace.jpg)

<p align="center"><sub>Pick up where you left off. Documents, team knowledge, and your AI assistant in one workspace.</sub></p>

> [!NOTE]
> The [live demo](https://d.smartdoca.cc) is for exploration. Use the language menu on the sign-in screen or in the workspace header. Demo data is cleared from time to time; please do not store important data there.

## Make room for your next idea

| Write and collaborate | Build a shared memory | Make it your own |
| --- | --- | --- |
| Draft a proposal, track a budget, or sketch a plan. Invite collaborators and discuss details in comments. | Organize documents into knowledge libraries. Build knowledge books with source evidence, workflows, and human review. | Deploy on your own server. Connect your AI models and extend the workspace with business plugins. |

## See Doca in action

### Documents that bring the team together

Rich text for plans and meeting notes, with a library tree, formatting tools, permissions, and document history close at hand.

![Doca rich text editor displaying a team collaboration guide beside the knowledge library tree](docs/images/en/rich-text.jpg)

### Five formats, one workspace

<table>
  <tr>
    <td width="50%"><img src="docs/images/en/markdown.jpg" alt="Doca Markdown editor with a development note in source and preview split view"><br><b>Markdown</b> — notes, code, and structured writing.</td>
    <td width="50%"><img src="docs/images/en/spreadsheet.jpg" alt="Doca spreadsheet editor with a formatted project budget"><br><b>Spreadsheets</b> — budgets, data, and project tracking.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/en/slides.jpg" alt="Doca presentation editor displaying a product introduction"><br><b>Slides</b> — present ideas and project updates.</td>
    <td width="50%"><img src="docs/images/en/canvas.jpg" alt="Doca canvas editor showing a project flowchart, mind map, and action table"><br><b>Canvas</b> — map out a process on an infinite board.</td>
  </tr>
</table>

<p align="center"><sub>Editor screenshots captured from Doca 0.3.0 in English with sample content in an isolated local deployment.</sub></p>

### Mobile and desktop apps

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Doca mobile workspace with recent documents, their locations, and access labels">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="Doca mobile AI assistant with an input box and conversation controls">
</p>

<p align="center"><sub>Doca 0.3.8 mobile workspace and AI assistant with a Simplified Chinese interface</sub></p>

![Doca desktop workspace with multiple tabs and a backend switcher](docs/images/en/desktop-workspace.jpg)

<p align="center"><sub>Doca 0.3.0 desktop workspace</sub></p>

## What you can do

| Capability | What it brings to your workspace |
| --- | --- |
| **Online documents and collaboration** | Rich text, Markdown, spreadsheets, slides, and canvas; realtime collaboration, comments, and history. |
| **Knowledge management** | Knowledge libraries with document trees, plus shared knowledge books with workflows, source evidence, and human review. |
| **Personal AI assistant** | Work with authorized documents and files, read PDF/Office attachments, generate or edit images, and analyze webpage material. Requires configured models and services. |
| **Browser extension** | Capture pages or selections in Chrome / Edge with text, source links, and images; choose create/append destinations and organize webpages with Doca AI in the sidebar. |
| **Desktop client** | Windows and macOS desktop apps for your own Doca service: a multi-tab workspace, multiple backends, system-browser sign-in and per-backend page restoration. Plugins keep running on your server. |
| **MCP services** | Connect external AI clients such as Codex to authorized Doca tools and SKILLs, using personal services or company integrations acting as a named user. |
| **Files and sharing** | Personal files, shared folders, invitations, permission controls, share links, search, notifications, and trash. Local or S3-compatible file storage. |
| **Accounts and languages** | Password, phone verification code, OIDC, Google, GitHub, WeChat QR, and QQ sign-in; Chinese and English interfaces. External login and SMS require service configuration. |
| **Self-hosting and extensions** | Docker deployment; SQLite for one server, or shared PostgreSQL, Redis, and file storage for multiple replicas. Business plugins use the public `@smartdoca/plugin-sdk`. |

One deployment has one account system. The default image installs no quick-notes, mail, calendar, membership, or moderation plugins. Templates and materials need a separately installed provider. See [capabilities and limits](https://workhold.github.io/doca/#/en/getting-started/features).

### Bring web sources into your own knowledge library

Configure a capture profile under Browser assistant in personal settings, download the site-configured extension, and load its unpacked folder in Chrome / Edge. It follows your Doca website sign-in and saves a page or selection to personal documents, a library destination, or an existing document. Installation currently uses the download package; no browser-store release is provided.

The webpage toolbar provides capture, Doca assistant, and settings. Its sidebar summarizes and organizes the active page using the site's models, metering, and approvals, with conversations available in Doca too. Source webpages appear in operated resources, and page-first conversation titles make them easier to find. See [browser assistant setup and usage](docs/browser-assistant.md).

### Connect external AI clients to Doca tools and SKILLs

Doca exposes Streamable HTTP MCP so compatible clients can discover authorized tools, read SKILL manuals, and work with documents and files. Personal services act as their owner; company services support integrations with an explicit target user on every operation. Service grants and resource permissions both apply. Tokens can be reset, disabled, or revoked independently.

Enable MCP in personal settings, create a service, and copy its generated client configuration. Administrators manage company services in the administration area. Tokens are displayed only when created or reset and can be supplied through the client's environment. See [MCP services and client setup](docs/mcp.md).

### Doca on your desktop

The Doca desktop client (Windows, macOS) connects to your own Doca service: workspace windows with independent tabs, several backends at once — signing out or removing one backend closes only its own pages. Sign-in uses system-browser authorization and desktop credentials stay in a local encrypted file. Windows, tabs, and routes are saved per backend and restored on relaunch. Plugins remain installed and executed on your server and load through the authenticated proxy.

Installers are available from [GitHub Releases](https://github.com/workhold/doca/releases). Current builds are unsigned and not notarized: on macOS, right-click the app and choose **Open** the first time; Windows may show a SmartScreen prompt. Your server must run 0.2.37 or newer. See the [desktop client guide](docs/desktop-client.md).

## Useful links

| Destination | Address |
| --- | --- |
| **Website** | [i.smartdoca.cc](https://i.smartdoca.cc) |
| **Live demo** | [d.smartdoca.cc](https://d.smartdoca.cc) |
| **Documentation** | [workhold.github.io/doca](https://workhold.github.io/doca/#/en/) |
| **Plugin marketplace** | [store.smartdoca.cc](https://store.smartdoca.cc) |
| **Source code** | [github.com/workhold/doca](https://github.com/workhold/doca) |
| **Releases** | [Download and release notes](https://github.com/workhold/doca/releases) |
| **Community** | [Ask questions and propose features](https://github.com/workhold/doca/discussions) |
| **Issues** | [Report a bug](https://github.com/workhold/doca/issues/new/choose) |

## Quick start with Docker

Requires Docker Engine, Docker Compose, and an HTTP(S) origin served by a reverse proxy. A fresh SQLite/local-storage installation needs only one YAML file: no Git, no source checkout, no seccomp JSON, and no external initialization scripts. Existing installations must read the [release requirements](https://workhold.github.io/doca/#/en/releases/0.3.8) and retain their project name, volumes, databases, attachments and master key.

```sh
# 1. Download the standalone configuration into a permanent deployment directory
mkdir doca && cd doca
curl -fL https://github.com/workhold/doca/releases/download/v0.3.8/doca-compose-v0.3.8.yaml -o compose.yaml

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

For servers without GitHub access, [transfer deployment files](https://workhold.github.io/doca/#/en/operations/deployment-without-github) without Git or source code. The supplier runs `node scripts/pack-deployment.mjs` to generate the bundle; the guide also includes copyable Compose, `.env`, and initialization steps. If registries are unreachable too, deliver the matching image with `docker save` / `docker load`.

## One-click deploy

[![Deploy on RepoCloud](https://d16t0pc4846x52.cloudfront.net/deploylobe.svg)](https://repocloud.io/details/Doca/)

## Development

Node.js 22.12 or newer and pnpm 11.25.0:

```sh
pnpm install --frozen-lockfile
cp .env.example .env
# Set a writable absolute storage root; replace the public master-key sample for a fresh install.
pnpm dev
```

Open `http://127.0.0.1:39130`. Initialize the administrator with `bash scripts/bootstrap-admin-local.sh`. `pnpm check` runs TypeScript, tests, and the Web build. See [development](https://workhold.github.io/doca/#/en/development/development).

## Documentation

[English](https://workhold.github.io/doca/#/en/) · [简体中文](https://workhold.github.io/doca/#/zh-cn/) · [繁體中文](https://workhold.github.io/doca/#/zh-hant/) · [日本語](https://workhold.github.io/doca/#/ja/) · [Français](https://workhold.github.io/doca/#/fr/) · [한국어](https://workhold.github.io/doca/#/ko/) · [Español](https://workhold.github.io/doca/#/es/) · [Русский](https://workhold.github.io/doca/#/ru/)

- [User guide](https://workhold.github.io/doca/#/en/getting-started/user-guide)
- [Browser assistant](docs/browser-assistant.md) · [MCP services](docs/mcp.md) · [Desktop client](docs/desktop-client.md)
- [Deployment and configuration](https://workhold.github.io/doca/#/en/operations/deployment)
- [Plugin development](https://workhold.github.io/doca/#/en/plugins/plugin-development)
- [HTTP API](https://workhold.github.io/doca/#/en/reference/api); the running application also provides `/api/openapi.json`.
- [Release notes](https://workhold.github.io/doca/#/en/releases/0.3.8)
- [Documentation source](docs/README.md)

For a documentation preview, run `pnpm docs:dev` and open `http://127.0.0.1:39140/#/en/`. `pnpm docs:check` verifies language editions and local links. See the GitHub Pages setup in [documentation maintenance](docs/documentation.md).

## Contact the author

- Email: [smartdoca@163.com](mailto:smartdoca@163.com)
- WeChat: `smartdoca`

## License

[MIT](LICENSE). The separately published rich text, spreadsheet, Markdown, canvas, and slides editors use the same license.
