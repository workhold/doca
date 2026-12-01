# Doca server release check validation

**Spec**: [Feature specification](spec.md)
**Result**: passed

## Scope

On 2026-12-01, the local feature diff on host 0.3.1 (`6fdfb75`) used Node 24.15.0, SQLite 3.53.4, and isolated PostgreSQL 17.11 and 18.6. The Chrome run used a real Doca host with the production Web build, a disposable SQLite database and a stub of the official store protocol.

## Acceptance results

| Acceptance | Check | Outcome |
| --- | --- | --- |
| AC-001 | Navigation, locale tests and Chrome | The default second entry opens Site information. Published custom ordering remains effective. The current server version appears in the card. All eight catalogs pass key and placeholder checks. |
| AC-002 | `tests/release-check.test.ts` on all three database engines and Chrome | One outbound attempt with two concurrent workers. Restarted checkers retain the ID and cooldown. A network or protocol failure consumes its slot and the retry is deferred. The real host starts the check without a browser trigger. |
| AC-003 | Service tests, `tests/cloud.test.ts` and Chrome | Anonymous and ordinary users are denied. Disable persists and stops requests, cancels a local in-flight request, and discards a late response from another worker. Chrome observes no polling after disable and the disabled state after reopening the database and restarting the host. |
| AC-004 | Service tests and Chrome at 1440 px and 390 px | Equal and older stable versions show no update. Invalid, oversized and unreachable responses yield the unavailable state. A simulated newer version displays its exact tag and release link. Chrome copies the expected command and the narrow card fits. |
| AC-005 | Request assertions and `pnpm docs:check` | The three-field request, origin and path match the [protocol](../../docs/doca-release-check-protocol.md). The counting window and store-side acceptance are documented. |

## Commands and scope

- `pnpm test tests/release-check.test.ts tests/cloud.test.ts tests/navigation-layout.test.ts tests/i18n.test.ts` passed 76 tests on SQLite.
- `DOCA_TEST_POSTGRES=<isolated database> pnpm test tests/release-check.test.ts` passed 11 tests on each PostgreSQL version.
- `pnpm typecheck`, `pnpm build`, `pnpm sdd:check`, `pnpm test:sdd` and `pnpm docs:check` passed.
- Screenshots, the isolated Chrome script and run logs are under `artifacts/verification/doca-release-check/`. The store endpoint, live heartbeats and production deployments were outside this validation.

## Contracts and compatibility

Updated the [administrator API index](../../docs/api.md), [deployment guide](../../docs/deployment.md) and [plugin store protocol entry](../../docs/plugin-store-protocol.md). The feature adds its own record in the existing settings table. There is no schema migration or reader for a previous release-check format.
