# Dark editor, mobile document and AI setup fixes

**Level**: full
**Status**: verified
**Created**: 2026-12-08
**Decision**: Address the six issues reported after Doca 0.3.16. Use Feishu's dark canvas as a reference for the board background, grid, shape layers and controls. Keep the previous release's light styling as the comparison baseline.

## Scope

Improve the dark spreadsheet and canvas renderers, stabilize mobile document entry and align the mobile shell with the account appearance. Repair the AI administrator's connection test and refresh the defaults offered when adding a supplier. Mobile ticket redemption is part of the authentication flow and requires full SDD. This change uses the existing ticket endpoints, validation, expiry, single-use rule and browser session. The approved dark-mode preference and rendering contracts are in [the original specification](../051-dark-mode/spec.md).

## Acceptance

- **AC-001**: Default spreadsheet gridlines are visible in dark mode with legible authored borders and selection. Grid visibility, workbook data and light rendering follow the installed spreadsheet contract.
- **AC-002**: Canvas dark mode distinguishes the board, grid, fills, outlines, text and controls. Light sticky-note colors remain recognizable as paper with dark ink. Ordinary shapes and connectors keep their own contrast. Switching modes retains the drawing, images and original export colors.
- **AC-003**: A successful model test records usage and can apply detected limits without putting `revision` in configuration data. Concurrent administrator edits and real provider errors remain distinct from a successful probe.
- **AC-004**: New AI supplier setup uses verified protocol defaults and current model guidance. An administrator can edit any existing URL or model ID explicitly. The test and live model catalogue use the saved connection.
- **AC-005**: A native document entry redeems a single-use ticket once and reaches the editor without reloading the page. Profile and document-title refreshes keep the active WebView. Authorization and search destinations follow the existing contract.
- **AC-006**: Mobile dark status, navigation and safe-area surfaces follow the account theme. Browser theme bars update with the account preference. Existing light surfaces retain their styling.
- **AC-007**: The presentation keeps its authored colors when played in dark mode. The editing view and presentation controls still follow the account appearance.

## Contracts

[Authentication](../../docs/authentication.md) · [Editor integration](../../docs/editor-integration.md) · [AI boundaries](../../docs/ai-efficiency.md) · [Lark board settings](https://www.larksuite.com/hc/en-US/articles/503513360327-configure-the-basic-settings-for-a-board)
