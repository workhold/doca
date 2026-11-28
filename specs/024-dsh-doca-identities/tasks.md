# Tasks: Doca identities

Spec: [spec.md](./spec.md).

- [x] T001 Host storage + migration (P001) — config schema (`identities`, `activeId`), guarded migration pass, unit tests with the in-memory editor/credentials fakes. Covers AC-001, AC-002.
- [x] T002 Queries face (P002) — manifest additions (`identitiesList/Save/Delete/Select`, `websiteLoginInfo`), service methods wired to ConfigEditor + credentials, client `remote-info` mirror, unit tests. Covers AC-002, AC-003.
- [x] T003 Client settings UI + credential migration (P003/P004) — identity header in the settings form, add/edit/delete/select, prefills, per-identity auto-relogin source, localStorage migration, client tests. Covers AC-004, AC-005.
- [ ] T004 Desktop end-to-end verification (AC-001, AC-003, AC-004) — install dev.21 into Harness Dev, verify: legacy profile migration, add a second identity, switch between local and remote sites, restart relogin, delete semantics; record evidence.

## Verification mapping

- AC-001 → T001 unit tests + T004 migration observation on the real dev profile.
- AC-002 → T001/T002 tests (credential refs only in config; unset guards).
- AC-003 → T002 unit tests + T004 live switch.
- AC-004 → T003 tests + T004 restart relogin.
- AC-005 → T003 client tests + manual UI pass in T004.
