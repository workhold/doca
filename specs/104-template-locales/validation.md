# Local and release verification on 2026-12-26

**Spec**: [Language-specific libraries](spec.md)
**Result**: passed

## AC-001 and AC-002

[Template sources](https://github.com/workhold/doca-templates/tree/8f2cf6a/templates) contain five native templates per language and 40 distinct UUIDs. The simplified Chinese JSON kept its prior bytes and UUIDs. Published [eight independent releases](https://github.com/workhold/doca-templates/releases) tagged `zh-v2.1.0`, `en-v2.1.0`, `zh-Hant-v2.1.0`, `ja-v2.1.0`, `fr-v2.1.0`, `ko-v2.1.0`, `es-v2.1.0` and `ru-v2.1.0`. Verified all 24 downloaded assets against local builds before publishing [the language indexes](https://github.com/workhold/doca-templates/tree/b2fac76/releases). GitHub checks passed. The old v1.0.0 release remains available for Doca 0.3.38. Only the template repository was published.

On an isolated Chrome session using the production Web build, verified the Chinese default and eight options. Downloaded English and Japanese, imported simplified Chinese offline and switched back to English through the installed languages. Checked the selected tag and layout at 1440 and 720 pixels. No physical devices tested.

## AC-002 and AC-003

A transient HTTP 503 from raw.githubusercontent.com prompted a bounded retry using the GitHub contents API for the same index. Exercised retry, fixed hosts, tag and hash rejection, stale checks, and separate check state in tests. Simulated elapsed time instead of a six-hour soak.

Downloaded all eight releases through the real server on one isolated SQLite site. Each added five drafts, and the corresponding offline JSON skipped five equal editions. Verified the native content on read, published all 40, then created a document from each and checked a saved snapshot including spreadsheet formulas. Locally increased all five English editions, rejected the pack under Japanese, then applied it under English. The other 35 joined template and source records remained identical and all 40 retained publication. No synthetic update was published.

## AC-004

Reconciled data seeded with released Doca 0.3.38 on isolated SQLite 3.53.4, PostgreSQL 17.11 and 18.6. Checked 144 pre-existing non-baseline tables and two empty additions across repeated and concurrent startup. A separate pre-language v2 fixture retained a published row, a mapping with NULL language and its old official check record. Tested rejection of unknown structures and loss of the installed language column.

The SQLite and localization run passed 68 tests in six files. Each PostgreSQL run passed 18 tests in five files. Type checking, production build, documentation checks and SDD checks passed. Vite reported a large chunk warning. Local logs and browser captures are under `artifacts/verification/template-locales/`. No production database or Doca release was changed.

## AC-005

Release preparation follows the local verification above. Track final publication separately through the release pull request and workflow runs.

Updated server, desktop, Compose and eight language editions of the release notes. The five editor registry pins pass the source check. Built the 0.3.39 Web app and deployment bundle, verified both local deployment checksums, and repeated the Chrome authoring test for all five formats and the multilingual installation test. The generated release and image jobs run after tagging, so this pre-tag record covers local verification only.
