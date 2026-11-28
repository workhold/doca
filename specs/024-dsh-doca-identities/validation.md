# Validation: Doca identities

**Result**: pending (implementation complete, desktop verification queued)

- T001 host storage + migration: unit tests in `test/identities.test.ts` cover legacy migration (re-entrant), upsert with stable ids and separate password storage, delete keeping the in-use MCP token, and select applying identity serverUrl/tokenRef atomically (6 tests).
- T002 queries face: manifest declares the five identity endpoints (manifest tests updated to 12 methods); service methods owner-gated; client remote-info mirrors all five.
- T003 client: identity list UI (switch/delete) in the settings surfaces; connection-form sign-in chains an identity save; website auto-relogin sources credentials from the active identity via `websiteLoginInfo`; legacy client-stored credentials migrate on use.
- Pending T004: desktop install (dev.21) and end-to-end verification.
