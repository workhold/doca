# Feature Specification: Feishu migration plugin on official Doca

**Level**: standard
**Status**: verified
**Created**: 2026-12-18
**Decision**: User requested an isolated branch based on official Doca with only the Feishu migration plugin, excluding Wenyuan IAM and other business customizations, and asked to prepare it to run on official Doca for a possible upstream contribution. User explicitly approved plugin ID `doca.feishu-migrate`, package name `@smartdoca/feishu-migrate`, and leaving old `wandro.feishu-migrate` data untouched without automatic migration. Target baseline: official `main` at `a7816449b497457985f2c24721dafbde197db474` (Doca 0.3.25).

## Scope

Bring the current Feishu migration plugin into the official Doca repository as an independent integration. Preserve its migration workflows and plugin-owned data identity while adapting it to the public interfaces and limits of the target host.

Included behavior: Feishu Wiki/docx and standalone spreadsheet discovery and migration; supported media and historical comments; embedded spreadsheet conversion; managed credentials; resumable jobs, checkpoints and retry; permission checks; spreadsheet read-back verification; legacy embedded-sheet repair; and the existing administrator/library UI.

Excluded: Wenyuan IAM integration, Wenyuan host/core changes, Mattermost, Compose/deployment customization, prototype mockups, and any external push, issue, Discussion or pull request.

The target host's initial import limit is 768 KiB and its import route body limit is 4 MiB. The plugin must report host-limit failures without suggesting Wenyuan-only environment variables or changing the host limits. Large documents remain subject to the official host's import limits; this work does not split one source document into multiple Doca documents.

## User Scenarios & Testing

### User Story 1 (Priority: P1)

An administrator or authorized knowledge-library manager installs the plugin on the official host and migrates Feishu content through the plugin UI.

1. Given official Doca 0.3.25 and Plugin SDK 0.2.0, when the plugin is built, installed and started, then its routes and UI load using public host services without Wenyuan-specific host code.
2. Given an authorized Feishu source and a writable target library, when a migration runs, then the plugin retains its existing supported conversion, checkpoint, retry, permission and verification behavior.
3. Given imported content exceeds the official host's size or structure limit, when the import is rejected, then the task reports an actionable Doca-limit error and does not claim success or retry an ambiguous write blindly.

## Acceptance

- **AC-001**: The plugin typechecks and builds against the official SDK 0.2.0 with `sdkRange: "^0.2.0"`; it imports only public SDK exports and documented host HTTP routes.
- **AC-002**: Existing plugin features and tests are carried into the isolated branch under plugin ID `doca.feishu-migrate` and package name `@smartdoca/feishu-migrate`; `doca.dataVersion` remains `3`. Old `wandro.feishu-migrate` storage is preserved and isolated, with no data conversion or schema migration.
- **AC-003**: Import preflight and UI messages match official Doca's 768 KiB initial-content limit and 4 MiB request-body limit; no Wenyuan-only host setting is recommended.
- **AC-004**: The branch contains official Doca source plus the Feishu plugin, contribution documentation and plugin-specific verification wiring only; it contains no Wenyuan IAM, Mattermost, Compose configuration or prototype mockups.
- **AC-005**: Plugin checks run through repository CI and are recorded with exact commands and outcomes in this specification.

## Architecture and contracts

The plugin uses `@smartdoca/plugin-sdk` 0.2.0 exports from `plugin-sdk`, host-managed plugin SQL and credentials, and authenticated Doca HTTP routes. The official host route `GET /resources/:id/content` is optional for verification; a 404 continues to fall back to version read-back. No host API, SDK export, IAM behavior, core table or host schema is changed.

The plugin README documents supported source types, setup, permissions, limits, build, tests and known gaps in English and Simplified Chinese. Repository SDD records and a CI check make the package independently reviewable.

## Compatibility decision

Target host/SDK: official Doca 0.3.25 / Plugin SDK 0.2.0. Set the manifest range to `^0.2.0` after verifying the imported exports and running typecheck against this source. The plugin ID changes from `wandro.feishu-migrate` to `doca.feishu-migrate`; the package name changes from `@wandro/feishu-migrate` to `@smartdoca/feishu-migrate`. Existing data, credentials and archive records under the old ID are retained but are not read by the new identity. `doca.dataVersion` remains `3` and the plugin schema is unchanged. No stored data is converted, reset or deleted; no migration or downgrade path is introduced. This explicit identity decision was confirmed by the user. Verify the schema declaration and SDK behavior before calling the candidate compatible.

## Design

Use the current Feishu plugin source snapshot, including its uncommitted plugin-local fixes and tests, but omit generated output, `node_modules`, prototype imagery/HTML and unrelated Wenyuan files. Replace Wenyuan-specific host limit assumptions and user-facing product wording. Declare the plugin's workspace build dependencies, add root check scripts and a focused CI job, and keep the public plugin identity/data version stable for stored-state continuity.

## Tasks

- [x] T001 Add the plugin source and current plugin-local tests to `integrations/feishu-migrate/`, excluding generated and prototype files (AC-002, AC-004).
- [x] T002 Adapt SDK range, official import/request limits, and Doca-facing messages and documentation (AC-001, AC-003).
- [x] T003 Declare workspace dependencies and add plugin-specific root scripts and CI checks (AC-001, AC-005).
- [x] T004 Verify plugin schema/data identity and run typecheck, tests, build, isolated official-host startup smoke, and repository SDD/document checks (AC-001–AC-005).
- [x] T005 Audit the branch diff and repository contents for excluded Wenyuan IAM/business/deployment files and private fixture data (AC-004).

## Validation

**Result**: passed

Verified locally on 2026-12-18 against official Doca 0.3.25 / Plugin SDK 0.2.0.

- **AC-001** — `pnpm typecheck` and isolated official-host startup smokes passed; the built plugin loaded and served authenticated routes and Web assets through both directory import and ZIP upload/restart restoration.
- **AC-002** — All 250 plugin tests passed; the host smoke confirmed plugin ID `doca.feishu-migrate` and data version `3`. No host schema or plugin data migration was added.
- **AC-003** — Import-limit configuration and pipeline tests passed with the official 768 KiB / 4 MiB limits and updated over-limit messages.
- **AC-004** — Branch/source audit confirmed only official Doca plus the Feishu plugin contribution files; no IAM, Mattermost, Compose, prototypes or private workbook data were added.
- **AC-005** — Root scripts and the focused integration workflow are present; `pnpm sdd:check`, `pnpm docs:check` and `git diff --check` passed.

- `pnpm install --frozen-lockfile --ignore-scripts` — passed; workspace lockfile is current.
- `pnpm check:feishu-migrate` — passed. Plugin typecheck passed; 47 test files and 250 tests passed; Web syntax check and `dist/server.js` build passed; isolated official-host smoke passed (2 tests). The tests cover offline directory import and the complete ZIP upload path, then restart a temporary SQLite host and confirm plugin routes, Web assets, running version, and the `doca.feishu-migrate` storage namespace with data version `3`.
- `pnpm typecheck` — passed for the official repository, including both host smoke tests.
- `pnpm sdd:check` — passed for 68 specifications.
- `pnpm docs:check` — passed for 1,169 repository documents and 8,123 links.
- `git diff --check` — passed. Scope audit found no Wenyuan IAM, Mattermost, Compose, prototype or user-specific workbook data in the contribution files. The only remaining old-ID text documents the preserved, isolated legacy namespace.

The smoke test uses a temporary local host and synthetic account; it does not verify Feishu tenant permissions, a live Feishu migration, PostgreSQL, or a production deployment. Content above the official initial-import limit remains rejected by design.

## References

[Doca SDD workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md) · [Plugin SDK contract](../../docs/plugin-sdk-contract.md) · [Plugin development](../../docs/plugin-development.md)
