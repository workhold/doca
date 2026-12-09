# Canvas declaration package integration

**Level**: standard
**Status**: verified
**Created**: 2026-12-09
**Decision**: Include the published Canvas declaration fix and the approved eight-language README refresh with the dark editor, mobile and AI fixes in Doca 0.3.18. Doca 0.3.17 was already tagged and released when the additional changes were requested.

## Scope

Integrate Canvas 0.5.21, which resolves relative declaration imports for TypeScript consumers using Node16 or NodeNext module resolution. Verify the exact npm artifact and retain the earlier editor, mobile entry and AI behavior covered in [specification 052](../052-dark-mode-mobile-ai-fixes/spec.md). This follow-up changes the dependency and release records within the existing editor integration. The [reported package issue](https://github.com/smartdoca/canvas/issues/22) explains the original consumer failure.

Include the eight localized READMEs and their connection overview images. The introductions describe a self-hosted, MIT-licensed workspace and present the Web, desktop, mobile and DeepSeek Harness clients on one server. Each editor table shows the five collaborative editors.

## Acceptance

- **AC-001**: The host frozen lockfile resolves Canvas 0.5.21 from npm. A strict TypeScript consumer can import the editor, model, IO, preference and stylesheet entry points using Node16, NodeNext and bundler resolution. The preference guard and parser retain usable types.
- **AC-002**: The host production build exposes the same Canvas rendering and editing behavior. The follow-up reproduces the 0.3.17 dark editor and mobile entry checks and compares light rendering with 0.3.16.
- **AC-003**: The Doca 0.3.18 release build uses the exact Canvas package tested locally. The deployment bundle pins the corresponding Doca image and the release notes summarize the full fix batch.
- **AC-004**: Every README has the localized four-client overview, all five editor previews and valid release and setup links. The editor table fits both desktop and narrow mobile layouts.

## Design

Keep the declaration-generation fix in Canvas. Doca uses the registry package through its established [editor integration](../../docs/editor-integration.md). Compare its executable output with 0.5.20 and validate the installed files before tagging the host. There is no host API or persistence adaptation. The upgrade uses the current document and collaboration paths.

## Tasks

- [x] T001 Check the public package archive and its consumer declarations, then update the exact host pin and lockfile. AC-001.
- [x] T002 Run the installed host and browser appearance regressions against the released package. AC-002.
- [x] T003 Build the cumulative version and verify deployment packaging. AC-003.
- [x] T004 Integrate the reviewed README text and images and check all eight desktop and mobile editions. AC-004.

## Validation

**Result**: passed

- AC-001: The public Canvas 0.5.21 archive matched npm's SHA-512 and was installed using the frozen lockfile. All installed distribution files matched the archive. Node16, NodeNext and bundler consumers passed with TypeScript 5.9.3 and `skipLibCheck` to scope out third-party declaration errors. The seven published JavaScript and CSS files matched 0.5.20 byte for byte.
- AC-002: The production build with the registry package passed the 62-scene browser audit with zero script errors and zero visible text issues reported by the contrast checker. Six of seven light samples matched 0.3.16 pixel for pixel, including Canvas and Sheet. The Slides sample differed by one pixel out of 1,260,000. Web and mobile type checks and 220 focused application tests passed. In the earlier candidate run, the iOS simulator app and the Android emulator using the release JavaScript bundle each opened the dark Canvas fixture with one main navigation and one ticket redemption. Both showed dark header and bottom surfaces with light controls.
- AC-003: The local 0.3.18 deployment archive and standalone Compose file passed SHA-256 verification and pin the matching image. The signed Android APK and signed iOS Simulator bundle report version 0.3.18. The GitHub and Docker Hub publication checks run separately from these local checks on the release tag.
- AC-004: All 16 Chrome previews loaded the localized overview and five editor previews with no horizontal scrolling. Documentation and SDD checks passed with the reviewed README updates.
