# Validation: Doca AI Assistant V2

**Spec**: [spec.md](spec.md)
**Result**: passed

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

## Not run in this local pass

- No real vendor request or model spend was performed. Provider option translation is tested with deterministic local unit tests.
- Isolated Chrome browser regression was run against a freshly seeded SQLite service with a deterministic mock model. Screenshots are stored under [`artifacts/verification/ai-assistant-v2/screenshots/`](../../artifacts/verification/ai-assistant-v2/screenshots/) and were not submitted.
- This side-panel pass used the same isolated service and stored screenshots under [`artifacts/verification/ai-assistant-v2/side-history/`](../../artifacts/verification/ai-assistant-v2/side-history/). The temporary server and Playwright scripts are not part of the change.
- The prototype under `artifacts/verification/ai-assistant-v2/prototype-v2.html` remains untracked and was not submitted. No real vendor request or model spend was performed. 引用角标到文档的跳转未在本轮执行，因为隔离模拟响应不会生成文档结果卡片。文档侧栏审批和消息划选流程已用模拟模型验证。
- No PostgreSQL or deployment change is relevant because this batch adds no schema or deployment behavior.
- Cursor insertion remains unavailable because the installed editor bridges expose selection/reveal but no public cursor insertion API.
- The three conversation preference switches are deliberately browser-local (`localStorage`) in this batch. They are not presented as cross-device or server-persisted settings because the existing preference API has no compatible contract.
