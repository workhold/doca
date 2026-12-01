# Plan

**Spec**: [Feature specification](spec.md)

1. Request the platform-specific policy on Android sign-in and issue it in the host password route. (AC-001, AC-003)
2. Keep SecureStore persistence and make Android logout depend on confirmed revocation. Guard against a superseded token's delayed rejection. (AC-001, AC-002)
3. Verify time limits, future dates, restart, account revocation and upgrade against isolated host and Android fixtures. (AC-001, AC-002, AC-003)
