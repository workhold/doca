# Validation: Doca AI Assistant V2

**Spec**: [spec.md](spec.md)
**Result**: passed

## Option B follow-up (T022–T025, AC-019–AC-023)

The local run used Node 24.22.3, pnpm 11.25.0, Chrome 159.0.8154.113,
in-memory SQLite, synthetic documents and mock model transports. It did
not use vendor credentials or change any deployed site. The final Web
entry was `index-sn6Uk6c8.js`. Playwright passed 49 scenarios with no
skips (50 tests including the parent). Reproduce after `pnpm build` with
`DOCA_QA_OUTPUT=artifacts/verification/ai-assistant-v2/composer-tools-b/round2/browser node --import tsx scripts/qa-ai-assistant-v2-regression.mts`.
Screenshots and geometry reports stay in that ignored output directory.

| Acceptance | Observed result | Local evidence |
| --- | --- | --- |
| AC-019 | The old history shell added 16 px in each dimension. New outer and inner bounds match at 280 × 480 px full screen and 280 × 160.05 px in the sidebar. The outer surface is transparent with zero padding, border, shadow and arrows. | `history-full.png`, `history-sidebar-360.png` and matching JSON |
| AC-019 | With the spreadsheet find bar open after workspace search, its right edge moved from x=1256 to 908. The AI pane begins at 920. Clicking the history trigger at x=929 opens the menu. Welcome gaps measure 10/6/24/12 px. Title and sender centers differ by 0.008 px at 1280 × 800. | `find-360.json`, `history-sidebar-360.png`, `empty-center-1280.json` |
| AC-020 | Search can be disabled directly from the chip. Its state matches More. The skill button has a dedicated removal label. Catalog checks cover all eight locales. | `online-chip.png`, `tools-many-dark.png` |
| AC-021 | The 335 px picker stays within the 360 px sidebar at x=933–1268. Only document keyword reads were made. Separate searches retained both checked entries. Click or Enter inserted the document and sheet without changing the URL. Escape returned focus to Add. | `reference-plus-360-search.png`, `reference-plus-360.png`, `reference-plus-390.json` |
| AC-022 | Full and sidebar tests covered composition, email and URL suppression, Escape, arrow navigation, toggling a skill, and replacing a document token in the middle of a sentence without sending. | `shortcut-skill.png`, `shortcut-document-360.png` |
| AC-023 | Five DeepSeek mock turns returned HTTP 200. Initial and restored Automatic omitted effort at both boundaries. The other turns passed low, high and max. The ordinary compatible profile retained medium. Native OpenAI, Google and Anthropic checks passed. | `deepseek-reasoning.png`, `deepseek-*.json`, `compatible-reasoning.png` |

The focused Vitest run passed 372 tests in 34 files. It includes the
document-only filter, model admission, queued DeepSeek medium handling and
the 400 pause for stale drafts. Type checking and the browser extension,
canvas renderer and Web production builds passed. Vite reported large
chunks. This follow-up changes no database structure or editor SDK.

## Composer tools, option B (AC-012, AC-017, AC-018)

- The prior bundle mounted five left-side buttons in the DOM and hid different sets by width. The workspace now renders two. This supersedes the inline Knowledge and width-dependent overflow behavior recorded below for AC-011 and AC-012.
- The production Web build uses the same Add and More controls from 320 to 1280 CSS pixels. Add opens the file source dialog or a single reference picker. Escape returns focus, outside dismissal closes the picker, and selecting one document inserts one tag. The four full-page shortcuts share selection with More. The 360px document panel omits those shortcuts.
- The local HTTP test checked the outgoing message body with web search turned off and on, a skill-only Enter submission, and a disabled search switch without a configured service. A 390px dark fixture used long names and 24 personal skill rows, including one disabled row. The list and tags scrolled independently and selecting 20 skills disabled only further additions.
- Chrome 159 passed all 38 scenarios in `node --import tsx scripts/qa-ai-assistant-v2-regression.mts` (39 tests including the parent). Reviewed the desktop, 390px, 360px sidebar and dark long-list screenshots. Type checking, the production build, SDD and documentation checks, documentation build and diff checks passed.
- Node 24.22.3 and pnpm 11.25.0 passed 188 focused tests in 20 files. The browser harness uses an isolated SQLite site, synthetic upstream responses and blocked external web requests. Evidence stays under `artifacts/verification/ai-assistant-v2/composer-tools-b/`. No live vendor, physical device or deployment was used.

## Compatible Chat effort (AC-015, AC-016)

- On Node 24.22.3, 468 focused tests in 37 files passed, including the eight localized disabled-effort messages. The full Vitest run passed 4,514 tests with 20 skipped. TypeScript, production build, SDD and documentation checks, documentation build and diff checks passed. The SDD and documentation script suites passed 13 and 6 tests respectively.
- `node --import tsx scripts/qa-ai-assistant-v2-regression.mts` passed all 34 browser scenarios (35 tests including the parent). Reviewed `browser/compatible-setting.png`, `browser/compatible-reasoning.png` and `browser/compatible-disabled-draft.png` from the final bundle.
- The administrator form and API reject unsupported opt-ins. Tests cover creation, bulk input, edit conflicts, changing capabilities, archive and re-add, legacy import and restoration. The member and primary Chat routes return only the permitted effort profile. A stale effort fails with HTTP 400 before a queue entry or provider call.
- Four isolated Chat turns exercised Automatic, Low, Medium and High through the Hub HTTP routes and Mastra. The stored job input and SDK payload matched the selection. The compatible, OpenAI Chat and Azure Chat transports omitted automatic effort and sent each explicit `reasoning_effort` on the wire. The opted-in health probe also omitted the legacy `reasoning: false` field. Native Responses, Anthropic and Google kept their profiles. Unchanged Doubao and Kimi presets retained their prior defaults.
- On SQLite 3.53.4 and isolated PostgreSQL 17.12 and 18.7, the pre-column fixture retained model rows, capability arrays and bindings. Concurrent and repeated startup kept the installed footprint stable, including a later explicit opt-in. An unrelated unknown table blocked the upgrade without partial writes. A missing previously installed column stopped startup.
- Each PostgreSQL run passed 50 tests across `ai-hub-unification-schema`, `schema-reconciliation-ai-hub`, `ai-hub-unified`, `ai-hub-member-selection` and `ai-hub-probe`. One existing SQLite-only check was skipped per run. The Hub and job tables ran on PostgreSQL. The test Mastra memory store used isolated SQLite.
- The built Web app in Chrome 159 exercised the administrator checkbox, verification, binding, the single-surface picker and the four-item flyout. Switching back to Automatic omitted the optional message field. Disabling the setting with a composer open produced a single rejected POST, retained the draft and made no provider request. The existing 4xx scenario also checked reload and multi-tab handling.
- Screenshots, request samples and logs are local under `artifacts/verification/ai-assistant-v2/compatible-reasoning/`. SDK requests used isolated synthetic transports. No live vendor, deployed site, release upgrade or downgrade was exercised.

## Explicit retry after rejection or cancellation (AC-014)

- Reproduced a false completion on the original code. A rejected or stopped job passed its pending tool result to the next model invocation. The model reported a wait without a new card. The Web timeline also showed a waiting prompt beside an already rejected decision.
- In the isolated HTTP tests, an explicit retry preserved the original request and decisions, made a new approval request and wrote nothing before approval. Repeating the request reused the job. Approving the new card produced one operation. A simulated text-only claim failed with `ai_retry_approval_missing` without publishing the claim in history or events. The next explicit retry could still request approval. Separate cases cover changing models, an ordinary retry and access already granted in a different turn.
- With SQLite 3.53.4 the focused Vitest run passed 335 tests in 28 files, including the eight locale messages. On fresh PostgreSQL 17.12 and 18.7 instances, the same nine selected approval, retry and history checks passed on each version. Both instances and their disposable data directories were removed.
- The built Web app passed all 30 Playwright scenarios in Chrome 159 (31 tests including the parent). After rejection, retry showed one new actionable card. Rejecting it left two rejected decisions, zero waiting prompts, zero operations and zero created documents. Checked the viewport captures `retry-approval-pending.png` and `retry-approval.png` under `artifacts/verification/ai-assistant-v2/retry/final/`.
- `pnpm typecheck` and `pnpm build` passed. Verification used local fixtures and simulated model transports. No existing job was rewritten or automatically retried. No live provider or deployed site was used for this change.

## Expanded steps and per-answer copy (AC-013)

- On the previous Web build, 36 expanded steps grew the list to 1310px inside a 574px viewport. Its scroll height and client height were identical. The host selection wrapper interrupted the flex layout, so the outer frame clipped content. Copy was positioned at the far right, and its tooltip remained visible after clicking and moving the pointer away.
- The selection boundary now leaves layout to the existing message scroller. A copy button below each finished answer uses the shared clipboard helper and temporary inline feedback. This follow-up changes no editor, API or persistence behavior.
- Chrome 159 against the local production build and isolated SQLite passed all 29 scenarios in `node --import tsx scripts/qa-ai-assistant-v2-regression.mts` (30 tests including the parent). With 24 recorded steps and nested thinking expanded, wheel input at 768px, Chromium touch swipes at 390px and wheel input in a document sidebar at 1280px reached the answer and returned to the heading without moving the composer. At 1280px, the clipboard contained only the answer. Success feedback cleared with focus retained and no lingering tooltip. Denying clipboard access produced the expected error on keyboard activation.
- The 17-file focused Vitest run passed 192 tests. `pnpm typecheck` and `pnpm build` passed. Screenshots and logs are under `artifacts/verification/ai-assistant-v2/scroll-copy/`. The fixtures use a simulated provider. No physical phone or live preview was used for this follow-up.

## Reference picker follow-up (AC-012)

- The previous Web build mounted two visible search panels from either the attachment menu or compact tools. Both requested discovery policy. Escape left the inline Knowledge picker open when its input had focus.
- On the revised production Web build, Chrome 159 and isolated SQLite passed all 25 scenarios in `scripts/qa-ai-assistant-v2-regression.mts` (26 tests including the parent). The three picker scenarios also passed three consecutive focused runs. They cover 1280 and 390 CSS pixels, one mounted and visible search, menu replacement, visible bounds, trigger access, Escape with focus restoration, outside dismissal and one reference after selection.
- Additional short-window checks at 723×600, 390×600 and 1280×600 observed one panel and one discovery policy request per open. Local screenshots and logs are in `artifacts/verification/ai-assistant-v2/ref-popup/`. The preview tests below predate this Web-only correction.
- The 13-file focused Vitest run passed 178 tests. Type checking and the production build passed.

## Automatic reasoning and delivery recovery (AC-010, AC-011)

- On `20b8e7e2` the picker sent `off` for Automatic. The queue could submit a rejected message three times. An in-memory guard alone failed when a second tab opened the session or the page reloaded.
- `pnpm typecheck` and `pnpm build` passed. The focused Vitest run passed 178 tests in 13 files, including the three supported protocols, disabled local storage, explicit retries, server-error recovery and i18n coverage. The first full-suite run caught a hardcoded question-index label. The drawer now uses the same message key across all eight locales.
- `node --import tsx scripts/qa-ai-assistant-v2-regression.mts` passed 20 scenarios under Chrome 159.0.8154.113 against the production Web build, a loopback Doca server and isolated SQLite. Provider transports were simulated after SDK serialization. No live vendor credentials or paid calls were used.
- AC-010 verified HTTP 200 on initial Automatic, explicit Medium and return to Automatic for OpenAI, Google and Anthropic. Both Automatic requests omitted `reasoning`. Anthropic retained enabled thinking with the existing 1,024-token budget. Medium used 4,096 tokens.
- An injected HTTP 400 left exactly one POST through polling, opening a second tab and reloading the first. The restored queue indicated failure. Manual resend made one more POST with the original ID and text and received HTTP 200. The independent pause flag requires writable browser storage to survive a reload.
- AC-011 verified a single Escape from inside the history popover, focus restored to its trigger and no reopening. At 320, 375, 420 and 454 CSS pixels the overflow menu exposed all three tools. At 455, 480, 540, 640 and 1,280 pixels the inline tools were visible without a second trigger, clipped labels or overlapping click targets.
- The full Vitest run at `4b8701ad` passed 4,470 tests and skipped 20. A subsequent preview check exposed clipping at 455 pixels with a longer model label. The extended fixture reproduced clipping at 455 and 720 pixels, then exercised both sides of the inline-tool breakpoint with a long model name. The model name can truncate while the tool labels and picker chevron stay legible.
- The final Playwright run passed all 22 scenarios including 11 viewport widths (adding 720 and 768 pixels) and a 14-pixel minimum for the picker arrow. Local evidence is under `artifacts/verification/ai-assistant-v2/retest-automatic/` in `final-browser/` and `long-final/`. The screenshots, request summaries and execution logs are excluded from Git.

## Passed

- `pnpm exec vitest run tests/ai-assistant-v2-controls.test.ts tests/ai-assistant-v2-shell.test.ts tests/i18n.test.ts --maxWorkers=1` — 3 files, 35 tests passed after the final shell and toolbar changes.
- `pnpm typecheck` — passed with repository Node 24.22.3 and an 8 GiB heap.
- `pnpm build` — browser extension, canvas renderer and web production build passed. Vite emitted existing large-chunk warnings only.
- `pnpm sdd:check` — passed with 114 pinned change specifications.
- `pnpm docs:check` — passed with 1,421 documents and 8,767 repository links.
- `git diff --check` — passed.

- The current composer and preference pass also passed `pnpm exec vitest run tests/ai-assistant-v2-controls.test.ts tests/ai-conversation-preferences.test.ts --maxWorkers=1` — 2 files, 7 tests passed.
- The isolated Chrome pass used `page.screenshot()` at 1280×800 and manually checked the following states against the V2 prototype.
  - `artifacts/verification/ai-assistant-v2/screenshots/07-model-picker.png` — compact 248px model list with selected state and supported-model tags.
  - `artifacts/verification/ai-assistant-v2/screenshots/08-reasoning-flyout-final.png` — left-opening 124px effort menu with automatic, low, medium and high options.
  - `artifacts/verification/ai-assistant-v2/screenshots/09-approval-popover-fixed.png` — approval policy choices remain separate from the model picker.
  - `artifacts/verification/ai-assistant-v2/screenshots/10-session-drawer-final.png` — three session tabs with no stale top-menu overlay after opening the drawer.
  - `artifacts/verification/ai-assistant-v2/screenshots/11-preferences-final2.png` — three functional conversation preference switches.
  - `artifacts/verification/ai-assistant-v2/screenshots/12-preferences-antd.png` — Ant Design switches render at their natural size and the dialog now hugs its content.
  - `artifacts/verification/ai-assistant-v2/screenshots/13-approval-policy.png` — approval policy popover remains readable and unobstructed after the composer polish.

- Playwright browser regression used an isolated SQLite fixture and `page.screenshot()` on the browser viewport. The current side-panel and empty-state screenshots were manually checked against `artifacts/verification/ai-assistant-v2/prototype-v2.html`.
  - `artifacts/verification/ai-assistant-v2/side-history/01-full-empty-1280x800.png` — the full-page header uses the compact history icon and overflow menu, with no direct new-session or settings buttons. The title and composer centers differ by `0.008px`, four skill pills remain, and the legacy 2x2 prompt cards are absent.
  - `artifacts/verification/ai-assistant-v2/side-history/02-document-side-empty-360x800.png` — the 44px side header has four fixed icon buttons, the empty-state title is one line and centered, and no side prompt cards or skill pills appear.
  - `artifacts/verification/ai-assistant-v2/side-history/03-document-side-history-360x800.png` — the floating navigation card is left-aligned, shows `新建会话`, `置顶` and `最近` groups, and has no inline search field by default. A pin action was exercised in the same run.
- Browser interaction checks also covered skill-tag mounting and removal, the compact `+` tools menu, a local mock response, and the `引用追问` / `复制回答` message-selection toolbar.

## Coverage notes

- #345 coverage verifies an awaiting-approval action remains enabled, becomes disabled only during its own submission and keeps recovery refresh behavior.
- #284 coverage verifies `context_window`, legacy aliases, short new sessions and genuine oversized prompts.
- Reasoning tests cover OpenAI Responses, Anthropic and Google option translation, protocol mismatch, chat-mode rejection and unsupported levels.
- Side-panel tests cover the 360px minimum and 640px maximum bounds.

## Preview and extended protocol checks at `09a09e27` (AC-001, AC-004, AC-005, AC-010)

- The preview offered one direct DeepSeek model without adjustable effort. The picker hid the effort row. A separate local extension of the Chrome 159 and SQLite checks exercised Automatic, Low, Medium, High and a return to Automatic for each of OpenAI, Google and Anthropic. The provider transport was simulated after SDK serialization. All 28 scenarios passed, reported as 29 tests including the parent.
- Three fresh conversations used synthetic data. The official writing skill reached the job as `writing`, and the manual load succeeded. One approved creation completed with one matching document. An independent rejection produced no operation or document. The results persisted across reloads, and the result card reopened the document with its conversation.
- In the multi-step case the requested Markdown title differed from the first line. Editing that line after renaming prompted another rename request. Two approvals and a rejection were recorded independently, and rejection stopped the job. The chronological event log retains the original request alongside its decision. Both synthetic documents were moved to recoverable trash.

## Scope of the earlier isolated runs

- No real vendor request or model spend was performed. Provider option translation is tested with deterministic local unit tests.
- Isolated Chrome browser regression was run against a freshly seeded SQLite service with a deterministic mock model. Screenshots are stored locally under `artifacts/verification/ai-assistant-v2/screenshots/` and were not submitted.
- This side-panel pass used the same isolated service and stored screenshots locally under `artifacts/verification/ai-assistant-v2/side-history/`. The temporary server and Playwright scripts are not part of the change.
- The prototype under `artifacts/verification/ai-assistant-v2/prototype-v2.html` remains untracked and was not submitted. No real vendor request or model spend was performed. 引用角标到文档的跳转未在本轮执行，因为隔离模拟响应不会生成文档结果卡片。文档侧栏审批和消息划选流程已用模拟模型验证。
- No PostgreSQL or deployment change is relevant because this batch adds no schema or deployment behavior.
- Cursor insertion remains unavailable because the installed editor bridges expose selection/reveal but no public cursor insertion API.
- The three conversation preference switches are deliberately browser-local (`localStorage`) in this batch. They are not presented as cross-device or server-persisted settings because the existing preference API has no compatible contract.
