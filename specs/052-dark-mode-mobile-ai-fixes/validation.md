# Dark editor, mobile document and AI setup validation

**Spec**: [Dark editor, mobile document and AI setup fixes](spec.md)
**Result**: passed

These results cover local isolated fixtures. Release verification is tracked against the published Doca tag and images.

| Acceptance | Evidence | Result |
| --- | --- | --- |
| AC-001 | Sheet 0.2.24 source tests passed with one pre-existing skip. Inspected the default grid, explicit black border, selection, sheet labels and mobile sheet rendering. The light sheet screenshot matched 0.3.16 pixel for pixel. | Passed |
| AC-002 | Canvas 0.5.20 built and passed 30 model tests. Inspected the dark board, floating controls, a bright note with dark ink, a dark note with light ink, blue shape and connector on desktop and narrow embedded canvas. Stored fixture bytes and the light canvas screenshot matched. | Passed |
| AC-003 | An isolated DeepSeek-shaped upstream reproduced the `revision` error on 0.3.16. The fixed route recorded usage, updated discovered limits, retained a concurrent save and surfaced an upstream error. | Passed |
| AC-004 | Verified first-party endpoint guidance against live vendor documentation. Connection test and model catalog exercised with a simulated upstream. No real provider credentials or metered inference were used. | Passed locally |
| AC-005 | The compact WebView probe observed two document loads on 0.3.16 and one on the candidate. The search target survived redemption. Android foregrounding kept the editor open without another ticket. The named iOS and Android simulators opened the five fixture formats through native document routes. | Passed |
| AC-006 | Captured system areas, dark/light switching and live WebView updates without new ticket or navigation requests across both simulators. Verified the dark browser theme color. | Passed locally |
| AC-007 | Slides alpha.8 passed 207 tests with three optional integration tests skipped. Browser playback displayed white authored paper and black authored text, then returned to dark editing. | Passed |

The Playwright audit exercised 62 dark desktop and mobile scenes with zero script errors and zero visible text issues reported by the contrast checker. Six of seven light samples matched 0.3.16 pixel for pixel. The slide editor sample differed by one pixel out of 1,260,000 near the floating action. The audit used two account sessions to confirm synchronization and compared persisted document data before and after toggling. Feishu reference inspection covered rich text, a spreadsheet template, a board and slideshow preview in the user's Chrome session. No Feishu content was changed.

Run `pnpm exec tsx scripts/qa-dark-mode.mts` after building the Web app. Set `DOCA_APPEARANCE_QA_BASELINE_DIR` to a verified 0.3.16 Web build for the light comparison. Raw reports, screenshots and simulator logs are kept under `artifacts/verification/dark-mode-followup/`.

## Doca 0.3.17 release verification

The production build used the public Sheet 0.2.24, Canvas 0.5.20 and Slides 0.3.0-alpha.8 archives. Each archive matched its tested package byte for byte. The installed production build passed the 62-scene audit. The mobile simulators opened the embedded workbench with one navigation and one ticket redemption each. Switching between dark and light kept the current screen and restored the original Android light navigation area.

The Linux AMD64 and ARM64 archives, signed Android installer and Apple Silicon iOS simulator archive are attached to the [GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.17). The [Docker Hub version](https://hub.docker.com/r/smartdoca/doca/tags?name=0.3.17) serves both accepted Linux image manifests from the release tag. CI and the local registry check verified both digests.
