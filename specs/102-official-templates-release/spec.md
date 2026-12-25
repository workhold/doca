# Official templates and Doca 0.3.38

**Level**: full
**Status**: accepted
**Created**: 2026-12-25
**Decision**: Publish the five editor changes, integrate their registry artifacts, publish Doca and document an independent official pack. This delivery includes public SDK surfaces, database additions and deployment.

## Scope

Release [099](../099-editor-boundaries/spec.md), [100](../100-office-table-paste/spec.md) and [101](../101-template-library/spec.md). Add the workhold/doca-templates repository and release instructions. No background fetching, new APIs or additional database changes.

## Acceptance

- **AC-001**: Build the five editor packages, publish to npm and use exact registry pins without local overrides. Verify the installed code and the integrated host.
- **AC-002**: Supply self-contained examples for all five native formats, reproducible pack generation and contribution instructions. Verify import, publication and document creation in an isolated Doca instance.
- **AC-003**: Document admin setup, updates and recovery. Verify a released-data upgrade, prepare GitHub and Docker Hub releases and check the published artifacts.

## Architecture and contracts

[Integration](../../docs/editor-integration.md) maps host callers to SDK entry points. Slate owns inline offsets and headless text operations, Sheet owns clipboard routing and comment geometry, Canvas owns scene commands, Markdown owns state and scrolling, Slides owns model validation and shortcuts. See 099 and 100 for implementation evidence and paired tests. Doca owns ACL, storage, import and review through [template-library](../../docs/creation-resources.md). The external repository owns example content and pack assembly only.

## Compatibility decision

Use the separately approved empty tables and retention decision in 101. Verify retained rows on SQLite and PostgreSQL 17/18. Keep the prior host paths for historical anchors, clipboard rejection and Canvas gallery fields outside this release's redesign scope. No new compatibility policy or data conversion. Preserve post-upgrade writes before downgrade review.
