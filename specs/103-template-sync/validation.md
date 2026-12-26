# Local verification on 2026-12-26

**Spec**: [Versioned template updates](spec.md)
**Result**: partial

## AC-001 and AC-003

Published [v2.0.0](https://github.com/workhold/doca-templates/releases/tag/v2.0.0) from 1f42421. The branch and tag checks passed. Compared the downloaded manifest, JSON and checksum to local bytes and verified SHA-256. The real server followed GitHub asset redirects, installed five drafts, skipped all five on offline retry, and reported no pending editions. Published each type and created documents as an isolated member. Checked snapshots before and after withdrawal, including a spreadsheet formula. Only the pack was released. Doca changes remain local.

## AC-002 and AC-004

The released 0.3.38 source and frozen install seeded isolated stores with a published system template, a retired template, active and trashed content. Compared 144 prior non-baseline tables, checked the two empty additions and exercised repeated and concurrent reconciliation on SQLite 3.53.4, PostgreSQL 17.11 and 18.6. Unrecognized structures and missing installed tables stop startup. Each disposable PostgreSQL run passed 16 tests across five files.

HTTP tests exercise administrative access, invalid packages, unsafe redirect rejection, bounded checks, corrupt downloads, stale confirmation, manual mapping, same-title independence, state preservation and cross-channel updates. A simulated older check timestamp triggered a manifest refresh. No six-hour wall-clock soak. In Chrome, associated one old template, cancelled the first download confirmation, then approved the next. One item updated, four drafts were added, a repeated offline import skipped five and the exported Markdown entry matched its source.

## AC-005

Ran `node --import tsx scripts/qa-template-authoring.mts` against the production Web build with isolated SQLite. Opened, saved and reopened all five formats in Chrome. Created new rich text and Markdown entries using their actual bold controls, checked serialized marks or delimiters and reopened both. Inspected the Markdown editor at 720 px. A synthetic immediate click after rapid selection once saved unformatted rich text. The repeatable check allows the selection update to settle before clicking. Instant selection timing remains unverified. No physical device or live collaborative session was used. Template data is local until save and uploaded assets remain unsupported.

## Checks and limits

Typecheck, build, documentation and SDD checks passed. Vite warned about large chunks. The first full run passed 3887 tests with 11 skipped and 11 failures. The PDF renderer environment was missing, two image tests timed out and a new type-mismatch test ran while the route was changing. Reran all affected files plus template and locale checks with the existing WeasyPrint environment, two workers and 60-second default timeout. All 169 tests across those nine files passed. The full suite was not repeated after these targeted checks. Raw evidence is under artifacts/verification/template-sync and artifacts/verification/template-authoring.
