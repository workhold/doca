# Deploy Doca

**English** · [简体中文](deployment.zh-CN.md) · [繁體中文](deployment.zh-Hant.md) · [日本語](deployment.ja.md) · [Français](deployment.fr.md) · [한국어](deployment.ko.md) · [Español](deployment.es.md) · [Русский](deployment.ru.md)

The Tauri desktop package includes the Web frontend and connects to a separately deployed host with desktop authorization routes. It has no bundled Node host. Build and verify each OS/architecture package independently. See [desktop client](desktop-client.md).

## Native Linux installation

On a fresh Debian 12 server (amd64 or arm64) with systemd, curl and CA certificates, use this command once the [release](https://github.com/workhold/doca/releases) includes the native installer.

```sh
curl -fsSL https://github.com/workhold/doca/releases/latest/download/doca-install.sh | sudo bash
```

The wizard uses the terminal to collect the administrator login and password, the browser-facing site URL, the default site language, the database and file storage. Choose SQLite and local disk for a self-contained site. For PostgreSQL, supply URLs for separate empty main and Webhook databases and, if needed, a separate empty plugin database. For private S3-compatible storage, supply the bucket, region and credentials, with a custom endpoint and path-style addressing when required. See [configuration](configuration.md) and [storage](storage.md).

The installer verifies the selected architecture's archive checksum and installs the PDF and Office dependencies through APT and a dedicated Python environment. It checks Doca at `127.0.0.1:39120`, then enables `doca.service` at boot. For remote access, set the real HTTP(S) origin in the wizard and [configure the reverse proxy](#reverse-proxy) to forward HTTP and WebSocket traffic to that address.

The application lives in `/opt/doca`, configuration in `/etc/doca/doca.env`, and local data in `/var/lib/doca`. Back up the configuration with the database and files. The configuration contains the installation key and any external database or storage credentials.

```sh
sudo systemctl status doca.service
sudo journalctl -u doca.service -f
sudo systemctl restart doca.service
```

The installer can resume a setup of the same release using its original configuration. For automation with SQLite and local storage, use `--admin-login` and `--admin-password-file` together, with optional `--origin` and `--locale`. When piping the script, pass options as `sudo bash -s -- <options>`. A downloaded `doca-install.sh` also accepts `--archive` with a local archive and its matching adjacent `.sha256` file. APT and the Python package source must remain available.

## Docker deployment

One server can run the image specified by `compose.yaml` on main. A single container uses SQLite and does not need PostgreSQL or Redis. Use those only when you run more than one application replica. See [single instance and horizontal scaling](horizontal-scaling.md).

## Requirements

- Docker Engine and the Docker Compose plugin.
- An HTTP(S) origin reachable by users. Public HTTPS needs DNS and a TLS certificate; trusted internal HTTP is also supported.
- A reverse proxy on the same machine as the container. Compose publishes Doca only on `127.0.0.1:39120`.

The proxy must forward HTTP and the WebSocket path `/api/v1/ws`. Keep the original `Host` header.

## Files

Clone the deployment files from main or transfer the [deployment bundle for servers without GitHub access](deployment-without-github.md). The business server does not need a source checkout. The rebuilt image includes `docker/admin.sh`: after startup, run `docker compose exec doca bash docker/admin.sh bootstrap`, or use `reset-password` to reset an existing administrator. Host wrapper scripts retain their existing entrypoints. The new renderer needs no host seccomp JSON. The packer also emits a standalone fresh-install YAML with editable origin/key values. These changes require a rebuilt image and cannot be used directly with an unmodified published old image.

```sh
git clone --branch main --depth 1 https://github.com/workhold/doca.git
cd doca
cp docker.env.example .env
```

Edit `.env` before the first start.

## Required settings

File storage also requires `DOCA_FILE_STORE_ID` and `DOCA_FILE_STORES_JSON`, as provided by `docker.env.example`. Backend paths and credentials are read from the environment; the administration page is read-only. See [file storage](storage.md).

The current host uses generation `doca-2026-10-12-book-payload-storage-v1`. Startup automatically aligns released 0.1.22 databases on `doca-2026-10-09-history-storage-v1` through current-DDL review/reconciliation and records the new generation. All old rows remain, including SQL book outcomes; no body conversion, cleanup or old-body adapter is added. Residual old book records can require manual handling. Existing 0.1.23 object data remains. See [database structure evolution](database-schema-evolution.md) and [current release requirements](releases/0.3.39.md). The exact 0.1.13 baseline `doca-2026-10-08-knowledge-books-v2` still needs the explicit history upgrade below. Preserve databases, private objects, configuration and the original credential master key.

`DOCA_ORIGIN` is the origin users type in the browser. HTTP and HTTPS are accepted, including in production. Use only the origin without a subpath, query, or fragment; a root trailing slash is normalized.

```text
DOCA_ORIGIN=https://docs.example.com
```

The Docker example already supplies the required file-store values. For a fresh single server, change the origin, generate a key with `openssl rand -hex 32`, and replace the public sample `DOCA_CREDENTIAL_MASTER_KEY`. The key is required even without plugins; existing deployments must keep their original key. Retain the file-store values; PostgreSQL and Redis are conditional. See [configuration](configuration.md) for defaults, S3 fields, and separate Webhook/AI stores.

## Start

0.1.26 changes plugin storage to one [shared business database](plugin-database-isolation.md), separate from core. On 0.1.25, normally uninstall every external business plugin before stopping all instances. Private business records, credentials and objects are discarded without migration; core data and ordinary files remain. Remove obsolete per-plugin settings, configure one PostgreSQL database/account once (SQLite is automatic), then reinstall and reconfigure plugins. See [0.1.26 upgrade requirements](releases/0.1.26.md).

Stop all old hosts and back up the database before updating. Released 0.1.22 schema aligns automatically on current startup with all existing business rows retained. No manual book command is required. Retained SQL book outcomes are not adapted to the native object format; handle residual records manually as needed. To preserve them as usable outcomes, run the existing optional [lossless conversion](knowledge-book-storage-verification.md) before first startup. Earlier supported generations first complete the history upgrade below. Update all host and web instances together.

### Upgrade from 0.1.13

Stop every Doca instance and back up databases (including SQLite WAL), file storage and configuration. Keep the original `DOCA_CREDENTIAL_MASTER_KEY`. Use the current main deployment files and their matching image. Pull it and run one offline maintenance container with the existing deployment environment:

```sh
docker compose stop
docker compose pull
docker compose run --rm --no-deps doca node --import tsx apps/server/src/bootstrap/history-storage.ts upgrade --apply
```

Only `doca-2026-10-08-knowledge-books-v2` is accepted; the command never creates or resets the database. The transaction adds history archive tables and tasks while preserving all original snapshot bytes. By default every business snapshot is retained. The latest 20 per document stay in SQL and older points are archived individually. If an administrator enables sampling, only snapshots created during that activation qualify. Each complete group of ten eligible older snapshots retains the newest point and irreversibly loses nine. Disabling protects all uncommitted groups, including after reactivation. See [history storage and rollback](storage.md#history-storage-and-offline-upgrade).

The command first records `doca-2026-10-09-history-storage-v1`; current startup then applies the approved structural alignment to `doca-2026-10-12-book-payload-storage-v1`. The direct history rollback command accepts only the history-storage generation or its interrupted rollback marker, so it cannot undo a database already aligned by the current host. See [history maintenance limits](storage.md#history-storage-and-offline-upgrade) and [book-storage recovery](knowledge-book-storage-verification.md) before any rollback. Preserve later writes and retained file bytes; sampled-away history requires the pre-upgrade backup. Never point an old image directly at a newer database.

```sh
docker compose pull
docker compose up -d
```

`docker compose up -d` pulls the image specified by `compose.yaml`. Add `--build` only when you want an image built from this checkout.

Check the container:

```sh
docker compose ps
curl -fsS -H 'Host: docs.example.com' http://127.0.0.1:39120/health
```

Replace `docs.example.com` with the host in your configured origin, including its port if nonstandard. The built-in container probe already supplies this Host; wait for `docker compose ps` to show `healthy`. A bare loopback curl is rejected with 421.

A healthy process returns `status: "ok"` and the actual image version in `version`.

Document rendering also needs its deployment checks: this checkout adds LibreOffice and sandboxed Chromium, while optional SAM requires a separate trusted Linux runtime. See [Docker document renderers](docker-rendering.md) for component availability, the included Chromium seccomp policy and the explicit SAM mount. A healthy server alone does not verify those tools.

SQLite, uploaded files, and the AI database are stored in the `doca_data` volume. The database must be empty on first start. A non-empty database must use a supported compatibility generation; reviewed additive changes are reconciled automatically, while destructive or semantic differences are reported for review. Do not delete a database that already contains users.

## Optional Meilisearch service

Doca can start and search by keyword using its database alone. For passage retrieval, install [Meilisearch](https://github.com/meilisearch/meilisearch/releases) separately on a private network reachable from the Doca server or container. Doca checks for version 1.10 or later and tests features at runtime. Local tests used 1.59.0.

1. In **Service credentials**, add the exact HTTP(S) origin to `search.allowedOrigins` and save the service key in `search.apiKey`. Omit paths, credentials, queries and fragments from the URL.
2. In **Search**, set `endpoint` to that origin and choose a dedicated `indexName` before enabling search. Allow index management, swaps and task reads. Doca creates and deletes a temporary index to test `userProvided`, `distinct`, `hybrid` and `/similar`.
3. Check capabilities and indexing progress. For semantic search, check the active embedding model and wait for vectors to sync. Check the [search API](api.md) for which queries and passages leave the server before enabling reranking, retrieval or summaries.

## Doca AI Hub

Use matching server and Web builds that include Doca AI Hub. Back up the database, files, configuration, original `DOCA_CREDENTIAL_MASTER_KEY` and search indexes together before upgrading. Meilisearch, Infinity and model gateways remain independent services and are never bundled into the Doca container.

Doca AI Hub uses a Connection → Models model. A connection has an immutable canonical origin, base path and protocol. One connection may contain several models. The six capability slots are main chat, search summary, image recognition, image generation, embedding and reranking. Image generation retains separate generate, reference and edit overrides. Key rotation is connection-level CAS. The replacement key is probed before the atomic update and does not rebuild embedding indexes.

`DOCA_AI_HUB_ALLOWED_ORIGINS` is optional. When it is unset, an administrator may add public HTTPS endpoints, loopback addresses (`127.0.0.1`, `::1`, or `localhost` resolving only to loopback) and RFC1918 LAN endpoints for Ollama, Infinity or a private gateway. When it is set, the endpoint origin must match the configured canonical allowlist. Both modes resolve every DNS A/AAAA answer and pin the checked address for the request. The Hub always rejects cloud metadata and link-local addresses, IPv4-mapped IPv6 bypasses, credentials, query strings, fragments, path traversal, redirects and private management paths.

```dotenv
# Optional enterprise restriction
DOCA_AI_HUB_ALLOWED_ORIGINS=https://models.example.org
DOCA_AI_HUB_GATEWAY_BASES=https://models.example.org/edge/v1
```

A gateway may use a standard `/v1` or `/api/v1` base path, or an explicitly approved reverse-proxy prefix. Enter the base path separately in the Hub. For native Linux, add these variables to `/etc/doca/doca.env`. For Compose, pass them explicitly in a small override and validate with `docker compose config --quiet`; model keys stay in the Hub and never in example files.

1. Open **Admin → AI → Doca AI Hub**. Add a direct provider or standard gateway, detect the protocol, discover model IDs, add models in batches if needed and test each capability before assigning it. Review the destination, data sent and possible charges before confirming an assignment.
2. **Breaking change.** Securely back up your API keys before upgrading. Existing AI Hub assignments remain active. If you used the former AI settings, recreate the connections, test each model, bind the slots and select the web services in AI Hub. Doca no longer imports or uses the old settings. Until an embedding model is bound, search uses keywords. The upgrade preserves conversations, skills, usage, credits, audit records and vector indexes.
3. Changing an embedding fingerprint requires explicit approval for a staged rebuild. If the status is **Switch unconfirmed** (`ambiguous`), retain both indexes, use keyword search and recover the original Meilisearch task history. Do not repeat a swap manually. Confirm **Delete previous index** only after the new semantic results and backups are verified. See [recovery details](ai-runtime-contract.md#embedding-replacement-and-recovery).

## Server release checks

Automatic update checks are on by default. A new deployment can send its first request at startup. Doca uses these requests to check for a newer stable version. The official plugin store uses them to count online deployments and distinct deployments reporting each day.

### Turn off automatic update checks

1. Sign in as a system administrator and open **Admin → Site and services → Site profile**.
2. In **Software version**, turn off **Check for updates automatically**. **Version checks are off** confirms the setting was saved.

Doca immediately stops scheduling new checks. A check already underway may still reach the store. The site database saves the setting for all replicas using it, including after a restart.

### Data sent

The Doca server sends `POST https://store.smartdoca.cc/api/v1/doca/releases/check`. Replicas sharing a database make at most one attempt in total every 60 minutes, including failed attempts.

The JSON request body contains only the three fields below. The store can also see the connection's source IP address.

| Field             | Value sent                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------- |
| `protocolVersion` | The integer `1`, identifying the check protocol version.                                                       |
| `currentVersion`  | The running Doca server version, such as `0.3.4`.                                                              |
| `deploymentId`    | A random UUID v4 saved in the site database. Replicas sharing that database reuse the same ID across restarts. |

The store deduplicates reports by deployment ID. A deployment drops out of the online count three hours after its last successful report. [Release check protocol](doca-release-check-protocol.md)

When a newer release is available, read its release notes and back up the deployment. Update the `image` of the `doca` service in your existing Compose file to the exact tag shown. Keep the original project name, volumes and credentials. Run the command below from the original deployment directory.

```sh
docker compose pull doca && docker compose up -d --no-deps doca
```

## Reverse proxy

Terminate TLS in Caddy or Nginx on the same host and forward to `127.0.0.1:39120`.

```caddyfile
docs.example.com {
	reverse_proxy 127.0.0.1:39120
}
```

Caddy proxies WebSocket upgrades by default. An Nginx server needs `Upgrade` and `Connection` headers on `/api/v1/ws`.

`DOCA_TRUST_PROXY` is empty by default: no forwarded headers are trusted, including connections from loopback. To preserve client IPs for audit and limits, configure only the proxy IP/CIDR that the application actually sees. A Docker bridge can make a host proxy appear as the bridge gateway rather than `127.0.0.1`; inspect the deployment network before choosing this value. Without it, proxied users may share the proxy IP quota.

If a load balancer on another machine connects to this host, publish the container port on the private interface instead of only loopback, and set `DOCA_TRUST_PROXY` to that load balancer's IP range. Do not trust the public internet.

For a trusted internal HTTP site, set `DOCA_ORIGIN=http://doca.internal` and serve that address through an HTTP reverse proxy. You can also publish the container port on a chosen private interface and include that port in the origin. The supplied Compose mapping binds only to loopback. No development-mode override is needed; keep production mode. HTTP support does not alter Host or Origin validation.

## Create the administrator

There is no default account or password. After the container is healthy, run this in the directory that contains `compose.yaml`:

```sh
bash scripts/bootstrap-admin.sh
```

The script prompts for the login and the password. The password must be at least 12 characters. It is passed only to that one container command. The database stores a hash. If an administrator already exists, the command stops and does not change the current password.

## Change a password

A signed-in user opens `#/account` and chooses **Change password**. The new password must be at least 12 characters. After it is saved, every session for that account is signed out.

When the administrator cannot sign in, reset the existing account from the deployment directory:

```sh
bash scripts/reset-admin-password.sh
```

This does not create an account and it is not available over HTTP. If the database file is locked, run `docker compose stop`, reset the password, then `docker compose up -d`. Do not write the login or password into `.env`.

## Directory response compression

Doca negotiates gzip for successful directory JSON responses of at least 1 KiB on the paged tree and path endpoints and the whole-tree resource query with `tree=true` and `libraryId`. Verify it with `Accept-Encoding: gzip` and the response's `Content-Encoding`. The response varies by `Accept-Encoding` and keeps `Cache-Control: no-store`. Reverse proxies can forward the negotiated response and its cache headers. See the [library directory contract](large-list-audit.md#知识库目录接口).

## Static assets

The HTML page and the API stay on `DOCA_ORIGIN`. `DOCA_ASSET_BASE` changes only `/assets/...` URLs inside that HTML.

The server negotiates Brotli (`br`), gzip, or original bytes using `Accept-Encoding` and sends `Vary: Accept-Encoding`. URLs and built files stay unchanged, including existing build directories. HTML asset URLs are rewritten before compression. The server uses a bounded 32 MiB per-process cache of encoded public static resources; it does not add compressed copies to the image or compress private API/file responses through this route. Proxies/CDNs must preserve encoding negotiation and `Vary`, or handle compression themselves. This affects browser transfers; Docker uses its own image-layer compression and cache.

The built `/cad/` worker files and WASM use the same encoding negotiation and retain `no-cache` because their names are not hashed. Paths outside the declared CAD assets remain unavailable.

Leave it unset to serve JavaScript, CSS, and the other built files from the container at `/assets`. When you set it, use an HTTP(S) prefix with no userinfo, query, hash, or trailing slash:

```text
DOCA_ASSET_BASE=https://cdn.example.com/doca/0.1.11
```

A page that referenced `/assets/index-abc.js` then loads:

```text
https://cdn.example.com/doca/0.1.11/assets/index-abc.js
```

Publish the whole `apps/web/dist/assets` directory at that prefix and keep the `assets` path segment. The file names include a content hash and must match the HTML inside the same image. API requests remain on `DOCA_ORIGIN`.

An official tag such as `v1.2.3` builds the web app and attaches `doca-web-assets-v1.2.3.tar.gz` to the GitHub Release. Extract it, keep the `assets` directory, and put that directory on a CDN that sends cross-origin headers for ES modules. Do not use a `github.com/.../releases/download` URL as `DOCA_ASSET_BASE`. A push to `main`, or a prerelease tag such as `v1.2.3-rc.1`, does not create that Release.

The container keeps its own `/assets` files. Fonts and images referenced from stylesheets with a root path still load from Doca.

`index.html` is sent with `Cache-Control: no-cache`, so a new visit after a release fetches the new page. Hashed files under `/assets/` are sent with `Cache-Control: public, max-age=31536000, immutable`. Their names change when the content changes, so a year-long cache does not keep an old script after the new HTML is loaded. A CDN in front of `DOCA_ASSET_BASE` needs the same long cache on those hashed files.

### Configure static-CDN response headers

`DOCA_ASSET_BASE` changes URLs; it does not configure the CDN. Set uploaded S3 build objects to `Cache-Control: public, max-age=31536000, immutable` and preserve Content-Type (`text/javascript` for JS, `text/css` for CSS). To cover existing objects without changing metadata, attach a CloudFront **Response headers policy** only to the static `*/assets/*` behavior: add that Cache-Control under **Custom headers** with **Override**. Cross-origin ES modules also require `Access-Control-Allow-Origin: https://doca.example.com`; these public build files can use `*` without credentials. Do not attach this policy to HTML, APIs or private files.

Set the static hashed-file **Cache policy** separately: Minimum TTL 0, Default/Maximum TTL 31536000 seconds. A response headers policy changes browser headers, not edge TTL; see [AWS response headers policies](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/modifying-response-headers.html). Publish new filenames and retain older releases for later chunk loads in already-open pages.

A static Nginx CDN can serve a release directory as follows, with standard `mime.types` loaded by the server:

```nginx
location /doca/0.2.12/assets/ {
    alias /srv/doca/0.2.12/assets/;
    add_header Cache-Control "public, max-age=31536000, immutable";
    add_header Access-Control-Allow-Origin "https://doca.example.com";
}
```

When proxying Doca `/assets/`, hide the existing origin header with `proxy_hide_header Cache-Control;` before adding its replacement. The example omits `always` so missing files do not receive a year-long 404 cache. Check the final CDN response:

```sh
curl -I https://cdn.example.com/doca/0.2.12/assets/<actual-hashed-JS-filename>.js
```

Verify Cache-Control, Content-Type and CORS. HTML stays on Doca with revalidation. For document images and protected files, use [storage: browser image caching and the file CDN](storage.md#browser-image-caching-and-the-file-cdn).

## Knowledge-book payload conversion

0.1.25 aligns the supported old generation through ordinary schema comparison, retaining all business data without automatic book cleanup or runtime body adapters. Existing target-generation objects remain unchanged. The existing [optional lossless procedure](knowledge-book-storage-verification.md) must run before first startup if old SQL outcomes must remain usable. Interrupted conversions still require their original manifest. Preserve all data and later writes when restoring backups; update every host and web build together.
