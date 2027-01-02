# Database upgrade contract

**English** · [简体中文](database-schema-evolution.zh-CN.md) · [繁體中文](database-schema-evolution.zh-Hant.md) · [日本語](database-schema-evolution.ja.md) · [Français](database-schema-evolution.fr.md) · [한국어](database-schema-evolution.ko.md) · [Español](database-schema-evolution.es.md) · [Русский](database-schema-evolution.ru.md)

## Doca AI Hub

The approved DDL and `schemaEvolution` add four empty tables in the current generation on SQLite and PostgreSQL 17/18. `ai_hub_catalog` stores catalog metadata and an optional reference to encrypted `ai_hub_credentials`. Each `ai_hub_slots` row records a revision and a nullable model reference. Startup leaves existing AI settings, vendor keys, search indexes and usage records untouched. It neither imports keys nor selects models. A missing previously installed table stops startup. Back up databases, files, search indexes and the credential master key before updating all hosts and Web together. Preserve later writes separately before restoring the matching backup and application version.

`ai_hub_embedding_rebuilds` records leases, model fingerprints, physical index names, swap task IDs and verification results. Only one unresolved operation can hold `active_key` = `system`. Completed operations release the key by setting it to NULL. Upgrading the schema does not start a rebuild or convert v2 vectors. If a swap outcome is uncertain, keep both indexes and use database keyword search until ownership is verified. Never repeat an unconfirmed swap. A failed schema update rolls back in the same transaction.

In the current compatibility generation, the target DDL and `schemaEvolution.newColumns` add `ai_hub_models.verified_capabilities_json` as nullable text with no default. Startup preserves the `capabilities_json` array and all existing rows. Only an enabled model (`enabled = 1`) with a `NULL` verification column inherits all its declared capabilities. Each added capability requires its own test. New and reimported models start disabled with `[]`. Adding an archived model again under the same connection and upstream ID reuses its record, updates metadata, increments its revision and resets verification to `[]` with `enabled = 0`. The unique index on `(connection_id, upstream_model)` stays in place. Loss of an installed column stops startup for review. Upgrade Web and all hosts together. Older hosts cannot enforce per-capability verification.

**Pending release.** The current DDL and `schemaEvolution.newColumns` add `ai_hub_models.reasoning_enabled` as a nullable integer with no default in the current compatibility generation. Existing `NULL` values and model settings without `reasoning` mean off. Startup does not backfill rows. New, imported and re-added models start with the switch off. Omitting `reasoning` from a `PATCH` keeps its current value. Losing a previously installed column stops startup for review.

Administrators can enable reasoning effort per `openai_compatible` Chat model after checking upstream support. Automatic leaves effort unspecified. Low, Medium and High request an explicit level. With the switch off, existing provider-specific rules still apply. The switch is independent of the six capability tests and changes no credentials or grants.

Before upgrading, resolve pending messages, back up the database, files, indexes, configuration and original credential master key, then update Web and all servers together. Failed reconciliation rolls back. Before downgrading, preserve subsequent writes separately and restore the matching backup and application version.

## Opt-in search answers after 0.3.39

The current DDL and `schemaEvolution` add `search_settings.rag_query_enabled` as a non-null integer with default 0 on SQLite and PostgreSQL. New and existing sites start with answers off, including sites with retrieval enabled. The existing `rerank_model_id` and the optional AI model flag `rerank` require explicit selection. The upgrade preserves grants, credentials and model settings without rewriting previous records. Missing previously installed columns stop startup. Back up the database, files and credential master key before upgrading the host and Web together. A failed reconciliation rolls back. Preserve later writes separately before restoring a matched backup. The schema generation stays unchanged.

## Versioned template packs after 0.3.38

Approved for this generation in the current DDL and `schemaEvolution`. Both new tables start empty. `template_sources` maps one source UUID to one system template with edition and last imported content digest. An explicit first association inserts only a mapping with edition zero and a null digest. First replacement requires confirmation. `template_checks` stores official manifest and check state. No backfill, automatic matching or changes to existing rows. Loss of installed tables requires review.

This generation also approves nullable `template_sources.locale` (varchar(16), no default) in the current DDL and `schemaEvolution`. Keep existing NULLs and the old `official` check row. Resolve known UUIDs from published manifests on read. Leave unknown languages unset. Imports and manual links supply an explicit language. Store checks under separate `official:<locale>` keys. A missing previously installed column stops startup for review. See [language verification](../specs/104-template-locales/validation.md).

Back up databases and files, stop old writers and upgrade Web and servers together. Only v2 imports are accepted. The v1.0.0 download remains for Doca 0.3.38. Failed reconciliation rolls back. Preserve all subsequent writes and review recovery separately before downgrade. See [verification](../specs/103-template-sync/validation.md).

## Local template library

The approved change after 0.3.37 adds empty local_templates and template_reviews tables and their indexes using createCurrentStructure and schemaEvolution in the current generation. Preserve document_templates and all existing rows without migration or runtime access. Back up database and file storage before coordinated upgrade. Startup failure rolls back. Preserve later writes and review recovery separately before downgrade. See [validation scope](../specs/101-template-library/validation.md).

## History sampling after 0.3.36

Current DDL and `schemaEvolution` add `settings.history_sampling` and `settings.history_revision`, both initially zero for new and upgraded sites in this generation. Existing rows have NULL `document_versions.sampling_revision` and remain permanently exempt. First installation queues excess history above 20. Loss of installed fields requires review. Preserve v1 files, indexes and recovery metadata. Revalidate outstanding ten-point reservations. Single-point reservations use batch v2 with the same v1 file format.

Back up SQL and file storage, stop old hosts and workers and upgrade all instances together. Failed reconciliation rolls back. Stop workers and preserve later writes for separate downgrade review. Older hosts cannot enforce this policy. See [validation](../specs/098-history-sampling/validation.md).

## Resource retention after 0.3.36

The approved addition in the current generation is a nullable ISO timestamp `resources.purged_at` in current DDL and `schemaEvolution`. Existing active and trashed rows start with NULL. Preserve `deleted_at`, `delete_batch`, content, grants and files. Do not convert rows or recreate data already erased by older versions. A missing previously installed column requires review.

Back up the database and storage. Stop all old writers and upgrade all hosts and Web together. Startup failures roll back. Preserve the column, subsequent writes and files for separate recovery review before downgrade. See [verification](../specs/097-resource-retention/validation.md).

## Comment reactions

The approved change adds one empty `comment_reactions` table through current DDL and `schemaEvolution` within the 0.3.31 compatibility generation. Existing comments start without reactions. Stored bodies, anchors, versions, permissions and resource reactions remain unchanged. No backfill or conversion runs. The key is comment, authenticated user and emoji. Soft deletion retains rows. Removing a resource from trash also retains these reactions.

Back up first and upgrade all servers and Web together. Failed startup rolls back. Preserve later writes for separate recovery review before downgrading. See [validation](../specs/082-comment-reactions/validation.md) and [0.3.32 release notes](releases/0.3.32.md).

The desktop feature adds empty `desktop_auth_flows` and `desktop_sessions` tables through current DDL and `schemaEvolution`, without changing the compatibility generation or converting browser/mobile sessions. The remote-only desktop client preserves earlier trial `local-v1` data without opening or migrating it. See [desktop client](desktop-client.md) and [feature validation](../specs/006-desktop-client/validation.md). Application downgrade after desktop credentials have been issued requires a separately agreed preservation and authorization plan.

## QR sign-in scan marker (0.3.6)

The approved addition is `qr_logins.scanned_at`, a nullable ISO timestamp in the current schema generation. It is installed through `createCurrentStructure` and `schemaEvolution`. A preexisting row has no recorded scan timestamp. Its code, polling-key hash, expiry and confirmed account stay as stored. After confirmation, the server consumes the challenge and writes the browser session in a single transaction.

Back up the database and upgrade Web and all server instances together. Startup reconciliation uses the existing lock and rolls back on failure. After upgrading, preserve later writes before reviewing recovery to the prior application. [Compatibility decision and verification](../specs/038-mobile-document-experience/spec.md)

The approved user-group addition retains this contract and compatibility generation: seven empty group/membership/invitation/ACL tables plus an independent directory policy explicitly initialized to joined groups only (`system/member/revision=1`). User overrides start empty. Historical personal/link grants, invitations, public settings and user directory policies remain unchanged, without conversion or per-member grant materialization. Installed configuration rows are not silently recreated. Update all servers and Web together; downgrade needs separate preservation/recovery review. See [group rules](user-groups.md), [release notes](releases/0.2.28.md) and [SQLite/PostgreSQL 17/18 verification](verification/user-groups-2026-10-30.md).

This is Doca's project-wide contract for future core database changes. Development and review must follow it; it is not limited to the shared-folder release. Read it before changing tables, fields, indexes, constraints, initialization or persisted data formats. [AGENTS.md](../AGENTS.md) requires the concrete compatibility plan to be agreed before implementation, including the meaning of historical defaults, data preservation, validation and recovery. The reconciliation mechanism below is already agreed; each new business compatibility decision still needs its own agreement.

## Search fallback and deprecated embedding state

The current generation preserves existing rows in `search_embedding_task` and `search_embedding_models`. Both are deprecated. Phase 2 stops all search runtime reads and writes to these tables. It keeps AI provider configuration and credentials intact. An administrator selects an existing embedding model again to build host-provided vectors. Upgrade Web and server together. Restore the matching pre-upgrade database, file volumes, credential master key and application version together for rollback. New fields in `knowledge_chunks` and `search_settings` are nullable except for `search_settings.rag_enabled`, which defaults to `0` for existing and new settings.

The schema transaction also installs the derived search index and `search_fts_pending`. SQLite requires FTS5 and checks the virtual table, its five shadow tables and the source triggers. PostgreSQL checks the generated vectors, primary keys, GIN indexes and triggers in the active schema. Ordinary edits queue individual identities. A full rebuild reads canonical resources, document states, files and ready extracts only on installation or during explicit maintenance.

Changing a knowledge book binding queues the affected resource and its direct attachments. SQLite refreshes all matching rows in the assigned rowid range and preserves other identities. PostgreSQL workers claim up to 128 keys with a single locking delete and process only the returned rows. A standalone refresh commits available work before waiting for outstanding claims. An explicit rebuild locks the queue before clearing the index, so schedule it when writers can tolerate a wait.

Back up the database and file volumes before upgrading. Plan for the initial indexing time under the schema lock. Missing or malformed installed objects stop startup and roll back the transaction. Preserve business data and review recovery on an isolated copy. After restoring the declared structure, rebuild the derived index from canonical data and verify search and access before restarting. Keep the current compatibility generation. Upgrade the host and Web together and preserve subsequent writes for any separately reviewed rollback.

## One current target structure

The latest DDL in `packages/db/src/create-schema.ts` and its structure helpers is the only target structure. Fresh creation and upgrade inspection use `createCurrentStructure`; there is no sequence of per-release SQL migrations for ordinary additive changes.

Keep the corresponding Kysely types in `packages/db/src/schema.ts` consistent with this DDL. `schemaEvolution` is the allowlist of reviewed table/column additions within the supported compatibility generation, not a collection of historical SQL scripts. Adding a declaration does not make a type change or a data conversion safe. Do not remove declarations needed by a still-supported old structure without agreeing on the resulting support change.

`schema_baseline.id` identifies a compatibility generation, not every release. The current generation is `doca-2026-10-12-book-payload-storage-v1`. The approved [knowledge-book schema alignment](knowledge-book-payload-storage-plan.md) lets 0.1.24 startup align released `doca-2026-10-09-history-storage-v1` databases through the ordinary current-DDL reconciler, then record the target generation in the same transaction. All existing business rows, including old SQL book outcomes and publication pointers, remain untouched. There is no automatic body conversion, cleanup or legacy runtime reader; leftover old outcomes require manual handling. The generation records the installed target structure and does not establish readability of old JSON. Existing optional offline byte-exact maintenance remains available before startup when those outcomes must be preserved in the native object format. Existing explicit history and interrupted-conversion gates remain.

The goal is to upgrade directly from a supported older structure to the current target without replaying intervening release scripts. A matching generation alone is insufficient: structural and semantic differences must also meet the agreed policy. This does not promise upgrades from every historical or manually modified database. A major incompatible change may introduce a new generation only after agreement on rejection, any explicit conversion, preservation and recovery.

## Startup reconciliation

Startup acquires a database/schema lock and compares the installed structure with a reference built from current DDL. Inspection covers columns, types, defaults, primary/foreign/unique/check constraints and indexes. PostgreSQL uses session-local temporary reference tables; SQLite uses a separate in-memory database. Neither reference uses user documents.

Column nullability is checked through `pg_attribute.attnotnull` on PostgreSQL. PostgreSQL 18 additionally records table-column `NOT NULL` constraints in `pg_constraint`; these duplicate entries are excluded from the table-constraint comparison. This allows approved required-column additions without treating their new `NOT NULL` entries as unrelated constraint changes. With the approved column-alignment policy, existing nullability can be aligned using native ALTER COLUMN after validating existing rows; primary/key/check constraint changes still require review. See the PostgreSQL [18](https://www.postgresql.org/docs/18/catalog-pg-constraint.html) and [17](https://www.postgresql.org/docs/17/catalog-pg-constraint.html) catalogs.

`schemaEvolution` declares reviewed new tables and fields. Nullable additions and required fields with literal historical defaults can be added automatically when explicitly declared. New ordinary indexes can also be created. A default expresses a historical business decision; it must never be invented by the reconciler. Required new fields without such defaults, unsupported type/default/constraint changes, unique-index validation, removals and unknown objects produce a concrete `SchemaReviewRequired` plan before any persistent change is applied. There is no automatic deletion or reset.

| Difference | Startup behavior |
| --- | --- |
| Empty database | Create the current structure and initial system rows. |
| Reviewed missing table | Create the table and its declared indexes; no historical backfill is inferred. |
| Reviewed nullable column, or required column with an approved literal default | Add the column; existing rows receive the agreed historical value. |
| Missing ordinary non-unique index on an existing table | Create the index and recheck the structure. |
| PostgreSQL varchar length increases, or an existing default/nullability differs | Align using native ALTER COLUMN; retain all old values and validate no NULL before tightening. |
| SQLite nullability differs | Align with native ALTER COLUMN on the bundled SQLite 3.53.4; validate old rows first. No table replacement or foreign-key disabling. |
| SQLite default differs; type conversion/length reduction; primary/foreign/unique/check constraint or index definition differs | Report a review plan and stop before persistent changes. |
| Required column has no approved historical value; new unique index on an existing table; rename or removal; unknown table; persisted business semantics change | Require a separately approved preservation/conversion plan; do not silently apply a destructive or semantic upgrade. |

For existing rows, explain what a new field means and how its value preserves prior business behavior. New-record defaults and historical-row defaults can differ. Permission, sharing, credential and resource restrictions must not be silently released by filling an older row with a convenient value. A rename must be reviewed as data preservation, not disguised as dropping and recreating a field.

Structural comparison cannot detect a changed JSON format or business meaning when the SQL structure stays identical. Developers must still review those compatibility decisions and implement the agreed validation/conversion or generation gate. A clean structural comparison is not evidence of semantic compatibility.

The latest installed table/column footprint replaces `schema_baseline.structure_json` after successful reconciliation. A previously installed table or field going missing is reported as possible data loss, even if its original introduction was automatic. Plugin business tables live in a [shared business database separate from core](plugin-database-isolation.md). Host storage format 3 replaces released 0.1.25 format 2; active old installations are rejected before persistent changes and must be normally uninstalled on the previous host, then reinstalled without private-data migration. Core DDL and compatibility generation are unchanged. Remaining old `plugin_<56 hex characters>` tables are review-required unknown tables: startup preserves them and stops before structural changes. Complete normal uninstall on the previous host before upgrading; there is no automatic deletion or data migration. Plugin business data versions still use their own public storage contract.

All accepted changes and footprint recording are transactional and rechecked before commit. A failed operation rolls back the whole attempt. Repeating startup preserves data and configured values. Review-required differences need a separately approved data-preservation/conversion plan; startup does not offer a destructive bypass.

The whole plan is classified before any persistent DDL is applied. If one difference requires review, none of the otherwise automatic changes are applied in that attempt. PostgreSQL takes fresh catalog reads after obtaining the schema lock so concurrent hosts see the preceding committed upgrade. An invalid recorded footprint also stops startup.

## Approved native column alignment (0.2.10)

The owner approved PostgreSQL widening of the same varchar type and synchronization of current-DDL defaults and nullability. SQLite only synchronizes nullability through native ALTER COLUMN. Its unsupported default changes stop startup; there is no table rebuild, writable_schema edit, value backfill or automatic downgrade. Future changes to historical business semantics still require agreement before changing the current DDL. The core policy explicitly enables alignment; strict inspection and the existing offline book-storage conversion gates retain their own policies.

Every difference is classified before persistent DDL. PostgreSQL locks affected tables before checking old rows; SQLite uses the existing write/schema transaction. A NULL that prevents NOT NULL, an unsupported difference, unknown SQLite trigger/view, or failed reinspection rejects the entire attempt, including otherwise approved additions/indexes. All accepted attributes and footprint recording commit together. Existing defaults never rewrite old rows, and dropping NOT NULL does not change a primary/foreign/unique/check constraint. Collation, identity and generated-column attributes are not authorized for automatic changes.

The PostgreSQL current target for assets.purpose is varchar(32), enough for the existing 18-character ai_image_candidate value; SQLite keeps its varchar(16) declaration, whose length it does not enforce. Fresh creation and temporary PostgreSQL reference catalogs use the same engine-specific current DDL. Startup can now widen released PostgreSQL varchar(16) without deleting/truncating rows; any larger installed width that would require shrinking is rejected. The compatibility generation remains unchanged.

Verification creates isolated databases using released 0.2.9 source commit 655e7ecf71274417d2cf5f352f9151612c702859, preserving all 131 original table hashes on SQLite and PostgreSQL 17/18. PostgreSQL catalog differences are limited to purpose length 16→32; SQLite is unchanged. Separate regressions cover native nullability/default behavior, parent/child rows, unchanged SQLite root pages/rowids, repeated/concurrent execution, NULL/type/shrink/unknown-object rejection and transaction rollback. See the [release evidence](verification/ui-image-ark-plan-2026-10-23.md). Back up before deployment and keep every host on the same release; no automatic downgrade or mixed-version guarantee is introduced.

## Required development and release workflow

1. Identify affected old versions, schema generation, code paths, stored rows and persisted formats. Explain which differences are retained, added, rejected or explicitly converted, including historical values, validation and recovery; obtain agreement under the repository compatibility rule.
2. Update the latest DDL and matching types. Declare only approved supported additions in `schemaEvolution`. Route semantic conversion through its separately approved mechanism; ordinary upgrades must continue to use the shared target and reconciler.
3. Add or adjust isolated regression fixtures for affected old structures containing representative existing rows. Verify retained values, new defaults, empty new tables where applicable, repeated/concurrent startup, and unchanged data/structure when review or validation prevents upgrading. Check that previously installed fields cannot be recreated silently after loss.
4. Run SQLite reconciliation regression and the PostgreSQL 17/18 matrix. `.github/workflows/database-upgrade.yml` runs the PostgreSQL schema and folder cases; new business changes must add their own relevant cases. A SQLite pass alone does not establish PostgreSQL compatibility, and reversing the latest schema alone does not establish an actual released-version upgrade.
5. Before release, create an isolated old database using the affected released version and upgrade it with the release candidate. Check retained business data and the affected feature after upgrade and restart. Record the tested versions, database engines and material limits in release verification and upgrade notes.

Use synthetic accounts and isolated test databases/documents. `tests/database.ts` creates and cleans an isolated PostgreSQL schema for each fixture. Never run destructive fixtures or collaboration editing checks against user data. Read the applicable collaboration/plugin contracts when a change enters those areas.

The contract and its Chinese version must stay aligned with the implementation. New automatic behavior, support changes and semantic exceptions must be agreed, implemented, documented and validated together. A document describing a future capability is not proof that the reconciler supports it.

## Approved site Logo addition (0.2.24)

The owner approved putting system branding in `settings`. The nullable `settings.site_logo` text column is declared in the current DDL and `schemaEvolution`, within the existing compatibility generation. Both fresh and historical rows use `NULL` to mean the current default icon; all existing site settings, revisions, content, permissions and configured values are retained. No `account_settings` record or historical JSON conversion is introduced. Configured values use strict `{version:1,png:<base64>}` records containing a validated PNG of at most 256 pixels per side. Unknown versions, extra fields and corrupt images are preserved and rejected, including attempted overwrites or reset through the normal API. Only an authorized administrator's explicit upload or reset changes a recognized value, using the shared site-settings revision and atomic security audit.

The current old-generation structure from released 0.2.23 is verified on isolated SQLite and PostgreSQL 17/18, including all 131 existing table hashes, historical NULL, retained configured images, repeated/concurrent startup, review rejection without partial additions, and detection of a subsequently lost installed column. See [the Logo verification](verification/site-logo-2026-10-28.md). Server and Web must update together. Previous binaries' existing structural review rejects the new column: application downgrade is not automatic. Preserve the column, database, file volumes, original configuration and later writes for a separately reviewed recovery; do not drop the column or restore an old backup over later data to bypass review. The earlier proposal to put branding in `account_settings` was not implemented.

## Example: shared-folder additions

The previously released folder link structure lacks `max_members`, `expires_at` and `revision`. Their historical values are respectively `NULL` (unlimited), `NULL` (no expiration), and `1`. Existing tokens, enabled states, roles, timestamps and folder memberships remain unchanged. New links explicitly start at one member in application code. New `file_folder_link_members` and `file_folder_invitations` tables start empty. Historical member provenance and invitation facts are not inferred or backfilled.

## Approved MCP services addition

The unused old MCP runtime is retired as approved by the owner. Four new empty tables (`mcp_user_settings`, `mcp_services`, `mcp_contexts`, `mcp_tool_calls`) are declared by current DDL and `schemaEvolution`, without changing `doca-2026-10-12-book-payload-storage-v1`. No existing rows receive inferred grants or credentials. A missing personal settings row means MCP is disabled. The inert `ai_mcp_keys` table and rows are preserved, with no runtime reads or token conversion; old credentials are rejected. All existing content, permissions and configuration remain intact.

The [MCP acceptance record](verification/mcp-2026-10-20/README.md) upgrades actual released 0.2.4 data on SQLite and PostgreSQL 17/18, retains hashes for 120 original tables, and verifies empty additions, repeated/concurrent startup and rejection without partial writes. Back up before deployment and update server/Web together. Older binaries do not enforce the new token/grant contract; preserve new records and agree a recovery plan before application downgrade. No table removal, automatic conversion or downgrade adapter is introduced.

## Deployment and recovery

The approved [knowledge-book batch checkpoint addition](knowledge-book-generation-performance.md) adds `knowledge_book_batch_checkpoints` empty through current DDL and `schemaEvolution`, within `doca-2026-10-12-book-payload-storage-v1`. Existing node/run/release rows, reference constraints, v1 formats, permissions and publication pointers are unchanged; no old results are inferred or backfilled. The separate private checkpoint v1 format is strictly validated. The [verification record](verification/knowledge-book-checkpoints-2026-10-19/README.md) covers actual released 0.2.3 data on SQLite and PostgreSQL 17/18, retained rows/body bytes, repeated/concurrent startup and rejection without partial writes. Upgrade all executors and garbage collectors together; older binaries cannot protect new checkpoint references. Existing checkpoints block offline body-storage rollback until a separate preservation plan is approved.

Back up the database before deploying. Update every host instance before enabling new folder sharing restrictions: older code does not enforce the new limit or consent flow, so mixed-version operation is not supported. No compatibility-generation bump or offline migration command is needed for this reviewed additive change.

Preserve the database/file volumes, deployment identity and original `DOCA_CREDENTIAL_MASTER_KEY`. A structurally compatible additive upgrade does not by itself establish safe mixed-version operation or application downgrade; assess those against the affected business behavior.

For a failed startup upgrade, the transaction retains the original structure and data. After a successful deployment, returning to old application behavior needs a separately reviewed recovery plan: restoring a pre-upgrade backup also loses later writes, and old hosts cannot enforce new restrictions. Preserve any new records before such a rollback. Do not delete the database to resolve a review-required difference.

Verification uses isolated SQLite files and PostgreSQL 17/18 schemas: prior structure with existing rows, empty new tables, nullable and required/defaulted fields, repeated/concurrent startup, changed defaults/nullability, preserved plugin data, and rejection of lost installed fields. Release 0.1.22 also starts the actual 0.1.20 image against PostgreSQL 18 before upgrading with the new image. Folder tests cover notifications/tickets, consent, live permissions, expiration and concurrent link admission.


## Approved browser assistant addition

The first release adds seven empty tables through current DDL and `schemaEvolution`, without changing `doca-2026-10-12-book-payload-storage-v1`: `browser_clipper_profiles`, `browser_clipper_connections`, `browser_clipper_activations`, `browser_clipper_receipts`, `browser_clipper_assistant_sessions`, `browser_clipper_web_sessions`, and `browser_clipper_login_codes`. All original document, permission and configuration rows remain.

Before launch, the owner explicitly approved replacing v1 activation packages / 180-day tokens with website-session-bound authentication. Old v1 configuration, activation and tokens are rejected without conversion. The initial five tables, old credential columns/records, capture profiles, receipts and conversations are preserved; old activation records are inert. The two new tables start empty and receive no inferred grants. Existing mobile, MCP and business-plugin authentication remain separate.

Public site configuration is strict version 2. A 60-second code with a SHA-256 verifier challenge exchanges for 10-minute access, bound to the exact website session and installation connection. Logout and session revocation invalidate access; connection revocation additionally blocks automatic reauthorization until explicitly restored. Browser-origin job IDs separate cancellation from ordinary website jobs in the same conversation. Committed documents and images are never erased by logout, credential rotation or revocation.

The [login acceptance record](verification/browser-clipper-login-2026-10-21/README.md) upgrades actual released 0.2.6 fixtures on SQLite / PostgreSQL 17/18: hashes of 124 original tables retained, seven empty additions, repeated/concurrent startup. Separate fixtures retain prelaunch v1 rows while adding empty session/code tables, reject v1 access, and reject review-required differences without partial writes. Update server, Web and extension together after backing up databases, file volumes and the credential master key. Downgrade needs a separately approved preservation and authorization plan; old binaries could otherwise restore old credential handling. No old-authentication adapter, automatic conversion, table removal or data reset is introduced.

## Approved independent MCP executions (2026-11-01)

The owner approved making `ai_jobs.session_id`, `ai_jobs.model_id` and `mcp_contexts.session_id` nullable using native attribute alignment, and adding the empty `ai_task_resources` ledger through current DDL and `schemaEvolution`. Existing values are not backfilled or converted. The compatibility generation is unchanged. New MCP tasks have no conversation/model association; actual provider calls retain their own usage facts. Historical MCP conversations remain stored but are excluded from chat entry points and never resumed or converted. Files, grants, operation receipts and security audit remain intact. SDK 0.2.0 and AI services v2 require coordinated host/Web/plugin updates, with no old-interface adapter or automatic downgrade. Back up before upgrade and retain later writes for separately reviewed recovery. See [contract](mcp.md#execution-history-and-upgrade) and [SQLite/PostgreSQL 17/18 verification](verification/mcp-execution-decoupling-2026-11-01.md).
