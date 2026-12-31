# Validation: Doca AI Assistant V2

**Spec**: [spec.md](spec.md)
**Result**: partial

## Passed

- `pnpm exec vitest run tests/ai-assistant-v2-shell.test.ts tests/ai-assistant-v2-controls.test.ts tests/ai-message-selection.test.ts tests/ai-mastra-issues.test.ts tests/ai-context-budget.test.ts tests/ai-side-open.test.ts --maxWorkers=1` — 6 files, 26 tests passed.
- `pnpm typecheck` — passed with repository Node 24.22.3 and an 8 GiB heap.
- `pnpm build` — browser extension, canvas renderer and web production build passed. Vite emitted existing large-chunk warnings only.
- `pnpm sdd:check` — passed with 114 pinned change specifications.
- `pnpm docs:check` — passed with 1,421 documents and 8,766 repository links.
- `git diff --check` — passed.

## Coverage notes

- #345 coverage verifies an awaiting-approval action remains enabled, becomes disabled only during its own submission and keeps recovery refresh behavior.
- #284 coverage verifies `context_window`, legacy aliases, short new sessions and genuine oversized prompts.
- Reasoning tests cover OpenAI Responses, Anthropic and Google option translation, protocol mismatch, chat-mode rejection and unsupported levels.
- Side-panel tests cover the 360px minimum and 640px maximum bounds.

## Not run in this local pass

- No real vendor request or model spend was performed. Provider option translation is tested with deterministic local unit tests.
- Isolated Chrome browser regression was run against the local service with a copied SQLite database. Light and dark full-page empty states, the four recommendation cards, the recent-session popover, the session details drawer, and the dark-mode switch were checked. Screenshots are stored under [`artifacts/verification/ai-assistant-v2/screenshots/`](../../artifacts/verification/ai-assistant-v2/screenshots/) and were not submitted.
- The prototype under `artifacts/verification/ai-assistant-v2/prototype-v2.html` remains untracked and was not submitted. The document-side approval state, a real model conversation, and a 390px viewport screenshot were not available in this isolated pass.
- No PostgreSQL or deployment change is relevant because this batch adds no schema or deployment behavior.
- Cursor insertion remains unavailable because the installed editor bridges expose selection/reveal but no public cursor insertion API.
