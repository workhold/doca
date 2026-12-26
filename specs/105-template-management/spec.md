# Template management and native layouts

**Level**: full
**Status**: implemented
**Created**: 2026-12-26
**Decision**: Full review covers all localized editable payloads. No new contract or persistence changes. Group the existing system list in the browser by the presence of a source link. No inference about prior submissions. No deployment in this run. Keep the v2 pack, installed UUIDs and update rules from [104](../104-template-locales/spec.md).

## Scope

Doca owns the admin shell, controls, list, stored preview image generation and localized messages. The toolbar shown in the report belongs to TemplateUpdates outside TemplateSurface. The template repository owns editable content, using native elements supported by Slate 0.4.44, Markdown 0.4.10, Sheet 0.2.25, Canvas 0.5.26 and Slides 0.3.0-alpha.9. TemplateSurface uses RichTextEditor, CollaborativeMarkdownEditor, SpreadsheetEditor, CanvasEditor and PresentationWorkspace. No changes to SDK behavior, model, toolbar or collaboration. See [installation](../../docs/creation-resources.md) and [languages](../../docs/i18n.md).

## Acceptance

- **AC-001**: Align language, check, update and upload controls at desktop widths and keep them usable on narrow layouts.
- **AC-002**: Make self-authored drafts and published review copies easy to find, preserve review records, search and pagination, and separate library workflows.
- **AC-003**: Improve previews and all five editable template formats in eight languages. Keep permanent IDs, increment edited editions, verify native rendering, upgrade and draft safety.
