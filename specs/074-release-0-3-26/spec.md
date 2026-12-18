# Doca 0.3.26 release

**Level**: standard

**Status**: verified

**Created**: 2026-12-18

**Decision**: Publish the combined Slate 0.4.39 package and Doca 0.3.26 from the locally reviewed changes, including the separation of personal documents and knowledge base documents for administrators.

## Scope

The release includes [administrator resource viewing](../071-admin-document-view/spec.md), [batch collaborator invitations](../070-bulk-collaborator-invites/spec.md), [library directory loading](../072-library-directory-loading/spec.md), [document sharing settings](../068-document-sharing-settings/spec.md), [inline links and code input](../069-rich-text-link-and-code-editing/spec.md), and [Mermaid comments and layout](../073-mermaid-comments-and-layout/spec.md).

Use the approved compatibility decision in the library directory specification. This release uses the existing GitHub and Docker Hub workflows and the [npm package integration contract](../../docs/editor-integration.md). The [release notes](../../docs/releases/0.3.26.md) describe the user-facing changes.

## Acceptance

- **AC-001**: Slate 0.4.39 builds from the tested GitHub source and the public npm archive matches the tested artifact. Doca installs the exact release from its lockfile.
- **AC-002**: The integrated Doca build verifies personal document listings and knowledge base navigation, batch invitations, paged directories, document sharing and the Slate editing fixes.
- **AC-003**: The Doca 0.3.26 GitHub Release publishes the Web, deployment, SDK, Linux and desktop assets. Docker Hub serves the matching amd64 and arm64 index under the version tag and latest.
- **AC-004**: Update the issue and idea threads relevant to the release with the outcome and published version.

## Design

Install the verified npm artifact with the workspace lockfile and rerun integration checks before merging and tagging. The release workflows build and test the matching binaries and images.

## Tasks

- [x] T001 Assemble the tested changes and align versioned installation links and release notes. AC-001, AC-002.
- [x] T002 Publish Slate, verify npm archive integrity and install it from the registry lockfile. AC-001.
- [x] T003 Check the integrated host and targeted browser paths. AC-002.
- [x] T004 Publish and verify the release assets and container index. AC-003.
- [x] T005 Reply to the corresponding issues and discussions. AC-004.

## Validation

**Result**: passed

### AC-001 · Published editor package

Slate 0.4.39 passed type checking, 277 tests, the library build and the Node ESM entry point checks. Its tested source tree merged at `3514ca653f729a48c6d16f2278affb136d4a8da1`. The public tarball was byte-identical to the tested file. Its integrity is `sha512-iVWzorQsqHw6gv1Qwg7sAMfu52F51SNu1hbFYmrKjpemp/ifszE/a0HwtdNs8+XHxPUfGPpd1tTUFL1COpOy6Q==`. The Doca lockfile pins that integrity. Frozen workspace installation and the editor package source check passed. [Slate source PR](https://github.com/smartdoca/slate/pull/29) · [Slate 0.4.39 on npm](https://www.npmjs.com/package/@smartdoca/slate/v/0.4.39)

### AC-002 · Registry candidate

Web and mobile TypeScript checks, the Web build, 113 targeted tests, the SDD checks, the documentation checks and the Docsify build passed. The deployment bundle resolves to `docker.io/smartdoca/doca:0.3.26`.

Isolated Chromium confirmed private previews, the personal document search boundary, knowledge base traversal, batch invites, and the sharing link settings. Chrome 159 and WebKit 26.5 verified two-replica link editing, long code inputs, scrolling and selection geometry. The scroll assertion measures the computed translation of the syntax layer. Thirteen compiled Chromium Mermaid scenarios passed, including source and whole-chart comments, preview fit and numbered headings. Directory route tests exercised the paged reads and gzip responses.

A full run on the local combined preview reported 3,835 passed, 11 skipped and one AI canvas delivery wait timeout. The 53 AI tests passed in a one-worker rerun against the published editor package.

The complete registry-candidate suite then passed 3,836 tests with 11 skipped. GitHub checks passed for the application, SDD, documentation, DSH integration, PostgreSQL 17 and PostgreSQL 18.

### AC-003 · Release distribution

GitHub tag `v0.3.26` resolves to `3b5562486dea244800760ad9be6832cbf00144ae`. The release includes the Web, Compose, deployment and SDK bundles. Both native Linux archives passed Debian 12 smoke checks. [GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.26) · [Release workflow](https://github.com/workhold/doca/actions/runs/50347688327)

The Windows NSIS and MSI installers came from the Windows release job. The macOS runner was still queued when the universal DMG was built from the same source tree on macOS. A read-only mount verified version 0.3.26, both Intel and Apple silicon architectures, and the bundled Web entry and script. All 18 Release assets are uploaded, and each of the eight SHA-256 sidecars agrees with its published asset digest. The Compose bundle resolves to `docker.io/smartdoca/doca:0.3.26`. The queued desktop workflow was cancelled after the verified installers were attached. [Desktop workflow](https://github.com/workhold/doca/actions/runs/50347688343)

Docker Hub serves index `sha256:b454bb61f45c3a93fed3be46bc96e85a47ef07bf97463631d239344b233ff8ef` under both `smartdoca/doca:0.3.26` and `smartdoca/doca:latest`. Both `linux/amd64` and `linux/arm64` configs report the tagged revision and version. Each native runner verified its application and rendering checks before the index was published. [Docker Hub](https://hub.docker.com/r/smartdoca/doca/tags?name=0.3.26) · [Container workflow](https://github.com/workhold/doca/actions/runs/50347697689)

### AC-004 · Issue and idea replies

The release outcomes and installation links were posted to six issues and four Ideas discussions.

- Issues [#237](https://github.com/workhold/doca/issues/237#issuecomment-7848279038) · [#247](https://github.com/workhold/doca/issues/247#issuecomment-7848280764) · [#255](https://github.com/workhold/doca/issues/255#issuecomment-7848285208) · [#261](https://github.com/workhold/doca/issues/261#issuecomment-7848286890) · [#262](https://github.com/workhold/doca/issues/262#issuecomment-7848289039) · [#263](https://github.com/workhold/doca/issues/263#issuecomment-7848291581).
- Ideas [#223](https://github.com/workhold/doca/discussions/223#discussioncomment-20522868) · [#238](https://github.com/workhold/doca/discussions/238#discussioncomment-20522871) · [#240](https://github.com/workhold/doca/discussions/240#discussioncomment-20522878) · [#256](https://github.com/workhold/doca/discussions/256#discussioncomment-20522887).
