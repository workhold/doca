# Tasks: Doca identities

Spec: [spec.md](./spec.md).

- [x] T001 Host storage + migration (P001) — config schema (`identities`, `activeId`), guarded migration pass, unit tests with the in-memory editor/credentials fakes. Covers AC-001, AC-002.
- [x] T002 Queries face (P002) — manifest additions (`identitiesList/Save/Delete/Select`, `websiteLoginInfo`), service methods wired to ConfigEditor + credentials, client `remote-info` mirror, unit tests. Covers AC-002, AC-003.
- [x] T003 Client settings UI + credential migration (P003/P004) — identity header in the settings form, add/edit/delete/select, prefills, per-identity auto-relogin source, localStorage migration, client tests. Covers AC-004, AC-005.
- [x] T004 Desktop end-to-end verification (AC-001, AC-003, AC-004) — verified on the isolated Harness Dev profile through dev.39: legacy profile migration, add/re-save identities, row-click switching between the two local sites, restart relogin, in-session logout semantics, delete flow; recorded in validation.md. Deployed-site verification remains for the compact-layout release.

## Verification mapping

- AC-001 → T001 unit tests + T004 migration observation on the real dev profile.
- AC-002 → T001/T002 tests (credential refs only in config; unset guards).
- AC-003 → T002 unit tests + T004 live switch.
- AC-004 → T003 tests + T004 restart relogin.
- AC-005 → T003 client tests + manual UI pass in T004.
