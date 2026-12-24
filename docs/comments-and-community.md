# Comments, user visibility, and notifications

**English** · [简体中文](comments-and-community.zh-CN.md) · [繁體中文](comments-and-community.zh-Hant.md) · [日本語](comments-and-community.ja.md) · [Français](comments-and-community.fr.md) · [한국어](comments-and-community.ko.md) · [Español](comments-and-community.es.md) · [Русский](comments-and-community.ru.md)

## Data

The current baseline supports SQLite and PostgreSQL:

- `users.public_id` is a unique user id separate from the internal UUID. It is normalized to lowercase on create, 3–160 characters, letters, digits, and `._@+-`. A unique index enforces it. Registration and administrator creation may set `publicId`. If omitted, the login is used. It does not change when the display name changes.
- SSO profile fields come from the provider's configured mapping. If a suitable unique username or another required field is missing, `/auth/complete` returns `needs_profile` and the person completes the profile; the host does not generate a username in the provider namespace. Accounts are never merged because of the same name, email, or public id. The authentication link remains provider plus subject. Linking a new sign-in method does not change the original user id.
- `users.directory_mode` may be null, which follows the site `settings.directory_mode`.
- `comments.body_json` is the rich comment JSON. `body` is derived plain text for search, summaries, and notifications. A comment that is not deleted must have valid `body_json`.
- `notifications` add `actor_id`, `comment_id`, and `dedupe_key`. The event and the business change commit together. The unique `dedupe_key` index stops duplicate events.

A rich comment is version 1, with paragraph blocks of text and mention children, and image blocks. The server fills mention names and ids from the user table and does not trust the client label. One comment is at most 5,000 characters, 9 images, and 50 blocks. An image must belong to the current resource and be a valid `comment_image` or image attachment. Upload still uses private storage, image cleaning, and authorized download. A commenter may upload a comment image and cannot use that to upload or change a body attachment.

## Who can be found

Administrators set user visibility, with a site default and a per-user override:

| Mode | New-user candidates |
| --- | --- |
| all | Active users of the site |
| related | Users who currently share explicit document/library permission, including inheritance, library ownership, valid link members and effective group grants; also active members of the same active user group |
| none | No candidates. A user UUID cannot be typed in to add a permission or a mention |

Public and signed-in visibility do not create a relationship. Revoking the last permission/membership relationship removes it. Existing permissions can still be changed or revoked. Existing comments and body mentions do not disappear because the policy tightened. The administrator user list is not limited by this search policy. Group search has an independent administrator policy, defaulting to joined groups; see [user groups](user-groups.md).

Routes are under `/api/v1`:

- `GET /users/lookup?q=` searches active users in the caller's scope and returns id, public_id, display_name, and avatar fields. Account and id prefix match. Display name is a fuzzy match. At most 20 items. Search wildcards are ordinary text.
- `GET /admin/directory-policy` returns `{mode, revision}`.
- `PUT /admin/directory-policy` takes `{mode, revision}`. A version conflict is 409.
- `PUT /admin/users/:id/directory` takes `{mode: "all" | "related" | "none" | null}`. null follows the site again.
- `GET /me`, `GET /users/:id/profile`, and the administrator user list include `public_id`.

## Rich-text comment interaction

Edit mode appends a comment icon at the end of the editor's floating selection toolbar. Readonly mode shows the comment icon alone, without formatting tools. Submitting requires commenter or higher.

The browser selection maps to a Slate range, then to the editor's Yjs relative positions. A text selection can include multiple paragraphs or blocks, with one anchor per selected segment.

In a rich-text code block, select code on one or more lines and use the comment icon or Ctrl/Command+Alt+M. The thread quotes the selected code and follows its relative positions as edits move the range. Choosing the thread or its quote reveals the code, expanding any enclosing folded section.

For [Mermaid charts](../specs/073-mermaid-comments-and-layout/spec.md), the same actions comment on the source in code and split views. Choosing a source thread can open its code pane. To comment on the whole chart, select the image and click the floating comment icon. In reading mode, Shift-click the image to select it directly, or open and close the viewer to reach the same action.

Each unresolved root thread whose original text still exists is its own card. The default mark is a yellow underline. Clicking the text or the card highlights both. Position is measured again on scroll, zoom, and collaboration updates.

If the original text is deleted, the anchor is invalid, or the root comment is deleted or resolved, the card and highlight hide. The database keeps the comment for history and audit. Undoing the deletion can show an unresolved comment again when the anchor is valid.

Full-document comments and selection comments share the rich composer: @ search, image upload, edit, reply, delete, and resolve. The edit version check remains. A failed submit does not clear the input.

Press Enter to send a new comment or reply, or to save an edit. Shift+Enter inserts a line break. Enter confirms the current input method candidate or highlighted @ suggestion first. The send button remains available.

In Web comments and replies, links to documents in the current workspace use the same icon and title as rich-text references. Click to open the linked document in a new tab. When the title is unavailable, the link shows a generic document label. Editing preserves the original address. Other sites remain plain text.

The quote row on a content comment offers previous and next controls in document order. They stop at the first and last open threads. The author with comment access and document managers can resolve the thread from the same row. Whole-document comments keep the resolve action beside the message.

Use the thumbs-up button beside a message to choose a reaction. The first six emoji are shortcuts. Expand the picker for all 30. Click an existing reaction to join it or withdraw your own. Each emoji appears once per message. Groups wrap as units, with up to three names and a +N count for additional people. Long names truncate while the count stays visible. Hover or focus to see the total and scroll through all participants. Signed-in readers can click a name to open that person's profile card without changing their reaction. Anonymous readers see names only. Your own choices are highlighted. Readers can see the groups. The resolved content thread dialog is read-only for reactions. A reaction leaves the comment version, mentions, document likes and content unchanged. Other open sessions refresh through the existing document change event.

Replies use compact spacing while preserving authors, timestamps, and mentions. The delete icon opens a confirmation bubble. Canceling sends no deletion request. After deletion, the entire message disappears, including the author and timestamp. Deleting a reply leaves the other messages in place, including in the resolved list. Deleting a root hides its thread. The whole-document comment count includes only visible messages.

The comment sidebar in all five editors has a **Resolved comments** icon. Its dialog shows resolved root comments with their replies. Authors and managers can mark a thread unresolved; current permissions and comment versions are checked again. Failures retain the list and show an error. Further pages can be loaded; deleted roots are excluded. Reopening a thread with a valid anchor restores its card and marker.

- `POST /resources/:id/comments` takes `{richBody, parentId, anchor?}`. A reply stays in the root comment's thread.
- `PATCH /resources/:id/comments/:commentId` takes `{version, richBody?, deleted?, resolved?}`.
- `POST /assets?purpose=comment_image&resourceId=...&filename=...` uploads bytes, at most 5 MB. The server validates the image and access.

An @ in the document body uses the editor mentions extension. Candidates come from the same scoped lookup. A mention node stores the user UUID, not only the display name.


All five formats have permanent comment anchors; the Slate selection details above describe rich text only. Spreadsheet captures stable row/column IDs through its native comment API, resolves current ranges after structural changes, and validates target existence on the server. See [collaboration](collaboration.md).

Clicking a comment highlights only its associated content in each of the five editors. Opening the sidebar or following a comment link does not restore a previous background. Clicking another comment replaces the highlight; clicking elsewhere, resolving the thread or closing the sidebar clears it. Highlighting is view state and does not write cell styles, shape fills, Yjs updates or permanent anchors. Comment images open in the shared image viewer with zoom, copy and download. See the [0.2.23 verification](verification/editor-comments-2026-10-28.md).

## Notifications

Events include `comment.created`, `comment.mentioned`, `document.mentioned`, `resource.permissions_changed` for a new invitation, `like.added`, `favorite.added`, and ownership transfer.

- The actor is not notified. Someone mentioned in the same comment who is also the owner or the person being replied to receives only the mention, not an extra ordinary comment notification.
- A mention does not grant access. The recipient must be an active user and must be able to read the document when the comment is submitted. Otherwise the notification is skipped.
- A new body mention is detected by the stable mention node id. Mentioning the same user on another new node notifies again. Replaying an old update or editing ordinary text does not.
- Listing notifications checks document permission again. After revocation or deletion, related notifications are hidden and do not count as unread.
- WebSocket sends `notifications.changed` as an invalidation. The client refetches its own list. The body is not broadcast. Offline events are already in the database and are fetched after reconnect.
- `GET /notifications?offset=0` returns `{items, unread, nextOffset}`, 50 items per page, including the actor and document title.
- `POST /notifications/read` takes `{ids:[]}`, at most 100, and updates only the caller's notifications.
- `POST /notifications/read-all` takes `{}` and marks all of the caller's notifications read.

These are in-app notifications. They do not send email, SMS, or a third-party push. A single-instance WebSocket deployment does not add a multi-instance bus by itself. Several replicas use the setup in [horizontal scaling](horizontal-scaling.md).

## Verification

Tests cover public-id conflicts, SSO identifiers, visibility and per-user overrides, public documents that are not related, permission bypass, structured comments, image isolation and commenter upload, notification deduplication, skipping users without access, hiding notifications after revocation, updating only one's own read state, collaboration replay, and a repeated @.

Browser checks use an in-memory document and simulated users. They do not write test comments into a real document. They confirm the toolbar button, the readonly button, rich mentions, yellow highlight in both directions, hiding on resolve, and hiding when the original text is deleted.
