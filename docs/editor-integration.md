# Editor integration and file exchange

**English** · [简体中文](editor-integration.zh-CN.md) · [繁體中文](editor-integration.zh-Hant.md) · [日本語](editor-integration.ja.md) · [Français](editor-integration.fr.md) · [한국어](editor-integration.ko.md) · [Español](editor-integration.es.md) · [Русский](editor-integration.ru.md)

This is the integration source document for all five editors; subpackages consume its portable [skill reference](../skills/doca-editor-integration/references/integration.md). Use actual installed exports; target interfaces and gaps are not existing APIs. Realtime requirements follow the [collaboration contract](collaboration-sdk-contract.md).

## Installed packages and host adapters

The [099 integration](../specs/099-editor-boundaries/spec.md) ships in Doca 0.3.38 with exact npm versions. See the [release checks](../specs/102-official-templates-release/validation.md).

| Format | Installed package | Host entry |
| --- | --- | --- |
| Rich text | @smartdoca/slate 0.4.44 | document-editor.tsx |
| Markdown | @smartdoca/markdown 0.4.10 | markdown-editor.tsx |
| Spreadsheet | @smartdoca/sheet 0.2.25 | spreadsheet-editor.tsx |
| Canvas | @smartdoca/canvas 0.5.26 | canvas-editor.tsx |
| Slides | @smartdoca/slides 0.3.0-alpha.9 | presentation-editor.tsx |

Entries are in the [document feature](../apps/web/src/features/documents). Packages own models, editing commands, undo, rendering, selections, and conversion. The host owns identity, ACLs, uploads/downloads, references, user cards, navigation, comments, and collaboration transport. Locale updates chrome without translating content or rebuilding the editor.

The host and all five editors support the same eight [interface languages](i18n.md). Sheet also applies the matching Univer locale to its native dialogs and menus.

Doca enables Slate's `headingFolding` in the live rich-text view. The chevron appears in the gutter on hover or keyboard focus and stays visible on touch screens. An editor's toggle saves and shares the heading's fold state. Reader toggles and navigation reveals apply to the current view. Presentation and export include the complete document.

New rich-text tables added from the toolbar, slash menu, or block menu start with empty cells and no preset fill. The cell background palette shows ten presets, a clear option, and a custom color control in three rows. [Table behavior and verification](../specs/079-rich-text-table-defaults/spec.md)

Slate 0.4.42 previews table resizing locally and commits once on release. Select All within a cell targets its contents. A selected image, attachment, flowchart or mind map can be copied on its own or moved by mouse between cells and body blocks. Rectangular selections suppress native text highlighting. The cell toolbar and the Web comment action for code and Mermaid source appear after the selection gesture ends.

## Mermaid charts and import

Slate exposes the native `mermaid` block, `commands.insertMermaid()`, and generated Mermaid gallery items. Doca adds its toolbar entry to the package's left add and slash menus. Each menu inserts a chart with empty source. Each document opens in chart view. Code, split and chart switching belongs to the current browser page. The source input shares the existing code-pane selection display and the generated chart opens in the shared image viewer.

The rich-text flowchart editor has a labeled Mermaid button near the start of its toolbar. Canvas places the same action next to the upper-left menu and inside that menu. Both editors accept pasted `flowchart LR` or `graph LR` syntax and append editable native nodes and links on confirmation. The Canvas import uses the existing scene model and collaboration transaction.

Native charts follow the editor's light or dark appearance and carry their background into image exports. The PDF projection fits wide charts to the page. The installed Markdown renderer keeps its own settings.

Mermaid source uses a plain, line-numbered editor with a copy action. In Doca, the content starts beside the block handle in all three modes and follows the normal spacing between document blocks. The view controls float above its right edge while the pointer is over the content or controls, or when a control has visible keyboard focus. They stay visible on touch screens. Split mode places the source and preview in one frame with a divider. Code-only mode identifies the block with a Mermaid label. The area around a rendered diagram in diagram-only mode uses the page background.

The diagram aspect ratio and block width determine a shared height for all three modes. In [Slate 0.4.39](../specs/073-mermaid-comments-and-layout/spec.md), diagram-only mode fits the complete image to the frame’s available width or height at its original proportions. Oversize charts in split mode and long source scroll within their own panes. Ordered list numbers on body headings use the heading’s font size and baseline.

In edit mode, click a Mermaid diagram once to select and outline it, then click it again to open the shared image viewer. Click elsewhere in the document to clear the selection. Use Delete or the block menu's delete action to remove the selected block. In reading mode, click once to open the viewer. Right-click a Mermaid image to copy or download it using the native flowchart and mind-map image menu.

## Document appearance

The Slate, Markdown, Sheet, Canvas and Slides React editors accept optional `colorMode?: "light" | "dark"`. The default is light. Doca passes the signed-in appearance to editing, read-only and preview surfaces, including embedded mobile documents. The soft workspace appearance uses the light editor mode.

The packages resolve document text, fills, and grid colors during rendering. Images retain their original colors. Theme changes keep the existing editor and collaboration session. Document data and exports retain the author’s colors. Render PDF and print output with the light projection.

Dark spreadsheets use a more visible default grid and keep each workbook's grid visibility and border preferences. On the dark canvas, bright sticky notes use dark ink, and connectors have a separate outline color. The slideshow uses the slide's authored colors inside the dark player.

## Embedded documents on mobile

The native navigation header holds the back button. The document fills the remaining WebView. On narrow screens, a document plugin sidebar appears below the editor and scrolls independently if it exceeds 35% of the workspace height. Canvas, Sheet and Slides use the remaining height. The embedded presentation toolbar starts the installed Slides package's controlled playback mode inside the viewport. The player handles previous, next and exit. The regular Web workspace uses browser fullscreen. [Mobile document verification](../specs/038-mobile-document-experience/validation.md) · [Narrow canvas and sidebar verification](../specs/039-mobile-canvas-photo-qr/spec.md)

The embedded canvas fits the drawing after the SDK and a measured drawing area are ready. Search and comment links retain their target. Fit canvas restores the full drawing after manual navigation. The host calls Canvas `revealElements` to move the local viewport. [Mobile canvas and access verification](../specs/040-mobile-canvas-access-assistant/spec.md)

Native document lists show the server-projected `access_state`. The shield in the document header opens the current user's role and effective visibility. Shared folder entries in Files use the role and publication state supplied by the shared-folders endpoint. The folder details show the server-authorized member list for top-level shares.

For rich text, Doca uses Slate 0.4.44 selection bounds and ranges to offer a short selection menu and a scrollable comment sheet on phones. Narrow panes keep comments separate from formatting. Doca sets the compact editor attribute when the package floating bar would not fit. The top formatting toolbar remains available in ordinary edit mode. The separate format painter from the package floating bar has no public command in this package and is unavailable in compact selection mode.

Two independent device preferences start off. Phone editing opens in reading mode and places groups of existing commands above the keyboard while editing. The App supplies its own preferences to the embedded route and reserves the Android keyboard overlap. The AI option opens a document suggestion panel. A rewrite needs an explicit confirmation and a current, unambiguous Slate find match for an eligible text range. The editor handles replacement, undo and ordinary collaboration. Disabling the option leaves the existing general assistant in place.

A tab opened with `from=dsh&layout=compact` uses the compact desktop workspace. It omits Doca's document assistant actions across the five formats, even on a narrow touch display. It does not receive the phone keyboard toolbar. This changes no DSH service or access policy. [Phone document acceptance](../specs/105-phone-documents/validation.md)

## References, resources, and find

Internal references retain stable UUIDs and relative `#/r/{id}` locations. Mentions retain user UUIDs and obey current directory policy. Forward/reverse references recheck reading permission; references grant no access.

Images, attachments, and materials use host resource callbacks. Progress, cancel, errors, and late callbacks stay bound to the original target. Downloads authorize through `assets/:id/content?download=1`; physical storage locations are not durable references.

Rich text and spreadsheets pass stable `onAttachmentPreview` callbacks to the installed editors. Rich text supplies `AttachmentElement.path/name/mimeType`; spreadsheet native inline attachments supply `event.node.refId/label`. The host resolves asset UUIDs to permission-checked content endpoints and opens the shared `DocumentFilePreview`, also in readonly/history/trash views with their existing access flags. Rich text selects an attachment on the first edit-mode click and previews on the next click or its preview button; readonly previews on the first click. Spreadsheet previews clicks on the native attachment label. The existing whole-cell object renderer remains available. Preview does not change the model, collaboration session, or persisted format.

The installed rich text, Markdown, spreadsheet and slides packages expose their current image-preview callbacks. Doca combines those callbacks with Canvas resources in one authorized image gallery. The host preserves each image occurrence's stable ID, so repeated uses of one asset remain separate entries. Slides follow page/element order; spreadsheets use the public `getImageGallery()` snapshot, including native cell drafts and other sheets. Generated diagram/Mermaid SVG previews resolve lazily alongside ordinary image assets. The lightbox supports dragging, previous/next controls, arrow keys, horizontal wheel and touch gestures, and resets pan when changing images. Active, reading, history and trash surfaces keep their existing authorization flags. Opening, navigating or closing the gallery does not commit a draft or write collaborative content.

Find/replace uses editor models or native capabilities. Slate exports model search and replacement. Sheet opens its native find and replace dialog through its interactions entry. Other formats use package capabilities or native panels. Readonly, disconnected, and presentation modes offer no content replacement. There is no generic public arbitrary-editor mutation handle or promise of identical text ranges/regex across formats.

## Issue-tracker package integration — 2026-10-23

All five editors use exact official npm versions. Installed Canvas 0.5.14, Sheet 0.2.11 and Slate 0.4.25 files match their public archives; Canvas matches the previously accepted C1 bytes. Slate 0.4.25 includes the former DOCX patch, and Markdown 0.4.4 includes the former KaTeX/lazy-PDF patch. Obsolete editor patches have been removed; their source remains recoverable from Git history and retained local artifacts. The deployment and release checks reject local editor archives and active editor patches. Package audits and version-specific browser results are recorded in [the npm integration verification](verification/issue-tracker-2026-10-21/npm-direct.md). Sheet 0.2.11 adds the actual controlled view API and approved dimensions. Its 73 installed files match the official archive; final host website acceptance is recorded separately from earlier 0.2.10 receipts.

Canvas exposes controlled `viewPreferences` / `onViewPreferencesChange` and `creationPreferences` / `onCreationPreferencesChange`, plus pure validators from `@smartdoca/canvas/preferences`. The user approved independent version-1 browser records scoped by origin, account and document. Doca writes only explicit native preference changes. Missing records retain existing behavior; unknown/malformed records are preserved, not consumed or overwritten. A storage failure keeps the explicit choice in the current mounted view and reports that it cannot be saved. View choices and explicit creation defaults never rewrite existing elements, API/AI insertions, imports, collaborative data or history. Defaults affect only later interactive creation. The existing module-level session style cache is not browser storage and is not promoted into a preference record. Rollback stops consuming these records while preserving them and all subsequent content.

Canvas 0.5.14 retains the menu/projection/layout/title and native keyboard-ownership fixes and returns focus on real object-handle and explicit-tool interactions. Automatic tool completion remains separate from user-requested focus; public component/handle shapes remain unchanged. Sheet 0.2.10 retains clipboard/dropdown fixes and fixes hyperlink input focus and delayed validation work during gallery disposal. Sheet 0.2.11 changes only the approved default dimensions in its model/Yjs runtimes compared with 0.2.10; both XLSX runtimes remain byte-identical and schema 6 is unchanged. Ordinary cells, text drafts, formula bars, dialogs and readonly retain native behavior. PNG omits the SVG-only font portability notice; Doca translates the retained SVG notice. Existing approved diagram display rules, historical readers, normalization and exact schema checks stay in their established paths. No editor-format conversion, DDL, baseline, epoch or pending-update rewrite is introduced. Retain the preceding deployment, manifests, lockfile, artifacts and later document/chat/file writes for rollback.

## Spreadsheet dimensions and personal zoom — 2026-10-23

Sheet 0.2.11 exports `SpreadsheetViewPreferences`, `isSpreadsheetViewPreferences` and the optional `viewPreferences` / `onViewPreferencesChange` props; the pure validator is also available from `@smartdoca/sheet/preferences`. The host stores `{version:1,zoomRatio}` under `doca.sheet.zoom.v1:<account>:<document>` on the current origin. The default remains 100%; only explicit native zoom changes write a record. Missing records use 100%, anonymous views stay transient, and malformed/unknown/extra-field records are preserved and refused. Storage denial keeps the explicit choice in the current view with feedback. Zoom remains outside snapshots, XLSX content, collaboration, undo and history.

The user explicitly approved default row height 21.78 and column width 87.12 for new worksheets and historical appended/recovery worksheets without recorded default dimensions. Explicit baseline dimensions, manual row/column sizes and original baseline/seed/checkpoint/update bytes are preserved. Opening does not backfill fields or migrate data. Reverting the package restores the preceding missing-field display defaults; reverting the host stops using the independent zoom records and preserves them and later content edits.

## Native event ownership, comments and quick notes — 2026-10-22

A document package must reject keyboard/clipboard events owned by a host composer or external editable target before native commands run. Host React propagation guards alone cannot protect a package-level keyboard dispatcher. Canvas 0.5.12 enforces this ownership without changing public props, stored scene fields or command schemas. Doca owns comment input, loading/upload feedback, draft retention, layout and authorized marker pagination. Keeping an editor element selected while typing, deleting, pasting or undoing in a comment must leave the document checkpoint and sequence unchanged. Permanent anchor formats, presence and the document outbox are unchanged.

The user-approved extension quick note explicitly chooses an enabled authorized append-profile target, limited to existing rich text or Markdown, and appends plain text without AI. The target, text and ticket live only in the current extension view. The host uses existing native content commands, receipts and collaboration delivery; it does not grant arbitrary document access or add an editor autosave channel. Rich text appends literal paragraph leaves; Markdown appends the supplied ordinary source through its current renderer. An uncertain response retries the same ticket/request ID, never a newly prepared target. Tickets are process-local for five minutes; restart/expiry/revocation can stop an attempt while retaining its input. See the [quick-note contract](browser-quick-note.md).

Official artifacts and case-specific receipts are recorded in [the issue tracker](verification/issue-tracker-2026-10-21/README.md). Earlier Canvas 0.5.12/0.5.13 failures retain their original scope. Official 0.5.14 matches the C1 archive that passed all 17 native stages and seven preference groups. Sheet 0.2.10 passed two independent native rounds and four serial gallery rounds on built Doca. Later package or host changes still require their own final compiled-Web verification. No production deployment is claimed.

## File import/export

| Format | Import | Export and limits |
| --- | --- | --- |
| Rich text | DOCX, Markdown, PDF | DOCX, Markdown, PDF; complex layout may simplify, no old DOC |
| Markdown | Markdown, converted PDF | Markdown, PDF; no complete offline asset bundle |
| Spreadsheet | XLSX | XLSX; unsupported objects may degrade with warnings, no full Office fidelity |
| Canvas | PNG/JPEG/WebP/SVG image assets | PNG/SVG; import does not restore native layers |
| Slides | PPTX, up to 30 MB | PPTX; basic text, shapes, tables, images; complex masters/animation may simplify, no old PPT |

Import creates a new document and lineage and rebinds authorized assets; it never replaces an active document. Conversion warnings are shown. PDF export uses browser/component generation and does not guarantee exact Office layout. See [file-transfer.tsx](../apps/web/src/features/documents/file-transfer.tsx) and the [file exchange contract](editor-file-exchange-contract.md).

## Comments and business extensions

Permanent anchors differ from live cursors. All five formats provide content comments. Spreadsheet uses stable row/column IDs and native capture/resolve/reveal methods; structural changes and deleted targets are validated. Unknown plugin elements retain opaque data with an unsupported placeholder, never automatic conversion or deletion.

Rich-text code comments use the existing host composer. Doca captures the native code selection and measures it through Slate's handle. Slate's Yjs entry point validates relative positions against the existing collaborative source text.

Slate 0.4.39 extends the same code selection methods to native Mermaid source. Activating a source comment can open the source pane in the current view. Doca also uses the existing media comment action and whole-block anchor for the full chart.

Web includes private and published templates. Materials and custom elements still require providers. Rich atomic inline and spreadsheet whole-cell elements are implemented; general blocks and floating spreadsheet objects are unavailable. See [element contract](plugin-editor-elements.md) and [creation resources](creation-resources.md).

## Verification scope

Check installed README, exports, and schema before upgrades. Use isolated documents for real file roundtrips, readonly guards, authorized assets, two-page sync, receipts, and reload. A cell-edit test does not establish convergence for every spreadsheet operation; a successful build does not establish device acceptance. Early integration/acceptance records remain in [research](research.md).

## Rich-text diagram and upload integration — 2026-10-10

The host toolbar inserts flowcharts and mind maps through the installed 0.4.13 `commands.insertBlock` API with complete native elements. It does not use `toggleBlock` to convert a paragraph into an incomplete diagram. Whole-block comments and AI references share the current block-anchor contract; native diagram labels do not gain user-mention support.

The upload adapter forwards real asset-transfer bytes to `UploadContext.onProgress` as a fraction, keeping progress below 1 until the asset service succeeds. Image, video and attachment commands keep their native placeholders, cancellation, retry and undo lifecycle.

AI diagram edits read the complete block rather than reconstructing it from outline labels. Node fill/border/text colors use `fillColor`/`color`/`textColor`; edge color/width use `color`/`thickness`. A free endpoint uses the SDK's empty source/target ID plus `sourcePoint`/`targetPoint`; an unknown nonempty ID is rejected. Updating nodes, edges or mindData invalidates the generated SVG and its derived bounds in the same native content transaction. Width-only changes retain that preview. No stored-format adapter, automatic conversion, compatibility plan or migration is introduced. Existing historical readers are unchanged.

## Published spreadsheet package integration — 2026-10-10

Host 0.1.18 locks the registry artifact `@smartdoca/sheet` 0.2.0-rc.19. The data-validation toolbar action is distinct from Insert → Dropdown list. Public declarations and Yjs/model/XLSX entrypoints are byte-identical to rc.18; the host continues using the shipped menu-extension, resource, stable-anchor and collaboration APIs. The host synchronizes the shipped `session.setReadOnly` API and refreshes the capability snapshot before painting after mode changes, without rebuilding the workbook or Y.Doc. Plugin-element insertion now uses `SPREADSHEET_MENU_PATHS.toolbarEnd` through native menu extensions. This is a UI/package integration with no codec, schema, epoch, outbox, persisted-data conversion or new compatibility behavior. Existing history readers and explicit host-baseline maintenance commands are unchanged. Package and host regressions use isolated workbooks/documents; build success alone does not establish acceptance of every spreadsheet operation.

## Published Slate and Canvas integration — 2026-10-13

Host 0.1.23 locks the registry artifacts `@smartdoca/slate` 0.4.14 and `@smartdoca/canvas` 0.4.3. Slate codec/Yjs/headless/conversion bytes and public entrypoint maps are unchanged; Canvas model/IO bytes and public entrypoint maps are unchanged. The DOCX patch is bound to the new Slate artifact. Stable host sessions, resource callbacks, permissions, presence, anchors, original checkpoints, epochs and pending update IDs keep their existing ownership. The package regenerates stale diagram previews in view state without content writes.

The user explicitly chose to make no old-flowchart compatibility promise. No host old-node adapter, automatic conversion, historical-field backfill or data deletion is introduced. New shapes, filled-arrow geometry, manual `routeMode`/`vertices` and endpoint anchors use the shipped native model; AI validation and guidance accept/preserve those fields. A previous editor may not render new fields correctly. Preserve prior deployments and the pre-upgrade backup; host database rollback separately follows the approved knowledge-book storage procedure. Existing historical readers and normalization helpers remain in their established paths and are not redesigned by this package upgrade.

Isolated host regressions cover native-field validation, durable/duplicate ACK, remote replay without echo, undo/redo, checkpoint restore, canvas engine singleton registration and DOCX roundtrips. Browser verification and final release checks are recorded in the 0.1.23 verification attachment; model tests do not establish every new diagram gesture or every canvas operation.

Canvas 0.4.3 also contains a user-approved view rule: numeric text line heights from 0.8 through 3 are displayed as font-size multipliers; other numeric values remain pixels. Loading, selection, resize and idle do not rewrite the model. Ordinary text editing preserves the original numeric field; an explicit line-height edit stores the native percentage value. No host migration, backfill or stored-data deletion is added. Browser acceptance verifies 1.5 at 32 px as 48 px, original numeric bytes after text edits, no idle writes, peer convergence and reload. Previous UI rendering is not guaranteed on rollback.

## Slate and spreadsheet package upgrade — 2026-10-14

The current checkout locks the actual registry artifacts `@smartdoca/slate` 0.4.15 and `@smartdoca/sheet` 0.2.1. Public entrypoint maps and dependencies are unchanged. Slate codec/Yjs/headless/conversion bytes are unchanged; the existing DOCX style patch is bound to 0.4.15. AI node validation accepts finite numeric `angle` values in degrees and the editing manual preserves this field. Native image interaction selects on the first click and previews on the next; clicking elsewhere resets selection.

The user explicitly approved the spreadsheet package's 18 px default row height and 72 px default column width for CRDT-added worksheets, including those created before this upgrade, and virtual empty recovery worksheets. Immutable baseline worksheets retain their original size fields, including omission; explicit per-axis sizes remain native overrides. Newly created host worksheets use the same 18/72 dimensions. This is a projection/default-display decision: existing seeds, baselines, checkpoints, epochs, comments and pending update IDs are not rewritten, converted or deleted. Schema 6 and exact protocol rejection remain unchanged. The existing virtual last-sheet recovery, history readers and normalization helpers remain in their established paths and are not redesigned.

The user retains the previously agreed absence of an old-flowchart compatibility promise. No old-node adapter or field backfill is added. New rotation uses the shipped native model; the preceding editor may ignore angles, and preceding spreadsheet builds may display different defaults. Keep the previous registry artifacts, dependency pins, patch and lockfile for package rollback, and update server and Web together. Host database rollback remains subject to its separately approved storage procedures.

Verification uses an immutable fixture generated by the real rc.19 package, isolated host databases and browser documents. It covers original-byte preservation, approved dimensions, rotation validation/ACK/replay/undo/restore, stable anchors, readonly guards, file roundtrips and idle/selection without writes. Package audit and check outcomes are recorded in `docs/verification/editor-package-upgrade-2026-10-14/report.json`; the source upgrade record is [the pending release note](releases/pending-editor-package-upgrade.md). This does not establish every diagram gesture, every spreadsheet operation or native-device acceptance.

## Spreadsheet hyperlink patch — 2026-10-15

Host 0.1.25 pins the actual registry artifact `@smartdoca/sheet` 0.2.2. Relative to 0.2.1, public entrypoints, dependency contracts and declarations are unchanged; Yjs/model/XLSX runtime JavaScript is byte-identical (some source maps differ). Hyperlink dialogs now cancel and restore the native draft correctly, and native unlink commands pass through the existing inline-link capability and readonly guard. The host continues using its stable editor/session, asset callbacks, native mutations and durable outbox. This patch changes no schema 6 encoding, immutable baseline, epoch, checkpoint or pending update identity and introduces no data conversion or compatibility adapter. Retain the previous package pin and lockfile for rollback. Audit and isolated verification are recorded in `docs/verification/sheet-package-upgrade-2026-10-15/`.

## Native editor upgrade — 2026-10-16

Host 0.1.27 pins the actual npm artifacts `@smartdoca/slate` 0.4.18 and `@smartdoca/sheet` 0.2.3. Entrypoints and dependency contracts are unchanged. Slate codec/Yjs/headless/conversion bytes match 0.4.15; the unchanged DOCX patch is bound to 0.4.18. The host accepts the native additional diagram shapes, node and edge styles and optional `canvasSettings`; AI commands validate and preserve these fields. Native graph editing includes the new workspace, automatic paper expansion, focused-draft Ctrl/Cmd+S saving and corrected floating selection toolbar.

The user explicitly approved native 19.8/79.2 worksheet defaults and graph behavior. New host documents, CRDT-appended worksheets (including historical appended worksheets) and virtual recovery sheets use 19.8-pixel rows / 79.2-pixel columns. Original immutable baseline fields, including omitted defaults, remain unchanged; explicit per-axis dimensions remain. No baseline, seed, checkpoint, epoch, sequence, pending-message identity or cell data is converted. Existing diagram fields remain untouched when opened; native defaults for absent canvas settings affect the view, and only an explicit graph save writes native graph fields/settings. Preview regeneration is view-only. Rich-text schema 3, spreadsheet schema 6 and durable ACK/outbox semantics remain unchanged. Existing historical readers and normalizers are retained without redesign.

Retain the original dependencies, lockfile, patch and deployment for rollback. Earlier editors may show different default dimensions/styles or ignore newly saved fields; no new historical-flowchart compatibility guarantee is introduced. Preserve all new writes when recovering; restoring old backups would discard later edits. Isolated verification, including an actual released 0.1.26 database, is recorded in `docs/verification/editor-package-upgrade-2026-10-16/`.

## Mind-map workspace upgrade — 2026-10-16

Host 0.1.29 pins the actual npm artifact `@smartdoca/slate` 0.4.20, including 0.4.19's diagram/media interaction fixes. Public entrypoints, dependencies and host component/handle declarations are unchanged. Codec, Yjs, headless and conversion runtime bytes match 0.4.18; the identical DOCX patch is bound to 0.4.20. AI guidance preserves the complete native mind map, including `structure`, `theme`, `background`, node `fontSize`/`bold` and `style:"underline"`.

The user explicitly approved the new native mind-map display defaults for existing documents. Opening an older map or regenerating its version-6 preview changes view state only; it does not rewrite original nodes, checkpoints, epochs or pending update identities. Opening and closing the workspace without saving produces no content commit. Explicit saving commits the native draft and derived preview through the existing Slate/Yjs outbox and durable ACK. No migration, field backfill or old-style adapter is introduced. Existing historical readers and normalization helpers remain in their established paths without redesign. Schema 3 and exact protocol checks remain unchanged; there are no SQL changes.

Keep the 0.1.28 deployment, original package artifact, dependency pin, patch and lockfile for rollback. Earlier editors may ignore new styles/settings or show different defaults. Preserve later writes when recovering; restoring a pre-upgrade backup discards subsequent edits. Tests use isolated synthetic documents/databases; verification and limits are recorded in `docs/verification/slate-workspace-upgrade-2026-10-16/`.

## Canvas thinking surfaces and resources — 2026-10-17 source increment

Current AidCanvas source extends `CanvasEditorResources` with optional `uploadAttachment(file, context)` beside `uploadImage`; both return stable `path` and file metadata. `CanvasResource` adds `id` and `kind: 'image' | 'attachment'`. `onResourcePreview(resource)` delegates preview to the host; it does not resolve or store a preview URL. The imperative handle adds `insertAttachmentFile`, while `insertImageFile` remains available. These source APIs are not yet a published package or installed Doca adapter. The existing Doca runtime and lockfile are unchanged; a future artifact upgrade must adapt these actual declarations explicitly.

Notes, cards and table cells share the native Slate editor, range formatting, Markdown and links. Cards/cells keep click-to-edit and bounded wrapping/scrolling. Notes first select/drag, then edit on another click; content determines their minimum height, and manual extra space is retained. Flowchart nodes, mind topics and connector labels retain object selection/dragging and double-click plain text editing. Object/cell alignment uses a shared icon panel (left, center, right, justify; top, middle, bottom); existing marks are retained when paragraph alignment changes. Pointer presence in a canvas leases horizontal overscroll boundaries on its ancestor scroll chain, restoring the previous styles on exit, blur and disposal. Vertical editable scrolling remains native. Rich media are real Slate void blocks with an empty required text child. Schema-1 `data.richText` records `{version:1,value:[{type:'paragraph',resource:{id,kind,path,name?,size?,mimeType?,width?,height?},children:[{text:''}]}]}`; the authoritative native `Text.text` contains one U+FFFC marker for each media block and newlines between blocks. Formatting/resource metadata still uses the existing whole-field LWW property; this does not claim character-level formatting CRDTs. There is no new transport, schema version, historical reader, migration or data backfill.

Pending files, progress, live insertion ranges, scroll offsets and resolved image URLs remain view state. Upload cancellation, closed targets, readonly transitions and disposal cannot insert elsewhere; uploads are never started by rendering or remote projection. Hosts still enforce storage limits, asset ACL, write permission, retention and cleanup of orphaned uploads. Canvas image/attachment objects and tagged host extensions support native connector ports. Export reads inline image bytes through the existing authorized `readImage` callback; attachments export readable metadata, without fetching their contents. The SDK does not own file-preview navigation or a global search panel.

Evidence and limits are recorded in AidCanvas `docs/design/feishu-thinking/resources-and-containers.md`. The isolated harness exercises the SDK callbacks and shared schema-1 model. This source increment does not establish production Doca asset-service, durable-server-ACK or npm-artifact acceptance.

## Three editor upgrade — 2026-10-17

Doca now pins the actual registry artifacts `@smartdoca/slate` 0.4.22 and `@smartdoca/slides` 0.3.0-alpha.3. Canvas uses the immutable `vendor/smartdoca-canvas-0.5.0-75e637df1a75.tgz`: the registry 0.5.0 library build tree-shook the Slate/plain-text inner-editor registration modules. The AidCanvas source repair marks both modules as side effects; the host consumes the rebuilt artifact. This artifact and source repair have not been published to npm.

Slate adds five pages of element-color presets and selects the whole diagram label when editing begins. Codec/Yjs/headless bytes match 0.4.20. The unchanged DOCX patch is rebound to 0.4.22. Canvas remains `aidcanvas-yjs` schema 1. Image and attachment callbacks store stable asset IDs, forward real progress and cancellation, and open host-owned authorized previews, including readonly history/trash/audit surfaces. The server validates new inline-media references against the current document's assets. Transient canvas presence forwards validated relative text positions and scene-coordinate pointers with server-owned identity/color; it supports pointer-only messages and never reuses permanent comment anchors.

Slides requires codec revision 6. Both client and server now negotiate `eppt-yjs-v6` with document schema 2/protocol 1. The user explicitly selected **new documents only**: existing `eppt-yjs-v5` documents and old clients are rejected, leaving original checkpoints, update logs, epochs, history and pending message identities untouched. No old-codec reader, metadata relabeling, automatic conversion, migration or SQL structure change is introduced. The host accepts the current native text-inset and table fields, and AI table commands expose merge/split, styles, resize, clear, paste and batch-axis deletion through the native controller. Table cells retain plain text with whole-cell formatting.

Update server and Web together. Keep the previous deployment, package pins, patch, lockfile and artifact. Returning to old code cannot promise readability of new writes; preserve later data before recovery. No user database was modified and no deployment was performed. Isolated acceptance, hashes, screenshots and limits are recorded in `docs/verification/three-editor-upgrade-2026-10-17/`.


## AI native canvas and presentation workflows — 2026-10-17

The host AI canvas tool composes the installed Canvas 0.5.0 public `CanvasModel` commands. `createFlowchart`, `createMindmap`, `createTable` and `createContainer` generate native schema-1 scenes; `table` applies bounded zero-based cell, region, axis and size operations through `applyScene`. These are host AI workflows, not newly exported editor SDK methods. Generic primitive drawing remains available. Table structure cannot be changed by raw child insertion/removal, placement, ungrouping or metadata replacement. Logical mind-topic deletion recursively removes descendants and mind edges, while surviving ordinary connectors detach deleted references.

The presentation tool uses the installed Slides 0.3.0-alpha.3 controller, including revision-6 table operations. Its element transforms and document size use EMU; `pageSize`, text padding/insets and table resize use CSS pixels; font sizes and letter spacing use points. Scoped presentation reads accept both slide and element IDs. Default outlines include native table identities, previews and geometry; canvas outlines include semantic kinds, logical references, cell positions and text lengths.

The user explicitly approved deleting canvas/PPT tool input aliases, automatic element guessing, flat-text reconstruction and pixel/EMU heuristics. Tool calls now use the exact declared current commands; obsolete call shapes fail without writes. This does not convert stored scenes, introduce historical readers, change the existing canvas schema/Slides codec rejection, or rewrite checkpoints, epochs, history or pending update identities. Unrelated spreadsheet/rich-text input normalization is unchanged. Retain the previous deployment and dependency artifacts for rollback; preserve later writes, and do not promise that old editors can read them. See `docs/ai-native-editors.md` for the tool contract and isolated acceptance entrypoint.


AI read/edit receipts also expose bounded current native-table facts (final dimensions, last-row indices and merge rectangles). Region acceptance uses final coordinates after structural edits. Polygon/Line point inputs use the current component's flat-number or point-object arrays; nested pairs are rejected, and Path uses `path`, never SVG `d`. Invalid input reports the actual field name rather than introducing an alias or implicit conversion. Root `add` accepts the shipped model's explicit `parentId:null`.

## Canvas 0.5.2 registry integration — 2026-10-17

Doca 0.1.31 pins the published `@smartdoca/canvas` 0.5.2 registry artifact. This supersedes the temporary 0.5.0 tarball above, which is removed from the runtime dependency/build path and retained in the preceding source snapshot for recovery. Public exports, dependencies and declaration signatures match that artifact; the sole declaration difference is a table-layout comment. The model runtime is byte-identical. No historical reader, stored-scene conversion, field backfill, codec/schema change or checkpoint/outbox replacement is introduced.

The package fixes consecutive Chinese composition, toolbar tracking during pan/zoom, and content-driven table row growth. Row geometry and text changes use the same native collaborative undo transaction. The host continues its stable model, authenticated resource/presence callbacks and durable ACK queue. Source, browser, image and publication verification is recorded in `docs/verification/release-0.1.31/`; the earlier 0.5.0 evidence remains dated evidence rather than proof of every 0.5.2 operation.

## Canvas attachment preview callback — 2026-10-18 / Canvas 0.5.3

AidCanvas source adds optional `CanvasEditorProps.onAttachmentPreview(resource: CanvasResource): void | Promise<void>`, matching the host-owned attachment-preview naming in slatetsx. It is used by both standalone and rich-content attachment preview buttons and the file toolbar. The latest supplied callback takes precedence for attachments; `onResourcePreview` remains the attachment fallback and the image callback. Synchronous throws and rejected promises go to `onError`. Preview receives only stable resource metadata and performs no URL resolution, content writes or collaboration transactions. Downloads still require the host's `resources.resolveDownloadUrl` authorization. Readonly permits these host actions without editing.

This optional API is published in [`@smartdoca/canvas` 0.5.3](https://www.npmjs.com/package/@smartdoca/canvas/v/0.5.3); the prior 0.5.2 declarations do not include it. The published archive matches the tested Node 22/npm 10 archive byte for byte. Public API typing and four browser scenarios passed in an isolated React 18 consumer, including latest callback dispatch, errors, readonly authorization, unchanged peer content and narrow file-toolbar tracking. The runnable Canvas demo and example host exercise it; production Doca remains on its installed 0.5.2 artifact and existing adapter. No host adapter, dependency lockfile, asset ACL, schema, codec, checkpoint or transport is changed by this source addition. Artifact upgrade/adaptation must be verified separately.

## Canvas inline integration and Slate upgrade — 2026-10-18

Doca 0.1.32 pins the published Slate 0.4.23 and the published registry artifact `@smartdoca/canvas` 0.5.4, which includes Canvas 0.5.3. Slate public declarations, codec/Yjs/headless/conversion bytes match 0.4.22; the identical DOCX patch is rebound. The owner approved current Leafer mind-map display defaults for existing maps. Open/close and preview regeneration remain view-only; explicit save uses the native tree.

Canvas `richTextExtensions` now supports `inline:true`, optional `suggestions:{trigger,search(query,{signal})}` and `matchPaste`/`paste(text,{signal})`. Inline nodes store `{type:'inline',inline:{id,type,label,data},children:[{text:''}]}` in schema-1 rich paragraphs and one U+FFFC marker in native text. The package owns selection, live insertion ranges, debouncing, menu keys, atomic clipboard/deletion/undo, label rendering/export and unknown opaque JSON. Doca supplies directory/ACL checks, user cards, stable reference UUIDs, same-origin document title lookup, notifications and reference indexing. Pending lookup/paste, UI and resolved URLs remain view state. Closed/deleted/readonly targets cannot accept late insertion. Formatting and inline metadata retain existing whole-field LWW semantics.

Active and readonly/history/trash/audit surfaces supply stable `onAttachmentPreview` callbacks to the shared authorized viewer; images retain `onResourcePreview`, and download URLs remain host-authorized. No new transport, autosave, schema/codec, DDL, migration, backfill, historical adapter or epoch/checkpoint/outbox rewrite is introduced. The owner approved no older-client rendering guarantee for new inline metadata. Preserve existing and later data and retain the 0.1.31 deployment, pins, patch and lockfile for recovery. Verification is recorded in `docs/verification/release-0.1.32/` and the native Canvas browser tests; no user documents or databases are used.


## Canvas 0.5.5 host integration — 2026-10-18

Doca 0.2.1 pins the official npm `@smartdoca/canvas` 0.5.5. This patch removes the rich paragraph menu's code-block action and scopes inline/suggestion CSS under the canvas root. Public exports, dependencies, declarations, model and codec remain unchanged from 0.5.4. The host continues the existing inline and resource callbacks; this integration adds no adapter, persisted-format conversion, history rewrite or new compatibility behavior. The title/emoji and access-tag changes are host presentation only. Published-package hashes and isolated browser/image checks are recorded in `docs/verification/release-0.2.1/`.

## Canvas 0.5.6 and Sheet 0.2.4 integration — 2026-10-20

The current checkout pins the official npm artifacts `@smartdoca/canvas` 0.5.6 and `@smartdoca/sheet` 0.2.4. Public entrypoint maps and host-facing declarations are unchanged. Canvas model bytes and Sheet model/Yjs/XLSX bytes match the preceding artifacts. Canvas has changed private rendering declarations and IO bundle references; Sheet explicitly adds `@univerjs/drawing-ui` and `@univerjs/sheets-filter` at the already locked 0.25.1 runtime. No host-source imports or second save channel are introduced.

The owner explicitly approved the upstream Canvas view rules for existing diagrams: a named `frame`/`diagram-node` wrapper with a `diagram-body`, without an explicit conflicting kind/container role, is recognized as a diagram; its duplicate wrapper fill/stroke and generated `Frame` label are suppressed and body/text geometry follows the wrapper. Native explicit containers and unnamed custom paths retain their role/outline. Existing ellipse/diamond endpoint anchors follow the current outline; the four original midpoint port indices remain stable while eight new ports are added. Opening, selecting, viewport changes and closing must not rewrite the original model/checkpoint. Explicit resize/edit operations use the native collaborative transaction and undo stack. No batch conversion, field backfill, DDL, schema/codec adapter, epoch/checkpoint replacement or pending-message reset is authorized. Canvas remains `aidcanvas-yjs` schema 1; Sheet remains `exlsx-cell-registers` schema 6, with exact current-schema rejection.

Canvas images now select first and preview on the next click. PNG clipboard copying uses the host's `resolveDownloadUrl` authorization, including readonly views; snapshot/trash preview adapters preserve their existing access flags, and the server continues rejecting unsupported audit asset access. Sheet uses the shipped native filter renderer and live inline-image geometry/preview; image rendering does not repair incoming document data. Asset UUIDs, ACL checks, transient presence, permanent anchors, durable ACKs and original updates keep their existing ownership.

Existing historical readers, virtual worksheet recovery, normalization helpers and approved display defaults remain in their established paths; they were audited but are not redesigned or extended here. Retain the preceding Canvas 0.5.5 / Sheet 0.2.3 registry artifacts, package pins and lockfile from source revision `589a3589820770d218bea418fe7c93cd10583f95`; artifact identities are recorded in `docs/verification/editor-packages-2026-10-20/package-audit.json`. Update server and Web together. Preserve subsequent writes before rollback; the earlier UI is not guaranteed to render newer diagram interactions identically. No user database or document is used for verification and no deployment is performed. See the [integration verification](verification/editor-packages-2026-10-20/README.md) for passed cases and limits.

## Canvas 0.5.8 and Sheet 0.2.5 integration — 2026-10-21

Doca pins the official npm `@smartdoca/canvas` 0.5.8 and `@smartdoca/sheet` 0.2.5 artifacts. Relative to Canvas 0.5.6 / Sheet 0.2.4, public declarations, entrypoint maps and dependencies are unchanged. Canvas model and Sheet model/XLSX runtime bytes are unchanged. Sheet's Yjs session restores native filters before recalculating combined cell/filter updates and refreshes unchanged criteria after recovery or sorting; this changes projection, not schema-6 encoding or immutable baselines.

Canvas includes 0.5.7's style, wheel, mention and redo fixes, embedded view controls, and 0.5.8's native unbound-connector body translation. Grid/background choices remain view state. Native edit gestures use the existing model, undo, host outbox and durable ACKs. Canvas remains `aidcanvas-yjs` schema 1; Sheet remains `exlsx-cell-registers` schema 6. No host API adapter, new compatibility behavior, stored-data conversion, historical-field default, DDL or epoch/checkpoint/pending-message rewrite is introduced. Existing historical readers, virtual worksheet recovery, normalization helpers and previously approved display rules remain in their established paths without redesign.

Verification uses isolated synthetic documents and databases. Published artifact identities, runtime comparisons, passed checks and limits are recorded in [the integration verification](verification/editor-packages-2026-10-21/README.md). Keep the preceding pins, lockfile, workspace configuration and artifacts from source revision `31fca12f48a54f1c2ce3caeec6a0d976e164ac4e` for package rollback; rebuild server and Web together and preserve later writes. No user document/database or deployment is used.

## Canvas table selection and host comments — 2026-10-23

Doca pins the official npm `@smartdoca/canvas` 0.5.15. Newly drawn native tables participate as whole objects in fully enclosing marquee selections without requiring a reload; cell pointer handling and partial-containment rules stay independent. Relative to 0.5.14, public exports, dependencies, declarations, model/preferences runtime and CSS are unchanged. The 155-file registry archive is byte-identical to the reviewed release archive; its `dist` files match the tested candidate.

Canvas, Sheet and Slides comment annotations are hidden until the host comment sidebar opens and hide when it closes. The separate eye control is removed. Doca forwards the current locale context into SDK-owned rich-text React roots for user cards, and retains comment sending feedback between the write receipt and the refreshed comment list. These host view changes do not modify permanent anchor formats, inline JSON, document transport, schema, epochs, checkpoints or pending updates. Existing historical readers and display normalization remain in their established paths without redesign; no data conversion, backfill or DDL is introduced.

Verification uses isolated synthetic documents and databases, including native table selection, mention re-entry/user cards/editing/undo/peer synchronization, and five-format compiled-Web comments checks. Exact receipts and limits are in [the verification record](verification/editor-comments-2026-10-23.md). Retain the preceding official package, dependency pins and lockfile for rollback and preserve subsequent content writes. No production deployment is claimed.

## Published filter-range fix — 2026-10-23

Doca 0.2.11 pins official Sheet 0.2.12, which implements the explicitly approved filter range policy in the collaboration contract. Public exports, dependencies and declarations match 0.2.11; the changed Yjs runtimes author content and range together using schema 6. Original baselines, epochs, checkpoints and pending updates are preserved. Opening does not repair old short ranges; explicit criteria confirmation does. Existing historical readers/defaults remain unchanged, without a new compatibility adapter or data conversion. Keep 0.2.11 and the previous host pins/lockfile for rollback, preserving all later content and authored native ranges. See [filter verification](verification/sheet-filter-range-2026-10-23.md).

Slate 0.4.26 fixes Markdown punctuation escapes, bracketed citation labels and false mathematical-source warnings for prices/URLs. The host pins the official npm archive; all 175 installed distribution files match the published source build. The conversion entry is the only changed runtime area; codec, headless and Yjs entrypoints retain the 0.4.25 bytes and document/collaboration schemas remain unchanged. Browser capture now accepts readable conversion degradation and exposes only current-attempt diagnostics, without adding persisted report fields. See [Annual Reviews acceptance](verification/annualreviews-capture-2026-10-26.md).

## npm comment backgrounds and table ports — 2026-10-28

Doca 0.2.23 pins official npm releases: Sheet 0.2.14, Canvas 0.5.16 and Slides 0.3.0-alpha.5; Slate 0.4.26 and Markdown 0.4.4 are unchanged. Release builds use no local archives, file: editor dependencies or editor patches.

Sheet adds `commentHighlightAnchor`: the host supplies the explicitly clicked comment anchor from its visible, authorized, unresolved markers. Slides adds `activeCommentId`: the host supplies a current marker ID. Across all five formats, opening the drawer, following a link or clicking a native content marker does not request a background. Clicking a comment card or its navigation requests only that comment’s background. Switching comments replaces it; clicking elsewhere (including the editor or drawer blank space), resolution or drawer close clears it, and reopening starts without a highlight; navigation still explicitly uses the existing reveal method. Readonly views support highlighting; slideshow hides it. The host continues choosing overlapping candidates. Sheet paints the parts resolved by its current stable cell anchor; Slides retains existing whole-element/table scope and adds no permanent cell or glyph anchors.

Canvas exposes table ports on non-editing hover or whole-table selection, hiding them during cell editing. The host paints a translucent background for the explicitly clicked Canvas comment. These are runtime view changes, with no document-style, permanent-anchor, Yjs transaction, schema/codec, epoch, checkpoint, ACK or outbox change, and no historical reader, conversion or adapter. Retain prior official version pins/lockfiles and all later business data for rollback.

## Spreadsheet viewer mention styles — 2026-11-03

Sheet 0.2.17 exposes `SpreadsheetEditor.currentUserId?: string | null`. Doca supplies its authenticated user UUID; native `type: 'user'` atomic nodes match `refId` exactly. Matching mentions paint a capsule-shaped rounded blue background with white text, other user mentions paint blue text, and all user mentions omit underlines. Grid, formula-bar and cell-draft Canvas rendering use the same rule, including readonly. Other hyperlinks retain their native styles. Whole-cell host mention objects continue using the shared `UserMention` renderer.

Identity changes or clearing only repaint the existing runtime. The identity and resulting colors are never stored in cells, undo, clipboard, XLSX, collaboration or history. Custom runtimes receive the optional `RuntimeFactoryContext.userMentions.currentUserId()` getter and may implement `SpreadsheetRuntime.refreshUserMentions()`; these are view capabilities, not stored-format or old-API adapters. Native user node data and schema 6 remain unchanged. The eight model/Yjs/XLSX/preferences JS entrypoints are byte-identical to 0.2.15; historical readers and approved defaults remain outside this change. See [the change validation](../specs/004-sheet-self-mentions/validation.md) for local verification and publication scope.

## Spreadsheet cell-draft history shortcuts — 2026-11-20

Doca pins the official npm `@smartdoca/sheet` 0.2.19. While its native cell editor owns focus, Cmd/Ctrl+Z undoes the text draft and Cmd/Ctrl+Y or Cmd/Ctrl+Shift+Z redoes it. After the draft is committed, sheet undo and redo continue through the existing collaborative history. Other host inputs do not acquire these editor shortcuts.

Relative to 0.2.18, the public declarations, CSS and model/Yjs/XLSX/preferences ESM/CJS runtimes are byte-identical; the change is confined to the Sheet UI runtime. No persisted workbook format, schema 6, baseline, epoch, checkpoint, host save path or compatibility rule changes. The source and packed-entry Chrome regressions use an isolated workbook. Rollback restores the previous package pin and lockfile while preserving later content writes.

## Spreadsheet auto-height measurement guard — 2026-11-23

Doca pins the official npm `@smartdoca/sheet` 0.2.20. A single degenerate rich-text cell — an ordered-list bullet paragraph whose document skeleton yields no pages — crashed the pinned engine's auto-height measurement. The sheet column-width command measures the anchor column before its width mutation, so one such cell silently cancelled the user's column resize (reported on the first column of a live workbook), and the same crash broke the first paint and the auto-height bookkeeping of other columns' resizes. The package guards the single measurement entry (`SpreadsheetSkeleton.calculateAutoHeightForCell`): a failed measurement falls back to each caller's own default, so the resize applies and rendering continues. An unhandled rejection correlated with a local command is reported once per message as a warning toast, with the full stack in the console.

Only the failure path changes: no public API, declaration export set, CSS, schema, baseline, epoch, checkpoint or host save channel changes. The model/Yjs/XLSX/preferences runtime JavaScript and index.css are byte-identical to 0.2.19. Retain the previous package pin and lockfile for rollback.

## Editor ownership for 099

- Slate owns inline transactions, position mapping, media and caret geometry, alignment, Markdown paste and headless model changes. Doca supplies mention identities, reference destinations, plugin data, approved assets and the comment UI.
- Sheet owns touch and keyboard input, draft submission, custom cell tracking, frozen pane scrolling, native link and find dialogs, and inline image measurement. The host supplies the image height limit, zoom preference and access checks. The existing clipboard write fallback is still in Doca.
- Canvas exposes model commands, scene resources, text and comparison projections. Its editor handles native history. Gallery display of historical image fields remains in Doca.
- Slides owns raw validation, text and comparison projections, native shortcuts and toolbar measurement. Markdown owns Y.Text access, plain state validation and pane geometry. Slate and Markdown apply compact layout when the host sets the compact editor attribute.
- Host code supplies product limits, manages authorization, controls pending writes, presents comparisons and coordinates document operations. See the [local validation](../specs/099-editor-boundaries/validation.md) for the checked versions and limits.
