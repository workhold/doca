# Doca development conventions

## Decide editor ownership before editing

Before implementing any editor feature, fix, refactor, interaction or style change,
trace the behavior from the Doca caller through the installed package's public
API to its implementation. Check the current version, README, exports and tests.
State the owning repository for each behavior and the evidence for that choice
in the plan or work update **before editing**. Record it in the spec or light PR.
If ownership is unclear, investigate first. Revisit the decision when scope changes.

- **Editor package** owns behavior that should work the same in a standalone
  editor. This includes its model, commands, selection, undo, input, paste,
  native dialogs, toolbar spacing, typography, layout and format conversion.
- **Doca** owns user identity, authorization, business rules, resource access,
  storage and transport, routing, host chrome and surrounding page layout.
- **Both** is appropriate when the package supplies a reusable capability and
  Doca wires product policy or content through a public contract. List each
  side's responsibility, the API or event between them and checks on both sides.

Reproduce in isolation where possible. If a public capability is missing, design
it in the owning package. Do not duplicate package logic in Doca, reach through
private DOM or CSS selectors, simulate toolbar clicks or patch page globals to
implement package behavior. Do not import host business logic into the package.
For a move, verify existing behavior and compare the same UI states before and
after, including spacing, alignment, focus, shortcuts and narrow layouts. Record
intentional changes and untested paths. This decision does not grant approval for
compatibility changes.

## Specification-driven development

Use the project-wide [SDD workflow](docs/sdd.md) and [module index](docs/sdd-module-index.md)
for new work. Read `.specify/memory/constitution.md` before using the installed
Spec Kit skills in `.agents/skills/speckit-*`. Repository rules and the user's
existing authorization take precedence over upstream templates and generic gates.

- Classify changes before implementation: `full` for database/persisted formats,
  authentication/authorization, collaboration, public SDK/API contracts and
  architectural boundaries; `standard` for other features or observable behavior;
  `light` for bounded fixes, copy, styles, tests or documentation with no such impact.
  A small diff does not reduce the risk level. Record the reason in the PR.
- Full changes use `specs/<number>-<name>/spec.md`, `plan.md`, `tasks.md` and
  `validation.md`; standard changes may keep design, tasks and validation in one
  `spec.md`. Light changes record problem, final behavior and verification in the PR.
  Use acceptance IDs to connect requirements, tasks and verification. Update scope
  before implementing an expanded change; update acceptance with the final behavior.
- Existing contracts in `docs/` remain authoritative for current interfaces. Specs
  record individual changes and link to contracts; update affected contracts in the
  same PR. Distinguish proposed, exported, locally verified and deployed behavior.
  Index existing modules without retrospectively asserting acceptance or rewriting
  historical records. Keep verification claims scoped to their version and run.
- Keep ordinary review checkpoints within the authorized task; do not repeatedly
  ask for permission already given. The compatibility agreement below remains a
  separate prerequisite: a spec, task checkbox or general feature request is not
  approval of a compatibility decision.
- Run `pnpm sdd:check` and the applicable checks. PRs use `.github/PULL_REQUEST_TEMPLATE.md`;
  CI validates the declared level, linked spec and minimum records. Structural checks
  do not approve semantics, compatibility plans or actual execution results.

## Generated verification artifacts

Write generated screenshots, JSON reports, exports and execution logs under
`artifacts/` (verification scripts use `artifacts/verification/<case>/`). This
directory is ignored by Git. Keep reusable test inputs in `tests/fixtures/`,
source assets and configuration in their source directories, and reviewed
verification summaries in `docs/verification/`. Only commit documentation
attachments deliberately needed by published documentation; do not add raw
execution output there. Temporary diagnostic notes, per-run READMEs and
intermediate acceptance baselines also belong under `artifacts/`, even when
written in Markdown. Keep required dependency patches and reusable test scripts
in Git. Do not ignore all JSON, image, Markdown or patch files by extension.

## Compatibility changes require prior agreement

This rule applies to all work in this repository. Before introducing, retaining
as part of a redesign, or changing any forward/backward compatibility behavior,
first present the concrete proposal to the user and obtain explicit agreement.
This includes old/new API or SDK adapters, legacy configuration readers,
missing-field fallbacks for old formats, dual reads/writes, database schema or
persisted JSON compatibility, migrations, and automatic conversion of old data.
A general request to implement a feature does not authorize a compatibility plan.

Read-only investigation may proceed. Before implementation, identify the affected
versions, code paths and stored data; explain whether to reject, retain, convert,
or migrate each old format, along with data preservation, validation and rollback.
Do not silently select an old rule, invent default values for an older protocol,
or preserve an obsolete database shape just to avoid agreeing on the plan.
Do not delete or reset existing data to bypass this requirement. Report existing
compatibility code discovered during an audit; do not remove or migrate it without
an agreed plan. This repository-wide rule also applies to follow-up work and agents.

## Database structure evolution is the project standard

Before changing core tables, columns, indexes, constraints, schema initialization,
or persisted database formats, read and follow `docs/database-schema-evolution.md`
(Chinese: `docs/database-schema-evolution.zh-CN.md`). This is the agreed upgrade
mechanism for future work, not a one-release workaround. Concrete compatibility
decisions, including historical field defaults and data conversion, still require
the prior agreement described above.

- Maintain only the latest target DDL in `createCurrentStructure` and its helpers;
  fresh creation and startup reconciliation must use that same target. Do not
  introduce ordinary per-release SQL migration chains or application-version
  branches to reconstruct old schemas.
- Declare approved new tables/columns in `schemaEvolution`. Automatically apply
  only declared additions and the approved native column alignment supported by
  the reconciler, with explicitly agreed historical semantics. PostgreSQL may
  widen varchar and align defaults/nullability; SQLite may align nullability.
  Validate existing rows before NOT NULL; never backfill old values for an
  attribute change. SQLite default changes still require review. Do not rebuild
  tables or edit system schema to align attributes. Preserve stored data,
  permissions and configured values.
- Type/default/nullability/constraint changes, unique-index validation, renames,
  removals, unknown tables and semantic conversions need an approved preservation,
  validation and recovery plan. Startup must stop before persistent changes when
  any difference requires review; never delete/reset data or bypass the review.
- Keep schema inspection, accepted changes, reinspection and latest-footprint
  recording transactional under the schema lock. A lost previously installed
  field/table is possible data loss, not a new addition to recreate silently.
- Treat `schema_baseline.id` as a compatibility generation. Ordinary additions
  do not bump it; major incompatible changes and existing semantic upgrade gates
  require explicit agreement. Do not claim arbitrary-version upgrades outside
  the supported generation and reviewed structural differences.
- Validate affected old schemas with retained rows on isolated SQLite and
  PostgreSQL 17/18, including defaults, repeated/concurrent startup and rejection
  without partial writes. Release verification must also upgrade data created by
  an actual released old version. Update the upgrade contract and release notes
  when the agreed behavior or verification scope changes.

For Doca plugin loading, SDK exports, business-module extraction, AI usage policies,
or permission-directory contribution work, read `docs/plugin-sdk-contract.md`
and `docs/plugin-development.md` first. The implementation-status table distinguishes
existing exports from proposed APIs. Business plugins are discovered only through
the installation directory and consume public services, not host source paths or
global runtime bridges. Membership and content moderation belong outside the core;
authentication, authorization, security audit and original AI usage facts remain
host-owned. Do not delete persisted user data or silently release resource
restrictions during extraction.

For collaboration, editor SDK integration/upgrades, Yjs persistence, realtime selections or comment anchors, read and apply `skills/doca-collaboration/SKILL.md` and its linked contract before changing code. The same skill may be installed globally as `$doca-collaboration`.

The skill describes target invariants, not proof that a proposed API is implemented. Check the current package README/exports and compatibility before adapting. Keep `docs/collaboration-sdk-contract.md` as the source document and refresh the skill's packaged `references/contract.md` when it changes.

Do not run collaboration editing tests against user documents. Use isolated test databases/documents. Unrelated layout, calendar and visual styling tasks do not need the collaboration skill.

For editor package integration and cross-editor API work, also read `skills/doca-editor-integration/SKILL.md` and its integration reference. It distinguishes verified APIs from proposed capabilities; do not treat the target capability interface as already exported by a package.

For interface languages, locale props, or message catalogs in the host or an editor subpackage, read `skills/doca-i18n/SKILL.md`. `docs/i18n.md` is the source. The same skill may be installed globally as `$doca-i18n`. Dictionary keys are stable English identifiers.
