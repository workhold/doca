# Validation: Doca identities

Spec: [spec.md](./spec.md) — acceptance AC-001…AC-005 map to tasks T001–T004 below.

**Result**: partial

- **T001/T002 host storage + queries face**: 6 unit tests in `test/identities.test.ts` (legacy migration re-entrant, upsert with stable ids, delete keeping the in-use MCP token, and select applying identity serverUrl/tokenRef atomically); manifest declares the five identity endpoints (12 total, test updated); client remote-info mirrors all five. 146 plugin tests green.
- **Crash found and fixed (dev.24)**: the Harness credential store rejects refs matching outside `[A-Za-z_][A-Za-z0-9_]*` — the first identity write used `doca-identities` (hyphens), and because the credential store validates its whole document at startup, that one poisoned entry made **every subsequent app start fail** (`DesktopHostFatalError: 1 required plugin did not activate`, crash logs `crash-2026-11-28T17-16-33/17-25-54-host.log`). Fixed the ref format (`DOCA_IDENTITIES`, `DOCA_WEB_<uuid-without-hyphens>`), surgically removed the two poisoned entries from the profile's `.credentials.yaml` (backup kept), and verified: the app boots, the legacy connection migrates into the 默认站点 identity (active), and the identity list renders. Evidence: `artifacts/verification/dsh-doca-workbench/dev24-fixed.jpg`.
- One-login flow verified live earlier (dev.18): the plugin login form establishes both sessions and lands on the compact view.
- **Still pending**: a full switch cycle between two real sites (add a second identity, switch, switch back), restart relogin with the fixed refs, and the delete flow. Multi-identity list management is implemented; user review continues.
