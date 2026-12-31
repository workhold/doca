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

- Playwright browser regression used the isolated SQLite fixture and `page.screenshot()` on the browser viewport. The six required screenshots were regenerated after the final build and manually checked against `artifacts/verification/ai-assistant-v2/prototype-v2.html`.
  - `01-full-empty-dark.png` and `02-full-empty-light.png` — centered welcome, composer and four skill pills.
  - `03-history-and-drawer.png` — separated history popover and session drawer with visible shadow and border.
  - `04-reasoning-slider.png` — protocol label, canvas energy strip and continuous slider.
  - `05-doc-side-approval.png` — document side panel with inline approval card and single `+` composer menu entry.
  - `06-narrow-viewport.png` — navigation collapsed and the side composer remains within the narrow viewport.
- Browser interaction checks also covered skill-tag mounting and removal, the compact `+` tools menu, a local mock response, and the `引用追问` / `复制回答` message-selection toolbar.

## Coverage notes

- #345 coverage verifies an awaiting-approval action remains enabled, becomes disabled only during its own submission and keeps recovery refresh behavior.
- #284 coverage verifies `context_window`, legacy aliases, short new sessions and genuine oversized prompts.
- Reasoning tests cover OpenAI Responses, Anthropic and Google option translation, protocol mismatch, chat-mode rejection and unsupported levels.
- Side-panel tests cover the 360px minimum and 640px maximum bounds.

## Not run in this local pass

- No real vendor request or model spend was performed. Provider option translation is tested with deterministic local unit tests.
- Isolated Chrome browser regression was run against a freshly seeded SQLite service with a deterministic mock model. Screenshots are stored under [`artifacts/verification/ai-assistant-v2/screenshots/`](../../artifacts/verification/ai-assistant-v2/screenshots/) and were not submitted.
- The prototype under `artifacts/verification/ai-assistant-v2/prototype-v2.html` remains untracked and was not submitted. No real vendor request or model spend was performed. 引用角标到文档的跳转未在本轮执行，因为隔离模拟响应不会生成文档结果卡片。文档侧栏审批和消息划选流程已用模拟模型验证。
- No PostgreSQL or deployment change is relevant because this batch adds no schema or deployment behavior.
- Cursor insertion remains unavailable because the installed editor bridges expose selection/reveal but no public cursor insertion API.
