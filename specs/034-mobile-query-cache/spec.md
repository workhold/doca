# Mobile query cache for the Android release

**Level**: full
**Status**: verified
**Created**: 2026-12-01
**Decision**: The owner approved retiring the 0.1.0 on-device query file before distributing the Android 0.3.4 APK, including the exact file to remove, the retained data and the rollback procedure.

## Scope

The Expo app's native query client, its account transition handling, and the Android 0.1.0 to 0.3.4 upgrade. The native UI follows the [mobile app spec](../032-mobile-app-mvp/spec.md).

## Acceptance

- **AC-001**: On startup, discard only `doca-query-cache.json`. A missing or unreadable file does not stop startup. The app never reads, repopulates or persists that query cache.
- **AC-002**: Saved backends, credentials in SecureStore, native plugin data and documents survive the upgrade. A session change clears the old in-memory queries before showing the new account.
- **AC-003**: The Android APK keeps `app.doca.mobile` and the existing EAS signing identity, advances version code from 1 to 3, and installs and starts on an isolated Android device or emulator.

## Architecture and contracts

Native queries use the existing React Query client with memory-only retention. See [native plugin storage](../../docs/plugin-native.md) for the separate app storage and scope of explicit sign-out.

## Compatibility decision

The owner explicitly agreed on 2026-12-01 to remove the exact disposable file without reading it and to rebuild online query results in memory. No saved session is revoked as part of upgrade. If deletion fails, startup still never reads the file and retries deletion on the next launch. To roll the UI back, rebuild the older UI with this policy, the same signing key and a higher Android version code. Do not restore the old query file.
