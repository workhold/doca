# Validation: Doca identities

Spec: [spec.md](./spec.md) — acceptance AC-001…AC-005 map to tasks T001–T004 below.

**Result**: partial

- **T001/T002 host storage + queries face**: 6 unit tests in `test/identities.test.ts` (legacy migration re-entrant, upsert with stable ids, delete keeping the in-use MCP token, and select applying identity serverUrl/tokenRef atomically); manifest declares the five identity endpoints (12 total, test updated); client remote-info mirrors all five. 146 plugin tests green.
- **T003 client**: table-style identity list (服务地址 | 用户名 | 密码-点击可见) with a ＋ add control, row-click switching, per-row delete, connection form echo (address/username/password), website login form embedded in the site view when the website session is missing (one login covers both sessions), identity save derived from the committed config row so the address/token pairing can never be client-corrupted.
- **Desktop verification (dev.23→dev.27)**: found and fixed two crash/half-render classes — (1) the credential store rejects hyphenated refs and validates its whole document at startup, so the first identity write crashed every subsequent app start (refs now `DOCA_IDENTITIES`/`DOCA_WEB_<uuid>`; poisoned entries surgically removed, backup kept); (2) an identity save racing the connection switch could pair a site with another site's token — the host now derives the saved identity from the committed config row. Re-migration on dev.27 verified: the config row (39131 + dev2's committed tokenRef) became the active identity with the table rendering the 服务地址/用户名/密码 columns. Evidence: `artifacts/verification/dsh-doca-workbench/dev27-table.jpg`.
- **Still pending user-side**: switch cycle between the two live local sites, delete flow, and the same flow against the deployed site once the compact layout ships.
