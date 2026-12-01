# Plan

**Spec**: [Feature specification](spec.md)

1. Remove native query-file hydration and persistence. Call the idempotent cleanup on app startup. (AC-001)
2. Clear in-memory queries before publishing a changed active session. Keep the existing SecureStore and plugin storage contracts. (AC-002)
3. Increment the Android build code, build with the existing signing key and test upgrade, startup and account transitions on Android. (AC-002, AC-003)
