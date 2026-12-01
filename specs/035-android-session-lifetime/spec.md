# Android session lifetime

**Level**: full
**Status**: accepted
**Created**: 2026-12-01
**Decision**: The owner explicitly approved non-expiring new Android 0.1.1 password logins on the new server, preserving previously issued sessions and their current expiry policy.

## Scope

Password sign-in from Android 0.1.1 to Doca 0.3.2 and handling of the native session through server requests, app restarts, explicit sign-out and server-side revocation.

## Acceptance

- **AC-001**: Android 0.1.1 signals its platform on password sign-in. Doca 0.3.2 issues a bearer-only session with no inactivity expiry or renewal requirement. The app still uses SecureStore and can restart and reconnect with the same valid login.
- **AC-002**: Explicit sign-out revokes the token on the host before the app forgets it. Password changes, administrative revocation and inactive user status take effect through the existing server checks. A network failure or a delayed response from an earlier login does not clear a valid login.
- **AC-003**: Previous sessions retain their expiry policy. Upgrading of the app and host preserves those logins. A fresh sign-in obtains the new behavior. Web and other mobile clients retain configured time limits. Older servers ignore the extra request header and use their existing timed mobile policy.

## Architecture and contracts

The existing password route receives `x-doca-client-platform: android` alongside `x-doca-client: mobile`. It stores a reserved far-future ISO marker in `sessions.expires_at` for these new sessions, returns the existing JSON bearer credential, and omits a browser cookie. The normal per-request permission and revocation checks apply. See the [HTTP API](../../docs/api.md) and [configuration](../../docs/configuration.md).

## Compatibility decision

On 2026-12-01 the owner explicitly approved keeping all previous expiry values and issuing the new policy only on a fresh Android sign-in. Keep the original column, hash/token format, SecureStore records and user data. No batch update or DDL is required. Before reverting the server policy, set a finite expiry only on rows bearing the new marker. Preserve all other rows and data and recheck that each adjusted session obeys the finite policy on the rollback build.
