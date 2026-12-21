# Quick reactions and keyboard submission for document comments

**Level**: full

**Status**: verified

**Created**: 2026-12-21

**Decision**: Implement [discussion 279](https://github.com/workhold/doca/discussions/279) and [discussion 277](https://github.com/workhold/doca/discussions/277) in the host. This changes persistent data and the comments API.

## Scope

On the 0.3.31 baseline, whole-document and anchored threads share CommentMessage and CommentComposer. Let people acknowledge one specific message without posting a text reply. Apply the keyboard behavior to creating, replying and editing. Editor packages, anchors, document reactions, notifications and comment body formats stay unchanged.

## Acceptance

- **AC-001**: Enter submits a nonempty draft once, Shift+Enter inserts a newline, and IME confirmation and @ selection do not submit. Failed sends preserve the draft. The manual send button remains reachable at the bottom of the narrow document view with the floating assistant enabled. Hints match in all eight locales.
- **AC-002**: Whole-document and content comments and individual replies offer quick emoji selection. Group reactions by emoji, distinguish the caller’s choices, allow joining and withdrawing, and retain summaries across reload, pagination and target navigation.
- **AC-003**: Only authenticated commenters or higher may change their own reactions on live messages in the specified resource. Replays are idempotent. Hide reactions for deleted messages. Preserve text, anchors, versions and document content. Trashing a document keeps reactions until the existing authorized permanent purge removes its comments and reactions.
- **AC-004**: Upgrade an isolated previous structure with retained rows to an empty reaction table in the same generation. Check repeated and concurrent startup, loss detection and rejection without partial writes on SQLite and PostgreSQL 17/18.

## Compatibility decision

On 2026-12-21 the requester explicitly approved the proposed 0.3.31-generation upgrade in this task. Add an empty comment_reactions table through current DDL and schemaEvolution, unique by message, user and emoji. Old comments have no reactions. Keep all existing rows, permissions, anchors, versions and document likes without backfill or conversion. Add summaries to comment reads and a separate write route. Back up first and update Web and servers together. Failed startup rolls back. Preserve new data for separately reviewed recovery before any downgrade. No old-client adapter.

## Architecture and contracts

[Plan](plan.md) · [Tasks](tasks.md) · [Validation](validation.md) · [Comments](../../docs/comments-and-community.md) · [Database upgrade](../../docs/database-schema-evolution.md)
