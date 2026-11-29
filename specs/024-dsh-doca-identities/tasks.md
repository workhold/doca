# Tasks: Doca identities

Spec: [spec.md](./spec.md).

- [x] T001 Host storage (P001): the identity document in the credential store and the reference-grammar guard, with unit tests. Covers AC-001, AC-002.
- [x] T002 Queries face (P002): manifest, service methods, owner gate of all five methods, client mirror, with unit tests. Covers AC-002, AC-003, AC-004.
- [x] T003 Client identity surface and website session (P003): the surface, switching, silent sign-in, the logout rule and failure reporting. Its session rules are pinned by the component harness (T005) and its appearance verified in the running app. Covers AC-003, AC-004, AC-005.
- [x] T004 Desktop end-to-end verification on the isolated Harness Dev profile against two local sites: first use, add, switch in both directions, restart sign-in, logout, delete. Covers AC-001, AC-003, AC-004, AC-005.
- [x] T005 Second audit round (P004): a refused password sent once per run, bounds on the legacy entry (removed again with it by T007), the reasons named on the surface, and the component harness. Covers AC-004, AC-005.
- [x] T006 Third review: one sign-in request per site, the legacy entry bound to the bare identity (removed again with it by T007), a sign-in re-arming only its own site, no website password for a company-service profile, the session asked about while the site is visible, and the guards that had no test. Covers AC-002, AC-004, AC-005.

- [x] T007 Both conversions of earlier builds' data removed at the user's decision, with tests that nothing is read or written for them; the surface for a connection without a saved site; no connection form by itself for a company-service profile. Covers AC-001, AC-005.
## Verification mapping

- AC-001 → T001 and T007 unit tests (an empty list for a profile without a saved site; a read never writes; the first sign-in saves the first identity) and T007 (the same on the running app).
- AC-002 → T001 unit tests (reference grammar, password write failure, token removal rules) and T002 (owner gate); T006 extends the company-service case of `test/identities-backend.test.ts` to the website password.
- AC-003 → T001 unit tests (a refused commit restores the marker) and T004 (switch in both directions).
- AC-004 → T005 and T006 component harness (credentials only on their own site, a refused password once per run whatever the 4xx, one request per site) and T004 and T006 (restart sign-in, logout, switch, a refused password on the running app).
- AC-005 → T004 and T005 (the surface in the running app; what it names in the harness), and T007 (the surface for a connection without a saved site).
