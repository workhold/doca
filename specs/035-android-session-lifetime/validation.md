# Validation

**Spec**: [Feature specification](spec.md)
**Result**: pending

- AC-001: Compare stored expiry and authorization before and after advancing the host clock. Launch the signed APK against an isolated Doca host and restart it after signing in.
- AC-002: Verify explicit logout, revocation and inactive accounts. Check that a transient bad response cannot remove a valid saved login.
- AC-003: Compare browser, earlier mobile and new Android sign-in. Test an old Android query-cache fixture separately under the [cache spec](../034-mobile-query-cache/validation.md).
