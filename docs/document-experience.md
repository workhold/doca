# Documents, sharing, and history

**English** · [简体中文](document-experience.zh-CN.md) · [繁體中文](document-experience.zh-Hant.md) · [日本語](document-experience.ja.md) · [Français](document-experience.fr.md) · [한국어](document-experience.ko.md) · [Español](document-experience.es.md) · [Русский](document-experience.ru.md)

Describes host 0.2.23 source. Early development and temporary package records are in [research](research.md).

## Create and edit

The Web editor saves changes automatically. Press **Ctrl+S** (**Command+S** on macOS) to finish the current edit and check the document's save status. In a spreadsheet this also submits the cell or formula you are typing. Use the download menu for a local file.

A temporary status beside the title distinguishes local writes, local saves, cloud confirmation and failures. In the rich text body, including its table cells, **Ctrl+S** or **⌘S** also creates a history snapshot after composition finishes and the server acknowledges the latest edits. Snapshot confirmation appears separately. If offline, press the shortcut again after reconnecting.

Open **More → Keyboard shortcuts** to see commands for the current document or press **Ctrl+/** in the editor. On Mac use **⌘** in place of **Ctrl** and **⌘⇧Z** for redo. Use **Ctrl+F** to find, **Ctrl+H** to replace and **Ctrl+K** to add a link in text, a cell or a selected text object. Use the menu if your browser or operating system reserves a key.

- **Ctrl+Z** undoes your last edit, including Chinese text committed with an input method. **Ctrl+Y** or **Ctrl+Shift+Z** redoes it. Reopening a document starts a new undo history.
- In rich text, **Ctrl+L/E/R** aligns paragraphs left, center or right.
- In spreadsheets, **F2** edits a cell and **Ctrl+D/R** fills down or right.
- In presentations, **Ctrl+M** inserts a slide and **Ctrl+D** duplicates the selected slide or object.

The creation menu provides rich text, Markdown, spreadsheets, slides, and canvas. All five have editors and independent collaboration codecs. Templates require installed providers; blank-document creation is available by default. Personal documents are independent pages; library documents use their library tree.

**Import local file** opens the system file picker. A file that maps to one document type starts importing immediately. After selecting Markdown or PDF, choose rich text or Markdown. **Import from Doca files** opens the existing file browser. Imports create a document in the location where you opened the creation menu. [Supported formats and limits](editor-file-exchange-contract.md)

Images and attachments use host uploads, asset IDs, and authorized downloads. Editing requires editor permission or above, and save confirmation follows database commit. Original checkpoints and unacknowledged edits persist in IndexedDB when browser storage succeeds. Reopening requires an available local replica and application assets; follow [offline limits and recovery](collaboration.md#save-reconnect-and-history) and any storage-error feedback. Tools, find/replace, presence, and comments vary by format; see [editor integration](editor-integration.md).

In rich text, hover over a body heading or focus its chevron to show the fold control. Touch screens display the chevron directly. The control folds the section through the next heading of the same or higher level. An editor's toggle is saved and shared with collaborators. Reader toggles, outline, find, and comment navigation adjust the current view. Exports include the complete document. See [shared heading folds](../specs/065-shared-heading-folds/spec.md).

When you paste Markdown source into the rich-text body, the original text appears first. A heading written with `##` through `#####`, a complete pipe table, a closed backtick code fence, or a combination of structural markers can show **Convert Markdown** centered below the toolbar for eight seconds. This works when the editor inserts the plain text from a clipboard that also carries HTML or RTF. Choose it to replace the pasted text with editable blocks. Hover or focus on the notice to pause the timer. Undo once to return to the pasted text. Pasting into an existing code block keeps the source text.

The offline workspace source adds **Account menu → Offline documents** to the desktop client and browsers with the Doca frontend downloaded. Home shows this list when the backend is unreachable. Open a replica to edit under the last known permission and sync after the connection and access checks recover. See [how to enable offline documents](access-offline-events.md#离线文档入口).

The Documents page scrolls through recent visits below its sticky filters. The Libraries page and the offline document directory can also scroll to the final item when their lists exceed the viewport.

In the Web workspace, **Retry** keeps the current filters when a document or library list fails to load. If the next page fails, the existing rows stay visible. Global search shows document and file hits as they arrive and identifies any search that fails. The file browser waits for a refresh to finish before polling processing status again. Each list, current folder and document or file keyword request has a 15-second deadline.

In the Web workspace, choose **More → Copy link** on a document row, in the library tree or in the document header. A row or tree item copies that document's address without opening it. The header copies the open document's address. Recipients still need access to the document. Copying the address creates no sharing invitation.

In the library tree, managers can choose **More → Move** beside a document to open the same destination dialog as in the document header. The tree action targets the selected row even when another document is open. Move the subtree or copy only the selected document.

When the library directory and document appear side by side, drag the divider to adjust the directory width. You can also focus the divider and use the left and right arrow keys. The browser or desktop client remembers the width locally.

## Web reading

The current Web source targets Chrome and Edge 109 for sign-in, library and document reading, and PDF preview and download. If the workspace fails to render, the recovery page offers a retry and a return to Home. If an uploaded PDF cannot be previewed, readers can download the original. [Browser compatibility and verification](../specs/058-web-reading-browser-compatibility/spec.md)

## Mobile workspace

In the [mobile workspace source](../specs/036-mobile-workspace/spec.md), Home uses the active server's name and logo, and the account menu uses the same avatar preferences as Web. Recent documents appear in one list. A title emoji followed by a space and text replaces the format icon in mobile resource lists, and library cards display the cover set on Web.

Recent documents show the library name when the server exposes it, or the same library or personal label as Web. Next to the profile picture, **Open link** and **Scan** accept document, share and ticket links from the current server. Scan also reads sign-in codes. When a link requires invitation acceptance, the app shows a preview and asks for confirmation. [Mobile document experience](../specs/038-mobile-document-experience/spec.md)

Use **New document** on Home for a personal document, **New library** in Libraries, or **New document** inside a library to create at its root. Library documents inherit access from their destination. Library managers and owners can rename the library and choose or remove its cover in **Library settings**. [Mobile creation and settings](../specs/043-mobile-resource-creation/spec.md)

In a library, touch and hold a document row, then release near the top, middle, or bottom of a target row to place it before, inside, or after that document. Touch and hold the row in place and release to choose a destination by tapping. Use the button at the end of a row to expand or collapse its child documents. The server applies the same order and permissions on mobile and Web. Inherited access follows the new parent.

The mobile AI assistant can use local attachments, Doca files and folders, document references, and personal skills. Open the writing assistant from a document to use it as context. The conversation shows AI questions, web sources, and outputs. Use conversation history to rename, archive, or delete a chat and open its files. Pending messages and drafts are held in the current app process. [Mobile workspace parity](../specs/046-mobile-workspace-parity/spec.md)

Open **Sharing and permissions** using the document shield, library settings, or the shared folder header. A subfolder leads to the shared root's permissions. The native panel uses the same APIs as Web for visibility, individual and group invitations, member roles and sources, sharing links, and access requests. Open related tickets from the panel, all tickets from the account page, or an individual ticket from a notification. Group owners and administrators handle invitations sent to their groups under **Resource invitations** on the account page. [Permission controls](permission-inheritance.md#shared-permission-components)

Files opens separate personal, shared, and system folders. Tap a file to preview it or open its actions menu to download, rename, move, copy, or send it to trash as permitted. In **Copy to…**, select a writable destination. AI files and document attachments in system folders are available for browsing and download.

In a writable folder, use **Add** to choose multiple files or photos from the device. The folder shows each upload as it runs and reports files that failed. To save files from a folder, tap **Select files**, select individual rows or all matching files, then choose **Save to folder**. Android asks for a destination folder. On iOS, choose the destination in the system Files picker. Both save the original file contents. [Mobile folder transfers](../specs/050-mobile-folder-transfers/spec.md)

Open the document's **More** menu to favorite or pin it, or select **Rename** if you can edit it. Home has **Favorites** and **Pinned** lists for the active account. The file preview and writable folder toolbar also offer **Rename**. Renaming a folder keeps its current parent and owner. Open **Tickets** on Home or in the account menu, then select **Waiting on me** to see pending requests and invitations you can act on. Notifications open the matching ticket, document, comment, knowledge book task, or plugin page. In **Profile**, choose an avatar from the photo library, Doca files, or the shared presets when the site allows editing it.

**Web workspace** under **My account** or **More** opens the current site's compact Web interface with the App account. Site pages under **More** use the same workspace for knowledge books, public resources, groups, trash, and administration. A document's **More** menu opens that document in the compact workspace. Use **Open in browser** in the workspace header for operations that require a system browser. [Mobile and Web capabilities](../specs/048-mobile-web-capabilities/spec.md)

## Sharing and permissions

The sharing panel manages visibility, invitations, member authorization sources, and links. Changes check a version or revision; refresh after a 409 conflict. Management and ownership operations follow their own authorization rules; see [permissions](permission-inheritance.md).

The member limit, role, scope and expiration update the current share link. Role and scope changes apply to future invitations accepted through the link. Existing members keep their grants. **Copy link** uses the existing address. With sharing enabled, saving the first setting or copying before a link exists creates one. **Copy a new link** in **Link settings** creates another address with its own admission count. The global switch, individual link disable or expiration, and member-source revocation each apply to their respective sharing settings.

Links use `#/s/{token}` for signed-in preview and acceptance. Signed-in visitors whose existing permissions cover the link go straight to the resource without using a seat. The service continues to prompt visitors for acceptance when an invitation requires it. Public reading, discovery, collections, and favorites use their own access rules. Collecting grants no access, and system administrators do not automatically gain private-content access.

## History and restore

- The document menu provides history, snapshot previews, and manual snapshots. History normally requires editor permission; enabling reader history allows access according to resource reading permission.
- Select one snapshot and click **Compare with current document** to see the saved content at the time of the request on the right. This also works with only one snapshot. Unsynced edits are excluded. Reopen the comparison to refresh it. Comparing creates no history entry.
- In Web history, select two snapshots and click **Compare versions**. The earlier snapshot comes first. Text changes highlight additions and deletions in rich text or Markdown source. Switch to **Original snapshots** to check formatting and images. Select a change to reveal the affected worksheet or cell, canvas object, slide or slide element in the read-only previews. The comparison matches stable IDs within one document lineage. It covers cell values, formulas and direct styles, object properties and page order. Check the originals for other details, such as workbook filters. If matching is unavailable or the comparison is too large, both originals remain available.
- By default every business snapshot is retained. The latest 20 per document stay in SQL and older points are archived individually. If an administrator enables sampling, only snapshots created during that activation qualify. Each complete group of ten eligible older snapshots retains the newest point and irreversibly loses nine. Disabling protects all uncommitted groups, including after reactivation. See [storage operations](storage.md#history-storage-and-offline-upgrade).
- Restorable rich-text and Markdown snapshots offer restore to managers or owners. Confirm in the popover to save a recovery point and apply the selected content to the live document. Cancel leaves it unchanged. `expectedSeq` checks current content. Refresh after a conflict so an old preview cannot overwrite newer edits.
- Spreadsheets, slides, and canvas have snapshots and readonly previews. They currently return `canRestore: false` and show no restore action.
- Business history and collaboration checkpoints are persisted separately. Restore uses the snapshot's format, lineage, and assets; missing history is never replaced with current content.
- Visit and action records recheck current permissions. They are not backups and cannot reconstruct unsaved history.

## Move, copy, and trash

Check destination and descendant permissions before moving, and confirm the authorization reset. Ownership transfer requires the owner. Copy creates an independent resource and content identity, rebinds assets, and excludes grants, comments, and undo history. Deletion enters trash; restoration respects deletion batches and parent state. Removing a resource from trash hides it from ordinary access and retains its subtree, bodies, history, permissions, comments and attachments. Only a system administrator can return it to trash. Earlier independent deletion batches remain separate.

Reordering or nesting within a library uses the arrange operation. Its version check protects the source change. Explicit grants and links stay attached to the document, and inherited access follows its destination.

## Routes and source

These paths have the `/api/v1` prefix:

| Route | Purpose |
| --- | --- |
| `GET /resources/:id/versions` | History list |
| `POST /resources/:id/versions` | Manual snapshot |
| `GET /resources/:id/versions/current` | Read the latest committed content with history access. Returns a read-only preview with `id: "current"`, read time in `createdAt`, and `currentSeq`. Creates no snapshot. |
| `GET /resources/:id/versions/:versionId` | Preview and current content sequence |
| `POST /resources/:id/versions/:versionId/restore` | `{expectedSeq}`, restore a supported format |
| `POST /share/redeem` | `{token, accept?, consume?}`, preview/accept a link |
| `GET /resources/:id/info` | Statistics, visits, or action records |

See [experience.ts](../apps/server/src/routes/experience.ts), [history service](../packages/core/src/modules/history/service.ts), and [editor dispatch](../apps/web/src/features/documents/document-editor.tsx). The running `/api/openapi.json` and server validation define the complete deployed API.
