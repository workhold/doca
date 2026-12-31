**Spec**: [spec.md](spec.md)

# Implementation plan

1. Preserve the existing AIChat data flow and use `AIContext` rather than adding an alternate session store.
2. Split new header, popover, drawer, depth picker and message-selection helpers into host feature files where this reduces risk. Keep Ant Design and existing `ai.css` conventions.
3. Add optional fields to `/api/v1/ai/options` only after tracing `availableModels` and the current provider protocol metadata. Old clients ignore these fields.
4. Reuse `useAIBridge`, `AIReferenceTag`, `AIReferencePreview`, and `doca.ai` selection actions. Do not access editor private DOM or package internals.
5. Keep cursor position implicit. A visible insertion action will only appear when an existing public bridge exposes a supported insertion operation.
6. Validate with isolated unit tests, the existing approval and context tests, typecheck, web build and browser screenshots at light, dark and narrow widths.
