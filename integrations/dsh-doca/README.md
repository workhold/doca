# @smartdoca/dsh-doca

English · [简体中文](./README.zh-CN.md)

The official Doca plugin for DeepSeek Harness (DSH). Inside a DSH conversation the model can read, search and edit Doca documents and exchange files with a Doca site, and you can open the Doca site itself without leaving DSH.

**Status**: stable release `0.1.0`, with the same code as the last development build `0.1.0-dev.66`. It is published on npm as `@smartdoca/dsh-doca`, and the same tarball is attached to each GitHub release; see [Installing](#installing). This directory is a package of the repository's root workspace: `pnpm check` at the repository root runs the plugin's typecheck, tests and build, and CI runs them for pull requests that change it. The change specifications are `specs/020-dsh-doca-sidebar` through `specs/024-dsh-doca-identities`.

## What it does

- **MCP bridge.** Registers the connected site's MCP server in DSH, so the model reaches Doca through its meta-tools (`doca_tools`, `doca_describe_tools`, `doca_call`, `doca_skills`, `doca_load_skill`, `doca_context_close`) and a bundled skill.
- **Confirmation before structural changes.** Operations that create, move or delete go through a DSH confirmation card; content edits too only when the profile's confirmation mode is `write`; read-only calls do not. With the mode `none` these pass without a card, but a request for access to a document, an HTTP request made through Doca and an operation the plugin does not know are confirmed in every mode.
- **File transfer.** `doca_put_files` uploads files from the session workspace to Doca. Paths must be workspace-relative: absolute, home-prefixed and parent-escaping paths are rejected before anything is read. `doca_get_file` saves a Doca text file into the session workspace and never replaces an existing file. Both are confirmed like other writes and appear in the session activity. A file over 20 MiB is refused in either direction. Without a `path`, `doca_get_file` saves under the configured download directory, `doca-downloads` in the session workspace by default.
- **Reading pane.** A document the model opens can be read in a native Doca tab (rich text and Markdown; the structure of spreadsheets, slides and canvases), with a link to the full document on the site.
- **The Doca site in DSH.** The site opens in a narrow layout made for the DSH surfaces, signed in with the same account as the plugin.
- **Identities.** Save several Doca sites with their username and password, and switch between them.

## Installing

The plugin is on npm as [`@smartdoca/dsh-doca`](https://www.npmjs.com/package/@smartdoca/dsh-doca). The current stable version is `0.1.0`; the same tarball (`smartdoca-dsh-doca-<version>.tgz`) is attached to its [GitHub release](https://github.com/workhold/doca/releases/tag/dsh-doca-v0.1.0).

- **Requirements.** DeepSeek Harness `0.2.2-rc.2` or later and below `0.3.0`, the `engines.dsh` range; the embedded site needs Harness Desktop. A Doca account with **Enable personal MCP** switched on in the site's personal settings: the plugin creates its own personal MCP service when it connects, and Doca refuses its calls while that switch is off. The narrow layout needs a site running Doca 0.3.2 or later, and copy and cut in a spreadsheet inside DSH need 0.3.6 or later.
- **Install.** In DeepSeek Harness open **Plugins → Add plugin**, enter the package name `@smartdoca/dsh-doca` and confirm. The tarball address of a GitHub release (it ends in `.tgz`) is accepted there too.
- **Connect a site.** Open any of the Doca entries and enter the site's address, your username and your password; see [Connecting a site](#connecting-a-site).
- **Upgrade.** Add the newer version the same way, by package name. When DSH reports the plugin as already installed, remove it and add it again: removing the plugin leaves its configuration and the credential store untouched, so saved sites stay (measured on DSH `0.2.3-alpha.3`).

## Entry points

Three Doca entries share one logic and differ only in where the site appears:

- **Left sidebar, Doca** opens the site in the main column.
- **Doca next to the conversation title** switches the site between the main column and the right sidebar. With neither open it opens the right sidebar, unless this button or the main column's 在右侧打开 (Open in the sidebar) last put the site there — then it opens the main column. The main column is remembered whichever entry showed it; closing the sidebar tab does not change which. A tab opened from the Start pane is not remembered: with it showing and the main column closed, the first click only brings that tab to the front and the second opens the main column.
- **Start pane, Doca documents** opens the site in the right sidebar, in a tab titled Doca. The tab header offers the session activity, a reload of the embedded page, the identity surface, and a return to the main column.

Moving the site to the sidebar keeps the page that was open, and so does bringing it back to the main column, whether with 在中间打开 (Open in the main view) in the sidebar tab's header or with Doca next to the conversation title. Both site views have a **Reload the page** button in their header that reloads the embedded page where it stands, to pick up a Doca site that was updated on the server while the view stayed open. A link inside the site that opens a new window stays in the embedded site when it is one of the site's own pages (a document, the ticket list). Anything else opens outside it: an attachment of the site or another site opens in a dock Browser tab, which shares the website session. From the main-column view the conversation comes back first to make room for that tab — except for a link to another site, which goes to the system browser instead, so that the site view stays open.

## Connecting a site

The identity surface lists the saved sites, one row each: the username over the site address, and under them a password pill, an MCP key pill and the row's actions. The MCP key pill is shown only when the card is wide enough: in the main column, and in a right sidebar that is wide enough for it. A narrow right sidebar shows the password pill alone. Click a pill to reveal its value, click again to copy the full value to the clipboard, click once more to hide it. The MCP key is shown by its last eight characters only.

- **First use** opens the connection form over an empty list. Enter the service address, the username and the password; the address is empty by default, and everything but a loopback address must use HTTPS.
- **＋** adds a site through the same form. With a site connected, the form opens with its address and the login saved for it filled in; change the address and the filled-in username and password are cleared with it. A new site is verified before it becomes the current connection; the previous connection is not touched while verification runs.
- **选择** (Select) on a row switches to that site. The current row is marked 当前 (Current).
- **✕** on a row deletes the saved site and its stored credentials. It asks for a second click, and cannot be undone. The current row has no ✕: switch to another site first, or add one with **＋** if it is the only saved site.
- **连接** (Connect) on the current row signs in to that site again and enters it on its document list. It is offered when a password is stored for the site and its session is gone: after you signed out, and after the site refused the stored login — then Connect tries that password once more.
- **Why the site is not signed in** is written under the rows: the site refused the stored login (connect again to update the password), or no password is stored for it. The second case is what you see when the plugin was connected by hand in DSH Settings, with an address and a token reference but no saved site. There the connection form opens over the empty list with the address filled in, and that explanation gives way to it: sign in there to save the site. Data written by earlier development builds of the plugin is not converted.
- **When the site cannot be connected at all** — it cannot be reached, Doca did not allow MCP access, or the saved token is no longer in the credential store — the surface names the reason instead of the list's Connect, and 重新连接 (Connect again) opens the connection form with the address filled in.

Each connection creates a personal MCP service on the Doca site, named `DeepSeek Harness`. A site you delete here keeps its MCP service; revoke it on the site's MCP settings page if you no longer want it.

## Where credentials live

- **MCP tokens and website passwords** are stored in the Harness credential store (`.credentials.yaml` in the DSH home), as local plaintext, each under a reference name. The list of saved sites is stored there too. Anyone with access to that file can read them. The store belongs to the DSH home, not to a profile: every profile under that home shares the saved sites, the passwords and the MCP tokens. Only the current connection is per profile.
- **The plugin configuration** (one row per profile) holds the current site address and the MCP token's reference name, and no credentials; its other fields are plugin settings such as the confirmation mode.
- **The website session** lives in the browser storage partition that the embedded site shares with the dock's Browser tab. The partition is kept in memory: after an app restart the plugin signs the site in again with the stored password. Until the site is signed in, a cover hides the page, however long the site takes to load: the site's own login page is never what you see. (When the site has loaded but its API does not answer, the cover lifts after a few seconds onto the site's own offline page.)
- **A logout you perform inside the site** is respected for the rest of the run. The identity surface takes over at once, and the site is signed in again only when you connect, switch, or restart the app.
- **Credentials stay with their site.** The plugin sends a stored password only to the site it was saved for, including while a switch is still in progress. A password the site refuses is not sent again until you connect, select an identity, sign in or restart the app: Doca limits login attempts per IP address, and signing in by hand shares that limit.

## Known limitations

- **Password sign-in only.** A site that signs users in through an external provider cannot be connected, and the site's own login page is never shown inside the plugin.
- **Company-service profiles** (a configured user ID) keep their fixed connection. They cannot switch identities, and the hosted website is not signed in from the plugin: the surface says so instead, and the connection form does not open by itself there.
- **The narrow layout ships with a Doca release** (0.3.2 was the first). A site that runs an older Doca shows its ordinary layout on the same address.
- **Harness Desktop only** for the embedded site. Without the desktop browser bridge the Doca entries offer the connection and identity surfaces but no site view.
- **Attachments that download rather than display** (a PDF, an archive) cannot be saved from inside DSH: its embedded browser cancels downloads.
- **Copying inside the site is limited.** DSH denies its embedded pages the Clipboard API. On a site that runs Doca 0.3.6 or later, copy and cut in a spreadsheet (and the share dialog's copy-link button while a sheet is open) reach the clipboard through the browser's older copy path; on an older Doca they fail with the sheet's 无法访问剪贴板 (“Permission Denied”) warning and copy nothing. Copying an image, and the copy buttons of other pages (the MCP token on the site's settings page, share links outside a sheet), fail on every version.
- **An identity is saved by signing in to its site.** Changing its username or password means connecting again.

## Development

The plugin is a package of the repository's root workspace: `integrations/*` is listed in the root `pnpm-workspace.yaml`, and its dependencies resolve from the root `pnpm-lock.yaml`. Run its checks from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm typecheck:dsh-doca      # tsc over the host half, the client half and the tests
pnpm test:dsh-doca           # vitest unit tests: in-memory adapters and a loopback HTTP server only;
                             # and a jsdom harness that mounts the real sidebar site view with a fake webview.
                             # The live contract tests run only when DOCA_CONTRACT_URL and DOCA_CONTRACT_TOKEN are set
pnpm build:dsh-doca          # tsc for the host half, esbuild for the client half
pnpm check:dsh-doca          # typecheck, tests and build; the repository's `pnpm check` runs this too
```

The tests are type-checked as well: `tsconfig.test.json` compiles `test/` and `vitest.config.ts` with the client settings, next to the host and client programs, so a test whose types no longer match the code it exercises fails `check` before vitest runs.

The tests keep this directory's own `vitest.config.ts` and vitest version. The root vitest configuration, with its setup file and aliases for the application, does not apply to them. `react`, `react-dom` and `jsdom` are development dependencies of the plugin for the component harness, which therefore runs on React 19 while DSH provides React 18 at run time (the client uses only hooks both share). CI runs the three checks for pull requests that change this directory, the root manifests or the lockfile, on Node 24, which DSH requires ([`integrations.yml`](../../.github/workflows/integrations.yml)). [SMOKE.md](./SMOKE.md) lists what to walk through on a real DSH desktop after installing the package.

### Releasing

Push a tag `dsh-doca-v<version>` that matches the version in `package.json`. [The release workflow](../../.github/workflows/dsh-doca-release.yml) runs the checks, packs the plugin and attaches the tarball with its SHA-256 to a GitHub release: a pre-release version such as `0.1.0-dev.67` becomes a prerelease, any other version a regular release. A regular release does not become the repository's latest release.

A stable version is then published to npm by hand, with the attached tarball, so npm and GitHub carry the same file:

```bash
curl -fL https://github.com/workhold/doca/releases/download/dsh-doca-v<version>/smartdoca-dsh-doca-<version>.tgz -o smartdoca-dsh-doca-<version>.tgz
npm publish ./smartdoca-dsh-doca-<version>.tgz --access public --registry=https://registry.npmjs.org/
```

The account needs publish rights on `@smartdoca` and two-factor authentication; with a security key, npm opens a browser page to confirm the publish. `npm view @smartdoca/dsh-doca version` shows what is on npm. Until a version is published this way, the package name installs the previous one; the tarball address of the GitHub release installs the new one.

## Layout

- `src/` — the host half, running in the DSH service process: `wire/` the Doca MCP transport seam, `traits/` the tool classification, `gate/` the confirmation gate, `ledger/` the per-session activity, `contexts/` MCP execution contexts, `reading/` reading and search, `transfer/` file transfer, `queries/` the Typert query face, `identities/` saved sites, `account/` the sign-in flow, `skill/` the bundled skill, `config.ts`, and `index.ts` as the entry.
- `client/` — the client half, running in the DSH renderer: `index.ts` registers the entries, surfaces and styles, `tabs.tsx` holds the components, `site-address.ts` holds the pure site-address helpers, `remote-info.ts` mirrors the query manifest.
- `locale/` — English and Chinese interface text, and the plugin title the Plugin Manager shows. DSH reads these files, and `package.json`, through the package's `exports` (`test/package-meta.test.ts` guards them), so they stay exported and in `files`.
- `test/` — unit tests, and `site-guest.test.ts`, a component harness: the real sidebar site view mounted in jsdom with a fake `<webview>`, under fake timers, checking when the loading cover lifts and to which page credentials are read or posted. `build.mjs` builds the client bundle; its list of host-provided modules comes from DSH's `platform.ts` and must be checked when DSH is upgraded.

## Version constraints

- `engines.dsh` is pinned to `>=0.2.2-rc.2 <0.3.0`. The pre-release tag has to be part of the range, otherwise `0.2.2-rc.x` does not match `>=0.2.2`. Verify before widening it after a DSH upgrade.
- Runtime dependencies are pinned exactly. `@deepseek-ai/cordis` is a development dependency only: at run time DSH provides Cordis, so the plugin's DSH types are written by hand and checked against the DSH source on every upgrade: `src/dsh-types.ts` for the host half, and `client/index.ts`, `client/tabs.tsx` and `dsh-primitives.d.ts` for the client half. The Typert protocol's own types are not re-declared; they come from the pinned `@deepseek-ai/dsh-typert-protocol`.
- `engines.node` is `>=24.9` because DSH requires it. On an older Node, pnpm reports an unsupported engine for this package during `pnpm install` and whenever one of its scripts runs. That is a warning: neither the install nor the checks are stopped by it.
