# Plan for [Office shortcuts](spec.md)

Scope a capture listener and short-lived feedback to each mounted editor. Finish native drafts before displaying the live status. For offline sheet, canvas and slide edits, distinguish a pending local write from a completed local save. Follow the host's [save state](../../docs/collaboration-sdk-contract.md) and [editor integration](../../docs/editor-integration.md). Sheet 0.2.24 exposes the Univer runtime and its standalone save method rejects collaborative use.

Track the rich editor document in its existing Yjs undo manager so a shared text created by the first composed update is already in scope. Leave origin filtering, ACK, restoration and persistence intact. Do not intercept undo globally. Use editor commands and scoped keyboard listeners, with localized help in the document menu. Wait for the sheet find provider to register at the Univer Steady stage. Cancel a deferred request on intervening input, focus loss, session or permission changes. Validate with synthetic content and an isolated database.

Share one rich snapshot controller per account and mounted resource. Use the existing versions endpoint. Show a temporary status in the header in place of the last edit label and keep the recovery UI. Check Cmd and Ctrl paths with isolated documents and simulated delays. No editor patch from #285 is included.

## Compatibility decision

No change to stored data, editor dependencies, SDK, API, permissions, collaboration protocol or compatibility behavior.
