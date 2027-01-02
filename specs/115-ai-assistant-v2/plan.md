**Spec**: [spec.md](spec.md)

# Implementation plan

1. Preserve the existing AIChat data flow and use `AIContext` rather than adding an alternate session store.
2. Split new header, popover, drawer, depth picker and message-selection helpers into host feature files where this reduces risk. Keep Ant Design and existing `ai.css` conventions.
3. Add optional fields to `/api/v1/ai/options` only after tracing `availableModels` and the current provider protocol metadata. Old clients ignore these fields.
4. Reuse `useAIBridge`, `AIReferenceTag`, `AIReferencePreview`, and `doca.ai` selection actions. Do not access editor private DOM or package internals.
5. Keep cursor position implicit. A visible insertion action will only appear when an existing public bridge exposes a supported insertion operation.
6. Validate with isolated unit tests, the existing approval and context tests, typecheck, web build and browser screenshots at light, dark and narrow widths.
7. Keep Automatic local to the picker. Check outgoing Web messages and the serialized SDK options against three simulated providers. Recheck rejected queue entries inside the delivery lock, preserving uncertain network recovery and manual resend.
8. In Chromium, check Escape with focus inside the history overlay and test the actual horizontal bounds of composer controls at the 455px breakpoint.
9. Doca owns the composer popovers. Use a single active entry for the attachment menu, inline Knowledge and compact tools. Keep the existing workspace SearchPanel and sender reference insertion contract. Verify both widths in Chromium without touching document editor internals.
10. Doca owns the message selection wrapper, task timeline and reply actions. Keep the existing Ant Design X Bubble.List scroll container. Replace the copy tooltip that persists after clicking with inline feedback using the host clipboard helper. Exercise expanded history with wheel and touch input and check the per-reply clipboard action in a local browser.
11. Doca owns the retry chain, tool authorization and delivery. The user approved isolating expired approval context for a new explicit retry. Reuse real operation receipts, input snapshots and paid-attempt limits. Keep same-job approval resumption and decision keys scoped to the job. Do not rewrite stored history, checkpoints or usage. Verify with an isolated rejected creation, a fresh request, an unsupported model claim and an actual approval. Reverting code preserves the records but would restore the stale-context bug.
12. Doca owns the administrator model flag, eligibility, validated request and SDK transport. Keep the historical catalog read-only. Check actual outbound Chat Completions bodies, native protocol isolation and the Web popover under the installed Ant Design version. Verify the additive column on all supported database engines.
13. For AC-017, replace the responsive tool variants in steps 8 and 9 with two host-owned popovers in AIChat. Keep the existing SearchPanel, workspace permissions, sender and skill IDs. Verify focus, emitted requests and layout in full-page and sidebar modes. Editor APIs, persistence and provider contracts stay unchanged.
