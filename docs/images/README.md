# Documentation screenshots

The READMEs use Doca 0.3.0 editor and desktop screenshots in eight language directories (`en`, `zh-cn`, `zh-hant`, `ja`, `fr`, `ko`, `es`, and `ru`). The mobile previews come from Doca 0.3.8 in an iPhone simulator with a Simplified Chinese interface and isolated sample data. All eight READMEs share the two mobile screenshots in `zh-cn`.

| Image | Subject |
| --- | --- |
| `connected-clients.webp` | Web, desktop, mobile and DeepSeek Harness connected to one self-hosted Doca server |
| `workspace.jpg` | Workspace with recent documents and the AI entry |
| `rich-text.jpg` | Team collaboration guide and document outline |
| `markdown.jpg` | Development notes in source and preview |
| `spreadsheet.jpg` | Project budget with formatting, totals, and formulas |
| `slides.jpg` | Product overview with four slides |
| `canvas.jpg` | Flowchart, mind map, and action table |
| `desktop-manager-add.jpg` | Connection manager with the add form |
| `desktop-manager.jpg` | Connection manager with an active backend |
| `desktop-workspace.jpg` | Desktop workspace with tabs and the backend control |
| `mobile-workspace.jpg` | Mobile recent documents with their knowledge libraries and access labels |
| `mobile-assistant.jpg` | Mobile AI assistant with new conversation, history, and composer controls |

Each language edition has its own connected-clients overview. It combines the localized Web editor and desktop workspace, the shared Simplified Chinese mobile preview, and the DSH plugin’s reading pane. The reading pane was rendered in a browser harness with sample documents and the plugin’s Chinese or English interface.

The editor and desktop capture script uses the actual Web build, an isolated SQLite database, and localized synthetic content. The desktop images use the built connection manager and shipped tab-shell HTML in Chromium with test responses from the native bridge. The workspace inside the tab shell runs against the isolated Doca server. The mobile previews use the [0.3.8 mobile acceptance captures](../../specs/040-mobile-canvas-access-assistant/spec.md).

To refresh one language, build the Web and desktop assets, then run the capture script from the repository root. Set `DOCA_SCREENSHOT_LOCALE` to the canonical interface locale from the [i18n contract](../i18n.md).

```sh
pnpm build
pnpm --dir apps/desktop build
DOCA_SCREENSHOT_BUILT=1 DOCA_SCREENSHOT_DESKTOP=1 DOCA_SCREENSHOT_LOCALE=fr \
  pnpm exec tsx scripts/capture-readme-screenshots.mts
```

Review the PNGs and the versioned `report.json` under `artifacts/readme-screenshots/`, then copy the selected JPEGs to the matching language directory. `DOCA_SCREENSHOT_OUTPUT` changes the capture directory. `DOCA_SCREENSHOT_PORT` changes the loopback port from 39481.

The screenshots at the root of this directory are retained as published documentation assets from the 0.2 series.
