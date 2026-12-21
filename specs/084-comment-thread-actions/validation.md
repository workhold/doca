# Validation of thread actions and reaction participants

[Specification](spec.md)

**Result**: passed

Local verification on 2026-12-22 used isolated fixtures based on 0.3.32 and [083](../083-comment-presentation/spec.md).

- **AC-001** passed in [rich-text scrolling](../../scripts/qa-rich-comment-scroll.mts) and [five editor views](../../scripts/qa-comments-v2-2026-10-22.mts). Checked navigation, end stops, retained drafts, resolution, restoration and narrow sheets. The five mounted editors produced no content writes during the 61-second idle check.
- **AC-002** and **AC-003** passed in [Chrome](../../scripts/qa-comment-reactions.mts) with the final numeric suffix. Five groups wrapped. A long name truncated while +1 remained visible. A 42-person group showed three names and +39. Scrolling fetched 20, 20 and 2 names. Checked keyboard scrolling, dismissal, read-only viewing, independent replies and joining and withdrawing from a second session.
- **AC-004** passed in [community](../../tests/community.test.ts) and [cloud](../../tests/cloud.test.ts) coverage on SQLite. The community suite also passed on isolated PostgreSQL 17.12 and 18.7. Checks cover equal timestamps, scoped cursors, invalid input, deleted messages, permissions and unchanged versions.
- The targeted Vitest run passed 176 tests across 17 files. The PostgreSQL-only skip was covered by a separate PostgreSQL 18.7 module-boundaries run (13 passed). The browser checks for heading navigation preceded the final suffix adjustment. The reaction fixture ran again afterward.
