# Group invitation performance plan

[Specification](spec.md)

On 0.3.33, groupChanged traverses granted subtrees and queues two projections per resource even before consent. With SQLite, a 25-job knowledge batch can run synchronously through promise continuations. Each similarity comparison segments the same source again and successive jobs compare many of the same 300 candidates.

- AC-001. Extract the group event and audit writes in packages/core/src/modules/groups/service.ts. Invitation-only paths call these inside the existing transaction. Preserve optimistic group revisions.
- AC-002. Keep the full invalidation path for real membership changes, including link joins. Leave checks, job leases and transaction boundaries intact.
- AC-003. Reuse source terms and bound candidate term reuse to a single batch, keyed by exact text. Check reader overlap on each comparison. Yield during long scans and between jobs. Verify with isolated SQLite, deterministic regression checks and an HTTP timing probe.

No data conversion or new persistence is involved. Revert the scoped source change to restore the previous scheduling behavior. Keep raw output under artifacts/verification/group-invite/.
