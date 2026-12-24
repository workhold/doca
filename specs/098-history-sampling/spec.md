# Opt-in history sampling

**Level**: full
**Status**: verified
**Created**: 2026-12-24
**Decision**: The maintainer approved the proposed retention and upgrade behavior on 2026-12-24. This changes durable settings, snapshot retention and administrator API behavior.

## Scope

Starting from Doca 0.3.36, keep the latest 20 business snapshots in SQL and archive each older point by default. Retain the existing opt-in ratio. Exclude changes to checkpoint cadence, editor protocols, authorization for history, and operation replay.

## Acceptance

- **AC-001**: Default to lossless archives. Preserve every snapshot ID, timestamp, author, checkpoint, recovery metadata and existing history operations across tiers and formats.
- **AC-002**: Only sample ten eligible older points from the current enabled revision, keeping the newest. Never sample earlier points on enable or re-enable. Recheck before deletion, including interrupted uploads and overlapping workers.
- **AC-003**: Only active administrators can read or change the system policy. Reject stale writes, audit actual transitions, and confirm irreversible enablement in all Web locales.
- **AC-004**: Upgrade retained rows safely on SQLite and PostgreSQL 17/18, including unqueued backlog, concurrent/repeated startup, rejected drift and lost fields. Preserve existing archive and recovery formats.

## Compatibility decision

The maintainer explicitly accepted default off on fresh installations and upgrades of the current generation. Add disabled settings with revision zero and a nullable sampling revision on live snapshots. NULL protects existing rows. Preserve archived v1 bytes and indexes. Re-evaluate outstanding v1 reservations against current eligibility. Never infer missing recovery metadata or reconstruct discarded points. Stop all old workers, back up SQL and file storage and deploy together. Failed reconciliation rolls back. Preserve later writes and stop workers for separate downgrade review. Old workers cannot enforce the policy.

See [plan](plan.md), [tasks](tasks.md), [validation](validation.md), [storage](../../docs/storage.md) and [schema evolution](../../docs/database-schema-evolution.md).
