# 部署 Doca

[English](deployment.md) · **简体中文** · [繁體中文](deployment.zh-Hant.md) · [日本語](deployment.ja.md) · [Français](deployment.fr.md) · [한국어](deployment.ko.md) · [Español](deployment.es.md) · [Русский](deployment.ru.md)

## Linux 原生一键安装

在使用 systemd 的全新 Debian 12 服务器（amd64 或 arm64）上，准备 curl 和 CA 证书。待[正式版本](https://github.com/workhold/doca/releases)提供原生安装器后，运行一条命令。

```sh
curl -fsSL https://github.com/workhold/doca/releases/latest/download/doca-install.sh | sudo bash
```

向导会询问管理员账号和密码、浏览器访问地址、站点默认语言、数据库和文件存储。单机可选择 SQLite 和本地磁盘。选择 PostgreSQL 时填写独立的空主库、空 Webhook 投递库和可选的空插件业务库连接。选择 S3 兼容存储时填写私有桶、区域和凭据；按服务商要求填写自定义端点并选择路径式寻址。参见[配置说明](configuration.zh-CN.md)和[文件存储](storage.zh-CN.md)。

安装器校验对应架构的运行包，通过 APT 和独立的 Python 环境安装 PDF 和 Office 渲染依赖。Doca 在 `127.0.0.1:39120` 健康后，安装器启用 `doca.service` 开机启动。远程访问时，在向导填实际 HTTP(S) 地址，并将 HTTP 和 WebSocket 请求通过[反向代理](#反向代理)转发至该端口。

程序位于 `/opt/doca`，配置位于 `/etc/doca/doca.env`，本地数据位于 `/var/lib/doca`。配置包含站点主密钥及外部数据库和云存储凭据，备份数据库和文件时一起保留。

```sh
sudo systemctl status doca.service
sudo journalctl -u doca.service -f
sudo systemctl restart doca.service
```

可用同版本安装器和原配置继续安装。SQLite 和本地磁盘支持无人值守安装，成对传入 `--admin-login` 和 `--admin-password-file`，也可指定 `--origin` 和 `--locale`。通过管道运行时用 `sudo bash -s -- <选项>` 传参。已下载的 `doca-install.sh` 可通过 `--archive` 读取本地运行包和同目录匹配的 `.sha256` 文件。渲染依赖仍由系统软件源和 Python 包源提供。

## Docker 部署

一台服务器可以运行 main 分支 `compose.yaml` 指定的镜像。单个容器使用 SQLite，不需要 PostgreSQL 或 Redis。只有运行多个应用副本时才需要它们。见 [单实例与水平扩展部署](horizontal-scaling.zh-CN.md)。

## 条件

- Docker Engine 和 Docker Compose 插件。
- 可访问的域名或内网地址；可信内网 HTTP 部署不强制 TLS 证书。
- 与容器在同一台机器上的反向代理。Compose 只把 Doca 发布在 `127.0.0.1:39120`。

代理需要转发 HTTP，以及 WebSocket 路径 `/api/v1/ws`。保留原始 `Host` 头。

## 文件

可以拉取 main 分支的部署文件，也可以转交[无需访问 GitHub 的部署包](deployment-without-github.zh-CN.md)。业务服务器无需拉取源码。新镜像内置 `docker/admin.sh`，可在启动后执行 `docker compose exec doca bash docker/admin.sh bootstrap` 初始化管理员，或传入 `reset-password` 重置密码；宿主脚本方式仍按原路径工作。新渲染器不需要宿主 seccomp JSON。打包命令另生成一个用于全新安装的独立 YAML，可直接在文件中填写来源与主密钥。此改造必须配合重新构建的新镜像，不能直接用于未改造的已发布旧镜像。

```sh
git clone --branch main --depth 1 https://github.com/workhold/doca.git
cd doca
cp docker.env.example .env
```

第一次启动前先修改 `.env`。

## 必填配置

文件存储还需要 `DOCA_FILE_STORE_ID` 和 `DOCA_FILE_STORES_JSON`，示例见 `docker.env.example`。后端路径和密钥通过环境变量提供，管理页只读展示。见[文件存储](storage.zh-CN.md)。

当前宿主使用数据库代际 `doca-2026-10-12-book-payload-storage-v1`。对已发布 0.1.22 的 `doca-2026-10-09-history-storage-v1`，启动时以最新 DDL 检查并对齐结构、记录新代际；旧 SQL 知识册成果等全部业务行原样保留，不增加正文转换、单独清理或旧正文适配。残留旧知识册记录可能需人工处理，已有 0.1.23 对象存储数据保留。见[数据库结构演进](database-schema-evolution.zh-CN.md)及[当前发行要求](releases/0.3.39.zh-CN.md)。0.1.13 的准确基线 `doca-2026-10-08-knowledge-books-v2` 仍需按下方步骤显式升级历史存储。保留原数据库、私有对象、配置和凭证主密钥。

`DOCA_ORIGIN` 是用户在浏览器里打开的地址。包括生产环境在内，均支持 HTTP 和 HTTPS。不要加子路径、查询参数或片段；根路径末尾斜杠会被规范化。

```text
DOCA_ORIGIN=https://docs.example.com
```

Docker 示例已经提供必填存储值；首次单机部署修改来源，并用 `openssl rand -hex 32` 生成的值替换公开示例 `DOCA_CREDENTIAL_MASTER_KEY`。主密钥对无插件部署也必填，已有部署保留原密钥；必填存储值保持不变，PostgreSQL 和 Redis 按需配置。默认值、S3 必填字段及独立 Webhook/AI 存储见[配置说明](configuration.zh-CN.md)。

## 启动

0.1.26 将插件改为与核心库分开的[共享业务数据库](plugin-database-isolation.zh-CN.md)。在 0.1.25 正常卸载全部外部业务插件，再停止全部实例。插件私有业务记录、凭证和对象按确认方案丢弃，不迁移；核心数据和普通文件保留。移除旧的每插件配置，只需配置一次 PostgreSQL 业务库／账号（SQLite 自动创建），再重装并重新配置插件。详见 [0.1.26 升级要求](releases/0.1.26.zh-CN.md)。

更新前停止全部旧宿主并备份数据库。当前宿主首次启动自动对齐 0.1.22 结构并保留全部业务记录，无需手工知识册命令。旧 SQL 成果不适配新版对象格式，残留记录按需人工处理。若需把它们保留为可用成果，可在首次启动前执行既有可选[无损离线转换](knowledge-book-storage-verification.zh-CN.md)。更早支持代际先完成下方历史升级。所有宿主和 Web 构建一起更新。

### 从 0.1.13 升级

先停止全部 Doca 实例，完整备份数据库（SQLite 包括 WAL）、文件存储和配置，保留原 `DOCA_CREDENTIAL_MASTER_KEY`。使用 main 当前部署文件及其匹配镜像，拉取后在原部署环境中执行一次离线维护容器：

```sh
docker compose stop
docker compose pull
docker compose run --rm --no-deps doca node --import tsx apps/server/src/bootstrap/history-storage.ts upgrade --apply
```

命令只接受 `doca-2026-10-08-knowledge-books-v2`，不创建或重置数据库。升级事务增加历史归档表与任务，保留全部快照原字节。默认保留所有业务快照。每份文档最近 20 个快照保存在数据库，更早的逐个归档。管理员开启降采样后，仅本次开启后创建的快照符合条件，归档时每满 10 个保留最新 1 个，其余 9 个无法恢复。关闭后尚未提交的批次逐个保留，再次开启也不追溯。见[历史存储及回退](storage.zh-CN.md#历史快照存储与显式升级)。

该命令先记录 `doca-2026-10-09-history-storage-v1`，当前宿主启动后再按已批准规则对齐为 `doca-2026-10-12-book-payload-storage-v1`。直接历史回退命令只接受历史代际及其回退中断标记，不能撤销已经被当前宿主对齐的数据库。回退前先阅读[历史维护限制](storage.zh-CN.md#历史快照存储与显式升级)和[知识册存储恢复](knowledge-book-storage-verification.zh-CN.md)。保留后续写入和文件字节；已抽稀的 9 个只能从升级前备份恢复。不要把旧镜像直接指向新版数据库。

```sh
docker compose pull
docker compose up -d
```

`docker compose up -d` 会拉取 `compose.yaml` 指定的镜像。只有要从当前检出构建镜像时才加 `--build`。

检查容器：

```sh
docker compose ps
curl -fsS -H 'Host: docs.example.com' http://127.0.0.1:39120/health
```

将 `docs.example.com` 替换为配置来源的主机名，非标准端口也需带上。镜像内置探针已经携带正确 Host，等待 `docker compose ps` 显示 `healthy`。直接以回环地址 curl 会返回 421。

健康的进程返回 `status: "ok"`，`version` 为实际镜像版本。

文档渲染还需实际部署检查：当前检出新增 LibreOffice 和启用沙箱的 Chromium，可选 SAM 另需可信 Linux 运行环境。组件边界、内置 Chromium seccomp 策略和显式 SAM 挂载见 [Docker 文档渲染器](docker-rendering.zh-CN.md)，服务健康不代表这些工具已经可用。

SQLite、上传文件和 AI 数据库保存在 `doca_data` 卷。首次启动时数据库必须是空的。非空数据库必须属于支持的兼容代际；已审定的新增结构会自动补齐，破坏性或语义差异会报告待确认。不要删除已经有用户的数据库。

## 可选的 Meilisearch 服务

Doca 可以仅依靠数据库启动并进行关键词搜索。如需片段检索，请在 Doca 服务器或容器可访问的内网中单独安装[官方发布的 Meilisearch](https://github.com/meilisearch/meilisearch/releases)。Doca 要求版本至少为 1.10，并在运行时检测实际能力。本地测试使用 1.59.0。

1. 在「服务凭据」中将准确的 HTTP(S) 来源加入 `search.allowedOrigins`，在 `search.apiKey` 中保存服务密钥。地址中不要包含路径、凭据、查询参数或片段。
2. 在「搜索与发现」中将 `endpoint` 设为同一来源，设置专用索引名称 `indexName` 后启用搜索。密钥需允许管理和交换索引、读取任务状态。Doca 会创建并删除独立的临时索引，验证 `userProvided`、`distinct`、`hybrid` 和 `/similar`。
3. 查看能力检测结果和建索引进度。使用语义搜索时，请核对当前生效的向量模型并等待向量同步完成。开启重排、检索或总结前，请先查阅[搜索接口](api.zh-CN.md)，确认哪些查询词和片段会外发。

## Doca AI Hub

请使用包含 Doca AI Hub 的配套服务端和 Web 版本。升级前一并备份数据库、文件、配置、原有 `DOCA_CREDENTIAL_MASTER_KEY` 和搜索索引。Meilisearch、Infinity 与模型网关始终独立部署，不会打包进 Doca 容器。

Doca AI Hub 采用 Connection → Models 结构。连接创建后，规范化来源地址、基础路径和协议不可修改，一个连接可以包含多个模型。六个能力槽位是主对话、搜索总结、图片识别、图片生成、向量化和检索重排。图片生成保留 generate、reference、edit 三种操作覆盖。密钥按连接使用 CAS 轮换，新密钥检测通过后才原子替换，不会触发向量索引重建。

`DOCA_AI_HUB_ALLOWED_ORIGINS` 是可选的。未配置时，管理员可以添加公网 HTTPS、本机回环地址（`127.0.0.1`、`::1` 或仅解析到回环的 `localhost`）以及 RFC1918 局域网地址，用于 Ollama、Infinity 或自建网关。配置后，来源地址必须匹配规范化白名单。两种模式都会检查全部 DNS A/AAAA 结果，并为本次请求固定已检查的地址。系统始终拦截云元数据和 link-local 地址、IPv4-mapped IPv6 绕过、URL 凭据、查询参数、片段、路径穿越、重定向和私有管理路径。

```dotenv
# 可选的企业白名单
DOCA_AI_HUB_ALLOWED_ORIGINS=https://models.example.org
DOCA_AI_HUB_GATEWAY_BASES=https://models.example.org/edge/v1
```

网关可以使用标准 `/v1` 或 `/api/v1`，也可以使用明确批准的反向代理前缀。基础路径在 Hub 中单独填写。原生 Linux 将变量写入 `/etc/doca/doca.env`。Compose 请用覆盖文件显式传入并执行 `docker compose config --quiet` 检查，模型密钥只在 Hub 中录入，不写入示例文件。

1. 打开「管理中心 → AI 能力 → Doca AI Hub」。添加直连厂商或标准网关，检测协议，获取模型 ID，必要时批量添加模型，并在绑定前逐项检测能力。确认接收方、外发内容和可能的费用。
2. **破坏性变更。** 升级前请妥善备份 API 密钥。已有 AI Hub 绑定继续生效。此前使用旧版 AI 配置的站点，升级后需在 AI Hub 重新添加连接、探测模型、绑定槽位并选择联网服务。系统不再导入或使用旧配置。向量化槽位未绑定时仅使用关键词检索。历史会话、技能、用量、积分、审计记录和向量索引均保留。
3. 更换 embedding fingerprint 需要明确确认分阶段重建。若状态为「切换结果待核实」（`ambiguous`），保留两个索引并使用关键词搜索，恢复原 Meilisearch 任务记录，切勿手动重复切换。核对新语义结果和备份后，再确认「清理旧索引」。详见[恢复说明](ai-runtime-contract.md#embedding-replacement-and-recovery)。

## 服务端版本检查

Doca 默认开启自动检查更新，首次启动时即可发起检查。Doca 通过该请求查询最新稳定版，官方插件商店用它统计在线部署和每日去重上报数。

### 关闭自动检查更新

1. 用系统管理员账号登录 Doca，打开 **管理中心 → 站点与服务 → 站点信息**。
2. 在 **软件版本** 卡片关闭 **自动检查更新**。页面显示 **已关闭版本检查** 即表示设置已保存。

关闭后立即停止安排新的检查。关闭前已开始的检查仍可能到达商店。设置保存在站点数据库中，对使用同一数据库的所有副本生效，重启后继续有效。

### 上报字段

Doca 服务端向官方插件商店发送 `POST https://store.smartdoca.cc/api/v1/doca/releases/check`。使用同一数据库的所有副本合计每 60 分钟最多尝试一次，失败的尝试也计入间隔。

JSON 请求体只包含以下三个字段。商店接收请求时也可看到连接来源 IP。

| 字段              | 发送的值                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `protocolVersion` | 固定整数 `1`，表示检查协议版本。                                                             |
| `currentVersion`  | 当前运行的 Doca 服务端版本，例如 `0.3.4`。                                                   |
| `deploymentId`    | 随机生成并保存在站点数据库中的 UUID v4。使用同一数据库的所有副本共用此标识，重启后继续使用。 |

商店按部署标识去重。最后一次成功上报满 3 小时后，该部署退出在线统计。[版本检查协议](doca-release-check-protocol.md)

发现新版本时，先阅读发布说明并备份。将现有 Compose 文件里 `doca` 服务的 `image` 改为页面给出的镜像标签，保留项目名、存储卷和凭据。在原部署目录运行以下命令。

```sh
docker compose pull doca && docker compose up -d --no-deps doca
```

## 反向代理

在同一台机器上用 Caddy 或 Nginx 终止 TLS，并转发到 `127.0.0.1:39120`。

```caddyfile
docs.example.com {
	reverse_proxy 127.0.0.1:39120
}
```

Caddy 默认代理 WebSocket 升级。Nginx 需要在 `/api/v1/ws` 上设置 `Upgrade` 和 `Connection` 头。

`DOCA_TRUST_PROXY` 默认空值，不信任任何转发头，回环连接也不例外。需要审计和限流识别真实客户端 IP 时，只配置应用实际看到的代理 IP/CIDR。Docker 桥接可能让宿主机代理表现为桥接网关，而非 `127.0.0.1`，应先核对网络。未配置时代理后的用户可能共享代理 IP 的限流额度。

如果另一台机器上的负载均衡器连到这台主机，把容器端口发布到内网接口，而不是只绑定回环地址，并把 `DOCA_TRUST_PROXY` 设为该负载均衡器的 IP 段。不要信任整个公网。

可信内网 HTTP 站点可设置 `DOCA_ORIGIN=http://doca.internal`，并通过 HTTP 反向代理提供该地址；也可将容器端口发布到指定内网接口，并在来源中带上端口。仓库 Compose 默认只绑定回环接口。无需改成开发模式，仍使用生产模式；HTTP 支持不改变 Host 或 Origin 校验。

## 创建管理员

没有默认账号或密码。容器健康之后，在存放 `compose.yaml` 的目录执行：

```sh
bash scripts/bootstrap-admin.sh
```

脚本会询问账号和密码。密码至少 12 位。它只传给这一次容器命令。数据库保存哈希。已经有管理员时，命令会停止，不会修改当前密码。

## 修改密码

已登录用户打开 `#/account`，选择「修改密码」。新密码至少 12 位。保存后，该账号的全部会话都会退出。

管理员无法登录时，在部署目录重置已有账号：

```sh
bash scripts/reset-admin-password.sh
```

这不会创建账号，也不能通过 HTTP 调用。如果数据库文件被锁住，先执行 `docker compose stop`，重置密码，再执行 `docker compose up -d`。不要把账号或密码写进 `.env`。

## 目录响应压缩

Doca 为至少 1 KiB 的成功目录 JSON 响应协商 gzip，覆盖分页目录、路径查询和带 `tree=true` 与 `libraryId` 的整树查询。可用请求头 `Accept-Encoding: gzip` 和响应头 `Content-Encoding` 验证。响应使用 `Vary: Accept-Encoding` 并保留 `Cache-Control: no-store`。反向代理可转发上游编码和缓存响应头。目录接口见[知识库目录接口](large-list-audit.md#知识库目录接口)。

## 静态资源

HTML 页面和接口留在 `DOCA_ORIGIN`。`DOCA_ASSET_BASE` 只改写这份 HTML 里的 `/assets/...` 地址。

服务端根据 `Accept-Encoding` 协商 Brotli（`br`）、gzip 或原始字节，并返回 `Vary: Accept-Encoding`。资源 URL 和构建文件不变，已有构建目录也可使用；HTML 中的资源前缀先改写、再压缩。每个进程最多缓存 32 MiB 已编码的公开静态资源，不向镜像添加额外压缩副本，也不通过此路由压缩私有 API 或文件响应。反向代理/CDN 须保留编码协商和 `Vary`，或自行处理压缩。这项优化影响浏览器传输；Docker 使用自己的镜像层压缩和缓存。

构建出的 `/cad/` worker 和 WASM 同样支持编码协商；由于文件名不带哈希，继续使用 `no-cache`。声明以外的 CAD 路径不开放。

留空时，JavaScript、CSS 和其他构建文件由容器从 `/assets` 提供。填写时使用没有账号信息、查询参数、哈希或末尾斜杠的 HTTP(S) 前缀：

```text
DOCA_ASSET_BASE=https://cdn.example.com/doca/0.1.11
```

页面里原来的 `/assets/index-abc.js` 会变成：

```text
https://cdn.example.com/doca/0.1.11/assets/index-abc.js
```

把整个 `apps/web/dist/assets` 目录发布到这个前缀下，并保留 `assets` 这一层。文件名包含内容哈希，必须和同一个镜像里的 HTML 一致。接口请求仍发往 `DOCA_ORIGIN`。

正式标签 `v1.2.3` 会构建网页，并把 `doca-web-assets-v1.2.3.tar.gz` 附到 GitHub Release。解压后保留 `assets` 目录，放到会为 ES module 发送跨源响应头的 CDN 上。不要把 `github.com/.../releases/download` 当作 `DOCA_ASSET_BASE`。推送到 `main`，或 `v1.2.3-rc.1` 这类预发布标签，不会创建这个 Release。

容器仍保留自己的 `/assets` 文件。样式表里用根路径引用的字体和图片继续从 Doca 加载。

`index.html` 使用 `Cache-Control: no-cache`，发版后重新打开会拿到新页面。`/assets/` 下带哈希的文件使用 `Cache-Control: public, max-age=31536000, immutable`，缓存一年。内容变化时文件名会变，所以拿到新 HTML 之后不会继续用旧脚本。`DOCA_ASSET_BASE` 前面的 CDN 也要对这些带哈希的文件使用同样的长期缓存。

### 给静态 CDN 设置响应头

`DOCA_ASSET_BASE` 只改 URL，不会配置 CDN。上传构建文件到 S3 时，为 JS/CSS/字体等设置对象元数据 `Cache-Control: public, max-age=31536000, immutable`，并保留正确的 Content-Type（例如 JS 为 `text/javascript`，CSS 为 `text/css`）。如果无法更新已有对象，可在 CloudFront 的静态 `*/assets/*` behavior 上关联 **Response headers policy**：在 **Custom headers** 添加同样的 Cache-Control，启用 **Override**。跨域 ES module 还需要 `Access-Control-Allow-Origin: https://doca.example.com`；这些公开构建文件也可以用 `*`，无需发送凭据。不要把策略关联到 HTML、接口或私有文件 behavior。

CloudFront 的 **Cache policy** 单独控制边缘缓存，建议静态哈希文件 Minimum TTL = 0，Default/Maximum TTL = 31536000 秒。修改 Response headers policy 只改变发给浏览器的头，不改变边缘 TTL，见 [AWS 响应头策略](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/modifying-response-headers.html)。发版上传新文件名，不覆盖旧哈希地址；保留旧版本文件供已打开的页面加载后续 chunk。

自建 Nginx 静态 CDN 可按发布目录配置（服务器加载标准 `mime.types`）：

```nginx
location /doca/0.2.12/assets/ {
    alias /srv/doca/0.2.12/assets/;
    add_header Cache-Control "public, max-age=31536000, immutable";
    add_header Access-Control-Allow-Origin "https://doca.example.com";
}
```

如 CDN 反代 Doca 已带 Cache-Control 的 `/assets/`，先用 `proxy_hide_header Cache-Control;` 隐藏源站该头，再添加新的头，避免重复。未找到文件的 404 不应得到一年缓存；示例故意没有使用 `always`。上线检查最终 CDN 响应：

```sh
curl -I https://cdn.example.com/doca/0.2.12/assets/<实际带哈希的JS文件名>.js
```

确认 Cache-Control、Content-Type 和跨域响应头；HTML 仍从 Doca 获取并重新验证。文档图片及受保护文件的缓存策略见[存储：图片的浏览器缓存与文件 CDN](storage.zh-CN.md#图片的浏览器缓存与文件-cdn)。

## 知识册正文转换

0.1.25 对支持的旧代际沿用普通结构对比并保留全部业务记录，不自动清理知识册、不增加旧正文适配，已有目标代际对象原样保留。若旧 SQL 成果需继续可用，既有[可选无损转换](knowledge-book-storage-verification.zh-CN.md)须在首次启动前执行；转换中断仍需带原清单完成。恢复备份时保留全部数据和后续写入，所有宿主及 Web 构建一起更新。
