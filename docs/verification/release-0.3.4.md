# Doca 0.3.4 release verification

Verified on December 1, 2026. The release tag points to `ebf8bf4d8afc9e1ad1f394412707e6b4c334b0b6`. The Android EAS build used `dcbdfd9bc54ba56546cf4f36f089b823c790daa7`, whose source tree matches the release tag. [Source release](https://github.com/workhold/doca/releases/tag/v0.3.4)

## Distribution

- Docker Hub `smartdoca/doca:0.3.4` and `smartdoca/doca:latest` resolve to `sha256:9c64b854524c2cd0f5dc9206f32ce5b22cc6686897506c64195b5902d1deb0e6`. The index contains `linux/amd64` and `linux/arm64`. Both architectures passed the workflow's browser, plugin, PDF, Canvas, Office and runtime checks. [Image publication](https://github.com/workhold/doca/actions/runs/46553768744)
- The GitHub release includes the 0.3.4 macOS universal DMG and Windows x64 NSIS and MSI installers. The published digests match the provided checksums. The desktop update tag links to those installers. [Desktop release](https://github.com/workhold/doca/releases/tag/desktop-v0.3.4) · [Installer builds](https://github.com/workhold/doca/actions/runs/46553768787)
- The Android APK uses package `app.doca.mobile`, version name `0.3.4` and version code 3. Android SDK tools verified the APK signature against a rebuild of the original 0.1.0 source using the original EAS signing identity. APK SHA-256 is `0a82decd2b18115f47a3814add3a324d27a55f8160e587b64f754762f0ed4dbf`. [Android build](https://expo.dev/accounts/zhangxiaojias-team/projects/zhangxiaojia/builds/5ba27324-12c1-44d9-8c83-a1e661d409bf)
- Downloaded the Compose YAML and offline deployment archive from GitHub. Both matched their published checksums and the YAML refers to the 0.3.4 image.

## Executed checks

- The full host test suite on the 0.3.4 source tree passed 3717 tests and skipped 11. Mobile type checking, the production Web build, SDD and documentation checks passed. GitHub application, desktop and PostgreSQL 17/18 checks passed. [Release PR](https://github.com/workhold/doca/pull/193)
- Android 15 arm64 emulator, two isolated HTTPS Doca 0.3.4 fixtures. Overlaid 0.3.4 onto signed 0.1.0. Both saved accounts and the original server tokens survived. The old query file was removed, a separate plugin file was retained, and switching backends showed the correct fixture documents.
- On Android 0.3.4, explicit sign-out revoked the old token. A fresh sign-in issued the non-expiring session, and a cold start used the same token. The host regression covered the 2040 server clock, older timed sessions, account disablement and password reset. Local native mocks covered late rejection of a replaced credential and exact-file cleanup.

Raw evidence is stored under `artifacts/verification/release-0.3.4/`. Installation and account verification used an emulator and disposable test resources.
