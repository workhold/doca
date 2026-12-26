<h1 align="center">Doca</h1>

<p align="center"><strong>可自托管的文档与知识库工作台</strong></p>

<p align="center">在自己的服务器上运行 Doca，将文档和文件存入你管理的存储。采用 <a href="LICENSE"><strong>MIT 开源许可证</strong></a>。</p>

<p align="center">
  <a href="#docker-快速开始"><strong>用 Docker 自托管</strong></a> ·
  <a href="#五种协作编辑器">查看五种编辑器</a> ·
  <a href="https://d.smartdoca.cc">在线体验</a> ·
  <a href="https://workhold.github.io/doca/#/zh-cn/">文档</a>
</p>

<p align="center"><a href="README.md">English</a> · 简体中文 · <a href="README.zh-Hant.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.fr.md">Français</a> · <a href="README.ko.md">한국어</a> · <a href="README.es.md">Español</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src="docs/images/zh-cn/connected-clients.webp" width="1280" alt="Web 端、桌面版、手机端与 DeepSeek Harness 插件连接同一套自托管 Doca 服务">
</p>

<p align="center">
  Web 端、桌面版、手机端和 DeepSeek Harness 都能接入你的 Doca 站点，按账号权限访问文档和文件。<br>
  <a href="#手机端和桌面端">下载桌面版和手机端</a> ·
  <a href="integrations/dsh-doca/README.zh-CN.md">安装 DSH 插件</a>
</p>

## Docker 快速开始

全新单机安装使用 SQLite、本地文件存储和一份 Compose 配置，需要 Docker Engine、Docker Compose 和 HTTP(S) 反向代理。已有部署更换版本前，先阅读[发行要求](https://workhold.github.io/doca/#/zh-cn/releases/0.3.39)，保留原项目名、持久卷、数据库、附件和主密钥。

```sh
# 1. 在固定部署目录下载单文件配置
mkdir doca && cd doca
curl -fL https://github.com/workhold/doca/releases/download/v0.3.39/doca-compose-v0.3.39.yaml -o compose.yaml

# 2. 用 openssl rand -hex 32 生成主密钥
# 编辑 compose.yaml，填写 DOCA_ORIGIN 和 DOCA_CREDENTIAL_MASTER_KEY
chmod 600 compose.yaml

# 3. 拉取、启动并等待 healthy
docker compose pull
docker compose up -d
docker compose ps

# 4. 初始化管理员，按终端提示输入账号与密码
docker compose exec doca bash docker/admin.sh bootstrap
```

密码至少 12 位，没有默认账号。Compose 绑定 `127.0.0.1:39120`，浏览器访问前需要配置 HTTP(S) 反向代理。SQLite、文件、插件和 AI 数据库保存在 `doca_data` 卷。

[完整快速开始](https://workhold.github.io/doca/#/zh-cn/getting-started/quickstart)包含 `.env`、反向代理、健康检查、管理员恢复和数据保留说明。

使用 Debian 12 的服务器可查看[原生一键安装向导](docs/deployment.zh-CN.md#linux-原生一键安装)。

<details>
<summary>无需访问 GitHub 的部署</summary>

业务服务器无法访问 GitHub 时，按[无需访问 GitHub 的部署](https://workhold.github.io/doca/#/zh-cn/operations/deployment-without-github)转交部署文件即可，不需要 Git 或源码。交付方执行 `node scripts/pack-deployment.mjs` 生成部署包；指南也提供可复制的 Compose、`.env` 和初始化步骤。镜像仓库也不通时，可通过 `docker save` / `docker load` 离线交付同版本镜像。

</details>

[![Deploy on RepoCloud](https://d16t0pc4846x52.cloudfront.net/deploylobe.svg)](https://repocloud.io/details/Doca/)
[![部署到 Weeny Cloud](https://weeny.cloud/deploy-on-weeny-cloud.svg)](https://weeny.cloud/deploy/doca)
[![Self-host on Simafri](https://www.simafri.com/assets/img/self-host-on-simafri.svg)](https://www.simafri.com/en/guides/self-host-doca/)

## 赞助商

[![Doca × Infistar 无限星河AI 赞助横幅](docs/images/sponsors/infistar-zh-cn.jpg)](https://www.infistar.cc/register?aff=DOCA&ref_source=link)

**Doca × Infistar 无限星河AI**｜Claude、GPT、Gemini、Grok、DeepSeek 等全家桶，一个 Key，官方价的零头。

低至官方 0.1 折，省 99%。100% 官方纯血模型，每个模型都能验真。上千线路安全冗余自动切换。200+ 个模型、16 个品牌一个 Key 全搞定。100+ 顶级开源项目推荐。AI 助手、浏览器插件和 MCP 随时配模型。

Doca 用户通过[专属链接](https://www.infistar.cc/register?aff=DOCA&ref_source=link)注册直接送 ¥5。

## 五种协作编辑器

实时共同编辑、评论和查看版本历史。用知识库组织文档，也可以接入自己的 AI 模型处理有权访问的资料。

| 编辑器 | 界面预览 |
| --- | --- |
| **富文本**<br>协作撰写方案、指南与会议纪要 | <a href="docs/images/zh-cn/rich-text.jpg"><img src="docs/images/zh-cn/rich-text.jpg" width="360" alt="Doca 在线文档编辑器：团队协作指南与知识库目录"></a> |
| **Markdown**<br>整理技术笔记与代码片段 | <a href="docs/images/zh-cn/markdown.jpg"><img src="docs/images/zh-cn/markdown.jpg" width="360" alt="Doca Markdown 编辑器：研发笔记的源码与预览分屏"></a> |
| **在线表格**<br>管理预算与项目进度 | <a href="docs/images/zh-cn/spreadsheet.jpg"><img src="docs/images/zh-cn/spreadsheet.jpg" width="360" alt="Doca 在线表格编辑器中的项目预算"></a> |
| **幻灯片**<br>制作汇报与演示文稿 | <a href="docs/images/zh-cn/slides.jpg"><img src="docs/images/zh-cn/slides.jpg" width="360" alt="Doca 幻灯片编辑器中的产品介绍"></a> |
| **无限画布**<br>绘制流程图与思维导图 | <a href="docs/images/zh-cn/canvas.jpg"><img src="docs/images/zh-cn/canvas.jpg" width="360" alt="Doca 无限画布：项目流程图、思维导图与行动表格"></a> |

<p align="center"><sub>编辑器截图来自 Doca 0.3.0 简体中文界面，使用隔离环境中的示例内容。</sub></p>

## 手机端和桌面端

[下载 Android APK、macOS DMG 或 Windows 安装包](https://github.com/workhold/doca/releases/latest) · [桌面客户端指南](docs/desktop-client.zh-CN.md)

<p align="center">
  <img src="docs/images/zh-cn/mobile-workspace.jpg" width="230" alt="Doca 手机端的最近文档列表，显示文档来源与权限标注">
  <img src="docs/images/zh-cn/mobile-assistant.jpg" width="230" alt="Doca 手机端的 AI 助手与对话输入区">
</p>

<p align="center"><sub>Doca 0.3.8 手机端的最近文档与 AI 助手</sub></p>

![Doca 桌面端的多标签工作台与后端切换入口](docs/images/zh-cn/desktop-workspace.jpg)

<p align="center"><sub>Doca 0.3.0 桌面端多标签工作台</sub></p>

<details>
<summary>桌面客户端连接与登录</summary>

Doca 桌面客户端（Windows、macOS）连接你部署的 Doca 服务：工作空间支持多标签页与多窗口，可同时连接多个后端，退出或移除某个后端只关闭它自己的页面。登录走系统浏览器授权，桌面凭证保存在本机加密文件中；窗口、标签和路由按后端分别保存，下次启动自动恢复。插件仍安装并运行在你的服务端，桌面端通过认证代理加载。

当前安装包未做签名与公证：macOS 首次打开需右键 →「打开」，Windows 可能出现 SmartScreen 提示。服务端需为 0.2.37 或更高版本。详见[桌面客户端](docs/desktop-client.zh-CN.md)。

</details>

## 主要功能

![Doca 工作台：最近访问的文档、团队知识库与 AI 助手入口](docs/images/zh-cn/workspace.jpg)

- **知识库**提供文档目录，支持多人共建知识册、整理来源和人工审阅。
- **个人 AI 助手**能读取有访问权限的文档和 PDF、Office 附件，生成或编辑图片，并分析网页材料。需要配置模型和服务。
- **浏览器插件**支持从 Chrome 或 Edge 收录网页与选区，保留正文、来源和图片。可保存到新文档或追加到指定文档，并在侧栏调用 Doca AI 整理网页。
- **MCP 服务**让 Codex 等外部 AI 使用已授权的 Doca 工具和 SKILL，支持个人接入和管理员代用户集成。
- **DeepSeek Harness 插件**让 DSH 的对话使用你已授权的 Doca 工具：阅读、搜索和编辑文档、与站点交换文件，结构性变更先确认；还能不离开 DSH 就打开 Doca 站点。
- **文件与分享**支持个人文件、共享文件夹、邀请、权限控制、分享链接、搜索、通知和回收站。文件可存储在本地或兼容 S3 的服务。
- **多语言和多种登录方式**，支持密码、手机验证码、OIDC、Google、GitHub、微信扫码和 QQ 登录。外部登录和短信需配置对应服务。
- **私有化部署与扩展**支持 Docker 和单机 SQLite，多副本可共享 PostgreSQL、Redis 和文件存储。业务插件通过公开的 `@smartdoca/plugin-sdk` 开发。

一次部署只有一套账号系统。默认镜像不安装随手记、邮箱、日历、会员或内容审核插件。模板和素材需要单独安装提供者，详见[功能与边界](https://workhold.github.io/doca/#/zh-cn/getting-started/features)。

<details>
<summary>把网页资料带回自己的知识库</summary>

在个人设置的「浏览器助手」中配置收录方案，下载本站配置的扩展，在 Chrome / Edge 中加载已解压的文件。插件跟随 Doca 网站登录，可把整页或选区保存到个人文档、知识库目录，或追加到指定文档。当前通过下载包安装，未提供浏览器扩展商店安装。

网页右侧工具条可以收录、打开 Doca 助手和进入设置。侧栏支持总结与整理当前网页，使用站点配置的模型、计量和审批；会话可回到 Doca 继续。来源网页会进入关联资源，浏览器会话以网页名称开头，方便查找。详见[浏览器助手安装与使用](docs/browser-assistant.zh-CN.md)。

</details>

<details>
<summary>让外部 AI 使用 Doca 的工具与 SKILL</summary>

Doca 提供 Streamable HTTP MCP 服务，让支持 MCP 的客户端发现已授权的工具、读取 SKILL 手册、操作文档与文件。个人服务以本人身份执行；公司服务供系统集成使用，每次操作显式指定目标用户。服务授权和资源权限同时生效，token 可以独立重置、关闭或撤销。

在个人设置中启用 MCP 并创建服务，复制界面生成的接入配置；管理员可在后台管理公司 MCP 服务。token 只在创建或重置时显示，保存在客户端环境变量中即可。详见[MCP 服务与接入](docs/mcp.zh-CN.md)。

</details>

<details>
<summary>在 DeepSeek Harness 里使用 Doca</summary>

Doca 的官方 DeepSeek Harness（DSH）插件把 Doca 带进 DSH 的对话：模型可以阅读、搜索和编辑你有权访问的文档、与站点交换文件，创建、移动和删除前先让你确认。保存的多个 Doca 站点可以在插件里切换，站点本身也能在 DSH 的中间主列或右侧栏里打开。

DSH 上游更新频繁，Doca 插件会尽量跟进最新版本，不兼容旧版 DSH。安装前请先核对[插件要求的 DSH 版本](integrations/dsh-doca/README.zh-CN.md#安装)，再在「插件 → 添加插件」里输入 `@smartdoca/dsh-doca`。Doca 账号需要开启个人 MCP。

</details>

## 文档

[English](https://workhold.github.io/doca/#/en/) · [简体中文](https://workhold.github.io/doca/#/zh-cn/) · [繁體中文](https://workhold.github.io/doca/#/zh-hant/) · [日本語](https://workhold.github.io/doca/#/ja/) · [Français](https://workhold.github.io/doca/#/fr/) · [한국어](https://workhold.github.io/doca/#/ko/) · [Español](https://workhold.github.io/doca/#/es/) · [Русский](https://workhold.github.io/doca/#/ru/)

- [使用指南](https://workhold.github.io/doca/#/zh-cn/getting-started/user-guide)
- [浏览器助手](docs/browser-assistant.zh-CN.md) · [MCP 服务](docs/mcp.zh-CN.md) · [桌面客户端](docs/desktop-client.zh-CN.md) · [DeepSeek Harness 插件](integrations/dsh-doca/README.zh-CN.md)
- [部署与配置](https://workhold.github.io/doca/#/zh-cn/operations/deployment)
- [接入官方模板](docs/creation-resources.zh-CN.md) · [workhold/doca-templates](https://github.com/workhold/doca-templates)
- [插件开发](https://workhold.github.io/doca/#/zh-cn/plugins/plugin-development)
- [HTTP API](https://workhold.github.io/doca/#/zh-cn/reference/api)，运行中的应用还提供 `/api/openapi.json`。
- [发行记录](https://workhold.github.io/doca/#/zh-cn/releases/0.3.39)
- [文档源码](docs/README.zh-CN.md)

预览文档时，执行 `pnpm docs:dev` 并打开 `http://127.0.0.1:39140/#/zh-cn/`。`pnpm docs:check` 校验语言版本和本地链接。GitHub Pages 设置见[文档维护](docs/documentation.zh-CN.md)。

## 源码开发

需要 Node.js 22.12 或更新版本，以及 pnpm 11.25.0：

```sh
pnpm install --frozen-lockfile
cp .env.example .env
# 把存储 root 改为本机可写的绝对路径；首次安装替换公开示例主密钥。
pnpm dev
```

打开 `http://127.0.0.1:39130`，通过 `bash scripts/bootstrap-admin-local.sh` 初始化管理员。`pnpm check` 执行 TypeScript 检查、测试和 Web 构建。详见[开发环境](https://workhold.github.io/doca/#/zh-cn/development/development)。

## 常用地址

[官网](https://i.smartdoca.cc) · [插件商城](https://store.smartdoca.cc) · [发行版本](https://github.com/workhold/doca/releases)

[使用问答与功能建议](https://github.com/workhold/doca/discussions) · [报告缺陷](https://github.com/workhold/doca/issues/new/choose)

> [!NOTE]
> [在线演示](https://d.smartdoca.cc)用于体验，数据会不定期清理，请不要存放重要数据。

## 联系作者

- 微信：`smartdoca`
- 邮箱：[smartdoca@163.com](mailto:smartdoca@163.com)

## 许可证

[MIT](LICENSE)。单独发布的富文本、表格、Markdown、画布和幻灯片编辑器采用同一许可证。
