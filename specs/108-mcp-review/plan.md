# MCP document review implementation plan

**Spec**: [MCP review](spec.md)
**Date**: 2026-12-27

## Technical context

Extend the six existing MCP entry points in apps/server/src/services/ai/mcp-runtime.ts using strict tool schemas and one public ID catalog. Use Doca 0.3.39 with the locked TypeScript, Fastify, Kysely, React and Vitest versions. No new storage.

## Decisions and boundaries

- AC-001, AC-006. Reserve IDs, validate selected grants and dependencies in mcp-access and mcp-management. Share the action list with Web. Keep the management catalog separate from effective grants. No side effects from toggling a draft. Check all, custom lists, personal and delegated contexts, schema access and forged direct calls.
- AC-002, AC-003. Reuse resource list and library directory. Add bounded projections in core interactions for comment_list, comment_thread and notification_list. Apply ACL before returning results. Test hidden roots, cross-resource replies, mentions, inaccessible nodes, filtered pages and cursors.
- AC-004, AC-005. Run new commands inside a guarded transaction with live principal and job checks. Reuse comment and updateComment plus a thread state stamp. Use current rich body format. Test root changes, new replies, version conflicts, duplicates, and mark read isolation.
- AC-006, AC-007. Exercise settings presets in Web, classify DSH actions, verify using an isolated service with test actors and clients, then check the translated contracts and regressions.

## Validation and recovery

Follow [tasks](tasks.md) and record [validation](validation.md). Isolated SQLite and PostgreSQL where available, no user data. Use artifacts/verification/mcp-review for local evidence. Disable affected services and review recovery as specified before any downgrade.

## Authorization and release review

The management catalog includes the ten host tools. A service only sees them in a selected list. Editing a service invalidates contexts even across instances through its revision. The company preview uses the administrator's current catalog and cannot reproduce other users' private skills. Existing all services can keep their behavior without a settings edit.

Check installed extensions and selected grants for conflicting IDs before rollout, including grants left behind by removed third-party plugins. The baseline host has none of these IDs. An active same-name contribution blocks the combined catalog. If a site ever used one of these IDs for another purpose, stop the rollout and review those services with their owners. Do not reinterpret the earlier grant, rewrite stored data or convert services to all. Upgrade all nodes before offering new grants. No live site was inspected.

## Transaction boundary

A write rechecks the current service, principal, request, job and resource permissions on every transaction attempt. The root version and thread stamp protect distinct changes. The stamp covers reply edits and deletions as well as inserts. Persist completion and audit with the business write. Publish room and notification invalidations only afterwards. Cancellation before the write rolls the transaction back. Cancellation during the broadcast cannot mark a committed comment as interrupted. A lost response still requires readback before retrying.
