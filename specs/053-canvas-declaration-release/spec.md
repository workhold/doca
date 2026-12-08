# Canvas declaration package integration

**Level**: standard
**Status**: accepted
**Created**: 2026-12-09
**Decision**: Include the published Canvas declaration fix and the approved eight-language README refresh with the dark editor, mobile and AI fixes in Doca 0.3.18. Doca 0.3.17 was already tagged and released when the additional changes were requested.

## Scope

Integrate Canvas 0.5.21, which resolves relative declaration imports for TypeScript consumers using Node16 or NodeNext module resolution. Verify the exact npm artifact and retain the earlier editor, mobile entry and AI behavior covered in [specification 052](../052-dark-mode-mobile-ai-fixes/spec.md). This follow-up changes the dependency and release records within the existing editor integration. The [reported package issue](https://github.com/smartdoca/canvas/issues/22) explains the original consumer failure.

Include the eight localized READMEs and their connection overview images. The introductions describe a self-hosted, MIT-licensed workspace and present the Web, desktop, mobile and DeepSeek Harness clients on one server. Each editor table shows the five collaborative editors.

## Acceptance

- **AC-001**: The host frozen lockfile resolves Canvas 0.5.21 from npm. A strict TypeScript consumer can import the editor, model, IO, preference and stylesheet entry points using Node16, NodeNext and bundler resolution. The preference guard and parser retain usable types.
- **AC-002**: The host production build exposes the same Canvas rendering and editing behavior. The follow-up reproduces the 0.3.17 dark editor and mobile entry checks and compares light rendering with 0.3.16.
- **AC-003**: The Doca 0.3.18 source and distribution pin the tested editor package and summarize the full fix batch.
- **AC-004**: Every README has the localized four-client overview, all five editor previews and valid release and setup links. The editor table fits both desktop and narrow mobile layouts.

## Design

Keep the declaration-generation fix in Canvas. Doca uses the registry package through its established [editor integration](../../docs/editor-integration.md). Compare its executable output with 0.5.20 and validate the installed files before tagging the host. There is no host API or persistence adaptation. The upgrade uses the current document and collaboration paths.

## Tasks

- [ ] T001 Check the public package archive and its consumer declarations, then update the exact host pin and lockfile. AC-001.
- [ ] T002 Run the installed host and browser appearance regressions against the released package. AC-002.
- [ ] T003 Prepare the cumulative version and verify source and release checks. AC-003.
- [x] T004 Integrate the reviewed README text and images and check all eight desktop and mobile editions. AC-004.

## Validation

**Result**: partial

- AC-001: The archive built from the merged Canvas source passed the Node16, NodeNext and bundler consumer checks with TypeScript 5.9.3. The npm archive and frozen install are pending publication. The checks use `skipLibCheck` to scope third-party declaration errors out of the consumer test.
- AC-002: The host build with the candidate archive passed the 62-scene browser matrix with zero script errors and no visible contrast issues reported. The light Canvas sample matched 0.3.16. The latest light samples differed by up to 21 pixels out of 1,260,000. Opening the dark Canvas fixture on the iOS simulator app and on the Android emulator using the release JavaScript bundle produced one main navigation and one ticket redemption per device. Both showed dark header and bottom surfaces with light controls. The browser run with the public registry archive is pending.
- AC-003: Release metadata and notes are prepared. The universal macOS disk image passed its integrity check. The signed Android APK and signed iOS Simulator build report version 0.3.18. The release is pending package integration.
- AC-004: All 16 Chrome previews loaded the localized overview and five editor previews with no horizontal scrolling. Documentation and SDD checks passed with the reviewed README updates.
