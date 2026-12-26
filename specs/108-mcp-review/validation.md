# MCP review validation

**Spec**: [MCP review](spec.md)
**Result**: passed

## Scope

2026-12-27, Doca 0.3.39 changes based on 15ec0493, Node 24.22.3, pnpm 11.25.0. Synthetic accounts and documents on temporary local services. SQLite in memory and an isolated PostgreSQL 16.15 cluster. No real user data, production credentials, hosted model, release or deployment.

## Acceptance results

| Acceptance | Verification | Observed |
| --- | --- | --- |
| AC-001 | [MCP integration tests](../../tests/mcp.test.ts) and DSH HTTP client | Both all and prior selected grants withheld the ten actions. Rejected unauthorized descriptions, direct calls, incomplete grants and changed principals. Updating the same token invalidated the old context. A simulated grant change on another instance could not upgrade an open context. |
| AC-002 | MCP outline test, library directory tests | 101 siblings traversed without duplication, restricted titles stayed visible with role none. Comment access denied. Reused cursor under another parent rejected. Library search by title works without searching document bodies. |
| AC-003 | [Core tests](../../tests/mcp-review-core.test.ts) | Paged interleaved messages and filtered notices. Verified target reply, deleted roots, stale cursor, private anchor and image filtering, inaccessible and other recipients' notices. |
| AC-004 | Core tests, MCP client and independent native readback | Whole comments succeeded on rich text and Markdown. All five formats accepted replies on valid roots. Verified individual mark read, repeated reads, role limits, resolve and reopen. |
| AC-005 | Concurrency, cancellation, duplicate request and WebSocket tests | Competing replies with one stamp yielded one write. A newer reply invalidated a resolve. Committed calls remained completed when a realtime callback closed the context. Open editors received invalidations without a Yjs change. |
| AC-006 | [Real HTTP SDK and browser check](../../scripts/qa-mcp-review.mts), [settings](../../scripts/qa-mcp-ui.cjs), DSH and Android observations below | Results confirmed across clients with no implicit authorization or automatic read state changes from MCP listing. |
| AC-007 | Type checks, production build, test suites, translated MCP docs and SDD | Host and mobile type checks, build, document checks, documentation tests and site build passed. No editor dependencies or database structure changed. |

## Client checks

- Run `pnpm build` and `pnpm exec tsx scripts/qa-mcp-review.mts`. Repeat with `DOCA_PHONE_BROWSER=webkit` and the matching Playwright browser. The official MCP SDK discovered six top-level tools. Chrome 159 and WebKit 26.5 each verified desktop, 390px phone Web and the embedded document route. Already-open pages displayed the reply and reflected resolve and reopen without reload.
- Personal and company grant dialogs passed 12 flows across Chrome and WebKit at 1440, 375 and 320 CSS pixels. Additional 320px company previews covered eight locales on both engines. Presets, missing dependencies, service updates and reload were checked.
- DSH 0.3.0-rc.4, Electron 44.11.5 and local dsh-doca 0.2.0. `pnpm check:dsh-doca` passed 337 tests. The five external HTTP cases skipped by the ordinary command passed separately against the isolated server. An actual personal login and HttpDocaWire exercised all ten tools. In a separate desktop profile the participation preset saved exactly eight tools. A reply from MCP appeared in DSH and a message from DSH was read back through MCP.
- Android 15 API 35 emulator, Expo Go 2.33.22 running apps/mobile, plus Android Chrome 124. The open App received the MCP reply. App and Chrome each replied with a separate marker. An independent SDK call returned all three replies to the original root. This run preceded the additional cancellation and cross-instance guards. The SDK, browser and HTTP DSH checks were repeated after those changes. No physical device or native iOS run.

## Regression scope and limits

The focused SQLite run covered 58 tests. The PostgreSQL run covered 54 tests before the final cross-instance case was added. PostgreSQL 17/18 are covered by the PR workflow, pending CI. The first broad run lacked the PDF renderer, and a higher-concurrency run exceeded the 30-second timeout in one large canvas test. The configured renderer passed all ten PDF tests, and the unchanged canvas suite passed all 13 tests independently. No timeouts or test assertions were relaxed.

Local evidence is under `artifacts/verification/mcp-review/` and `artifacts/verification/mcp-review-web/`. Screenshots, logs and generated fixtures are excluded from Git. Check the target site's third-party tool IDs before deployment as described in [the plan](plan.md).
