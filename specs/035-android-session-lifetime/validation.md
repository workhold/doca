# Validation

**Spec**: [Feature specification](spec.md)
**Result**: passed

- **AC-001**: The signed Android 0.3.4 APK logged in to Doca 0.3.4 and used the same non-expiring session after a cold start. The host regression advanced the clock to 2040 and verified the session without renewing its marker.
- **AC-002**: The signed app revoked the existing session on explicit sign-out. The SQLite and PostgreSQL regressions verified administrative disablement and password reset. Native mocks verified denial from an earlier token and a network failure preserve a valid replacement session.
- **AC-003**: The original Android 0.1.0 APK and signed 0.3.4 in-place upgrade retained both existing timed sessions. A fresh Android sign-in obtained the new policy. The host tests checked the timed mobile and browser paths separately.

[Release verification](../../docs/verification/release-0.3.4.md)
