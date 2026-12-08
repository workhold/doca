# Account and editor dark mode

**Level**: full
**Status**: accepted
**Created**: 2026-12-08
**Decision**: The owner requested dark mode for Doca and its editor packages and explicitly approved the compatibility decision and the name `colorMode` on 2026-12-08. The owner also requested local UI verification and publication to npm, GitHub Releases and Docker Hub, with the existing light appearance preserved.

## Scope

Make dark appearance selectable in personal settings, keep the choice with the account, and apply it to open sessions on Web, desktop and mobile. Theme the workspace, application branding, editor chrome and document content, including read-only and embedded document views. The host starts from Doca 0.3.15. The editor baselines are Slate 0.4.27, Markdown 0.4.6, Sheet 0.2.22, Canvas 0.5.17 and Slides 0.3.0-alpha.6.

Public editor props and a new persisted preference value require full SDD. The scope is appearance. It excludes system theme detection, document format conversion and redesign of the product interface.

## Acceptance

- **AC-001**: A signed-in account can select dark appearance in personal settings. The Web workspace, desktop shell and native mobile app render dark backgrounds, legible controls and visible branding. The existing light and soft options remain available.
- **AC-002**: The same account's open clients apply a confirmed change without a reload. Reconnecting or resuming a session reads the latest saved appearance. Another account's appearance is independent. Concurrent edits follow the existing preference revision check.
- **AC-003**: Slate, Markdown, Sheet, Canvas and Slides expose `colorMode?: "light" | "dark"` at their React entry points. Omission uses the current light appearance. The host supplies the current mode to editable, read-only, embedded and preview instances.
- **AC-004**: Dark documents show light default text and map explicit black text and white backgrounds. Colored text, fills, annotations and grid lines stay distinguishable. Images and authored media keep their original colors. Switching modes preserves document data, export colors and active editor state.

- **AC-005**: Locally check reachable pages and interactive states in dark mode and compare representative light views against the previous release. Publish the validated editor packages to npm, then the integrated host to GitHub and Docker Hub.

## Architecture and contracts

The Web and native clients own the signed-in appearance. Editors consume an explicit presentation prop. See [implementation plan](plan.md), [editor integration](../../docs/editor-integration.md), [desktop client](../../docs/desktop-client.md) and [interface languages](../../docs/i18n.md).

## Compatibility decision

The owner explicitly approved appending `dark` to the existing `user_preferences.theme` value and `/api/v1/me/preferences` contract. Retain existing `light` and `soft` values and the current `light` default for an account without a preferences row. No SQL schema, historical rows, document contents or export formats are converted. Older package callers that omit the prop keep their current light presentation. Verify retained settings and document values on isolated data. Clients that predate this feature do not participate in dark appearance sync. Before rolling back to a version that lacks `dark`, preserve data and explicitly choose an older supported appearance through the dark-capable client for accounts that selected it. There is no automatic downgrade conversion.

## References

[Doca workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md) · [Feishu Docs preference settings](https://www.feishu.cn/hc/en-US/articles/849872303611-modify-preference-settings-in-feishu-docs)
