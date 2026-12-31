# Validation: Doca AI Assistant V2

**Spec**: [spec.md](spec.md)
**Result**: partial

## Passed

- `pnpm exec vitest run tests/ai-mastra-issues.test.ts tests/ai-context-budget.test.ts tests/ai-assistant-v2-controls.test.ts tests/ai-message-selection.test.ts tests/ai-side-open.test.ts --maxWorkers=1` — 5 files, 22 tests passed.
- `pnpm typecheck` — passed with repository Node 24.22.3 and an 8 GiB heap.
- `pnpm build` — browser extension, canvas renderer and web production build passed. Vite emitted existing large-chunk warnings only.
- `git diff --check` — passed.

## Coverage notes

- #345 coverage verifies an awaiting-approval action remains enabled, becomes disabled only during its own submission and keeps recovery refresh behavior.
- #284 coverage verifies `context_window`, legacy aliases, short new sessions and genuine oversized prompts.
- Reasoning tests cover OpenAI Responses, Anthropic and Google option translation, protocol mismatch, chat-mode rejection and unsupported levels.
- Side-panel tests cover the 360px minimum and 640px maximum bounds.

## Not run in this local pass

- No real vendor request or model spend was performed. Provider option translation is tested with deterministic local unit tests.
- No browser/device screenshot run was performed in this worktree. The local prototype under `artifacts/verification/ai-assistant-v2/prototype-v2.html` remains untracked and was not submitted.
- No PostgreSQL or deployment change is relevant because this batch adds no schema or deployment behavior.
- Cursor insertion remains unavailable because the installed editor bridges expose selection/reveal but no public cursor insertion API.
