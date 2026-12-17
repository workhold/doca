# Infistar sponsorship and model setup

**Level**: standard

**Status**: verified

**Created**: 2026-12-17

**Decision**: Add the requested Infistar preset and sponsorship content to Doca and publish it as Doca 0.3.25. The change adds observable setup behavior and documentation within the existing vendor configuration boundary.

## Scope

Add Infistar to the AI vendor form and give named presets links to their official sites. Publish the supplied sponsor banners and copy in all eight repository-root READMEs. The implementation baseline is Doca 0.3.23. The maintainer then requested publication to GitHub, Docker Hub and GitHub Release. Package the change as Doca 0.3.25 from current main, which includes 0.3.24.

## Acceptance

- **AC-001**: Selecting Infistar under Admin → AI → Vendors and models → Add vendor fills `https://infistar.cc/v1`. Saving uses the existing OpenAI-compatible vendor type. Opening the saved connection again identifies the Infistar preset from its API endpoint.
- **AC-002**: Each named vendor preset has a link to its official site or developer portal. Infistar opens the supplied registration link with `aff=DOCA&ref_source=link`. The generic custom service has no official site link.
- **AC-003**: The Simplified Chinese README uses the Chinese banner and copy. The English README and six other READMEs use the bilingual banner and English edition of the copy. Both banner variants and each accompanying registration link target the supplied referral URL.
- **AC-004**: GitHub main contains the sponsored preset and documentation. Tag `v0.3.25` points to the merged release source, and GitHub Release serves the corresponding Web, deployment, SDK, native and desktop assets.
- **AC-005**: Docker Hub serves the accepted AMD64 and ARM64 images under `smartdoca/doca:0.3.25` and `smartdoca/doca:latest`. Both images identify the GitHub release revision.

## Design

The Infistar option and outbound website links live in the Web vendor form. The referral link is an ordinary user-activated navigation. The form sends the API endpoint in the existing vendor fields and uses the existing credential and model catalog flows. The [AI provider setup guide](../../docs/ai-efficiency.md#ai-供应商接入) describes this entry point.

Build release assets from the merged 0.3.25 tag with the existing GitHub Actions workflows. Run the container workflow against that tag so Docker Hub serves images from the same source. [Release notes](../../docs/releases/0.3.25.md)

## Compatibility decision

Doca already accepts `provider: "compatible"` and an HTTPS `baseUrl` in the vendor configuration. Preset selection writes those fields, and the form uses their values to show the selected preset again.

## Tasks

- [x] T001 Add Web preset metadata and website links, localize the labels, and document model setup. (AC-001, AC-002)
- [x] T002 Add the supplied banners and copy to the repository READMEs. (AC-003)
- [x] T003 Check the vendor form, saved connection, registration targets and README assets. (AC-001, AC-002, AC-003)
- [x] T004 Verify the patch on the current release baseline and update release notes, version fields and installation links. (AC-001, AC-002, AC-003, AC-004)
- [x] T005 Publish and verify the GitHub tag, Release assets and Docker Hub manifests. (AC-004, AC-005)

## Validation

**Result**: passed

- **AC-001** passed in Chromium against the production Web build and an isolated SQLite instance. The Infistar option filled the supplied endpoint and saved a `compatible` vendor. Reopening recovered the preset, and the referral link stayed visible with a trailing slash. Entering a different host hid the referral link. The model catalog called the expected `/v1/models` URL with a fixture key and received a mocked response.
- **AC-002** passed through all 17 entries in the vendor selector. The browser opened the exact Infistar referral URL in a new tab intercepted by the test harness. The form checks covered English, a 410 px Simplified Chinese viewport, and French with the English sponsor labels.
- **AC-003** passed for all eight root READMEs. The verification compared each banner with the original attachment byte for byte, checked both 1280 × 640 dimensions, and confirmed the banner and text destinations. The seven non-Simplified Chinese sponsor sections match the English README.
- Doca 0.3.23 with this change passed TypeScript, the Web build, `pnpm sdd:check`, `pnpm docs:check`, `git diff --check`, and 151 cases across `ai-providers`, `ai`, `i18n`, and `i18n-coverage`. The Chromium 159.0.8154.60 report and screenshots are under `artifacts/verification/infistar-sponsorship/`. Live registration and real-key requests are outside this verification run.
- **AC-001**, **AC-002**, and **AC-003** passed again on the 0.3.25 candidate with the frozen lockfile, including all 151 focused tests, isolated Chromium, the full application build, and the editor source check. The published Web archive matches its GitHub SHA-256 digest and contains both Infistar URLs. The follow-up README change moved the same sponsor blocks after Docker quick start in all eight editions. [Release PR](https://github.com/workhold/doca/pull/258) · [README placement](https://github.com/workhold/doca/pull/259)
- **AC-004** passed on the public GitHub release. The `v0.3.25` tag resolves to merged revision `51ba56b289ed2dc7a961f42bb2b07b145da6c562`. The release workflow published the Web, Compose, deployment, and SDK assets and passed both Debian 12 native smoke tests. Windows NSIS and MSI installers came from the successful Windows release job. The hosted macOS job stayed queued, so the universal DMG was built locally from the tag and checked for version 0.3.25, both Intel and Apple silicon architectures, and the bundled Infistar settings. All 18 attachments were present, and the eight SHA-256 sidecars matched the published asset digests. The standalone Compose file resolves to `docker.io/smartdoca/doca:0.3.25`. [GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.25) · [Release workflow](https://github.com/workhold/doca/actions/runs/50084072014) · [Desktop workflow](https://github.com/workhold/doca/actions/runs/50084071867)
- **AC-005** passed against Docker Hub on 2026-12-17. `smartdoca/doca:0.3.25` and `smartdoca/doca:latest` serve image index `sha256:d2b8a1134b1fb5a9b97d7380b5d5245e5dbc18067c14ef227f55a0cc6619efd0`. The Linux AMD64 and ARM64 manifests match the accepted native runners' manifests and configs. Both images identify revision `51ba56b289ed2dc7a961f42bb2b07b145da6c562` and version `0.3.25`. [Container workflow](https://github.com/workhold/doca/actions/runs/50084072865) · [Docker Hub](https://hub.docker.com/r/smartdoca/doca/tags?name=0.3.25)
- Raw verification receipts are under `artifacts/verification/release-0.3.25/`.
