# DSH plugin update verification

**Spec**: [Latest DSH support](spec.md)
**Result**: passed

## Initial login fix at 13902acc

Local run on 2026-12-22 based on Doca 0.3.33 at `227dfcf1`, with Node 24.24.0, pnpm 11.25.0 and the npm distribution of DeepSeek Harness 0.3.0-rc.4. Installed the 0.2.0 tarball into an isolated Web profile. Used Chrome, an isolated local Doca server, an in-memory SQLite database and a disposable account with personal MCP enabled.

## Acceptance results

| ID | Check | Observation |
| --- | --- | --- |
| AC-001 | DSH's exported `evaluatePluginCompatibility` on the packed manifest, with no exemptions | Accepted 0.3.0-rc.4 alone among 11 inputs. Rejected the previous RC, 0.2.x samples, simulated later prerelease and final versions. The MCP handshake reported package version 0.2.0. |
| AC-002 | `pnpm check:dsh-doca` with the local HTTP contract suite enabled | All 325 tests passed in 21 files, including owner restrictions, gateway dispatch and five real HTTP checks. Type checking and both builds passed. The isolated Web profile reached the Doca login endpoint, reported an incorrect login on HTTP 401, connected on HTTP 200 and created its personal MCP service. Restart reconnected without another login or MCP service creation. |
| AC-003 | Checked both languages, packed files and rendered the release workflow locally with a stand-in for the GitHub command | All 72 entries matched the installed files. Both stable and development notes included the manifest's DSH requirement. The frozen install, `pnpm sdd:check` and `pnpm docs:check` passed. |
| AC-004 | Web panel and sidebar, then component tests with and without a simulated desktop browser bridge | Both surfaces showed the current identity after restart. Web had previously reported a page failure after a successful login. The Web tests reproduced the failure before the fix. The desktop component tests still cover navigation, session loss, cancellation and real load failure handling in the simulated guest. |

## Evidence and exclusions

The 0.1.0 npm baseline failed on Cordis 4.2.0-alpha.1 and 4.2.1. The new gateway test reproduced `gateway/service-unavailable` with the old protocol. The version test also failed with the old host range. Both passed with matching upstream versions. The first full repository run lacked WeasyPrint and failed eight PDF tests. With the project's WeasyPrint 70.0 requirements and Pango in an isolated directory, `pnpm test --maxWorkers=4` passed 3,843 tests with 11 skipped.

Local evidence is under `artifacts/verification/dsh-issue-283/fix/`. The tarball SHA-256 is `eec473b92eec02f42cafc388da3cd7ac04af5e599c9ece1ae7419f322cf8368e`. The temporary profile and test credentials were removed. No user profile, real user documents, native Desktop run, live model session, external publication or deployment was involved.

## Combined verification

Local run on 2026-12-22 using Node 24.24.0 and pnpm 11.25.0. The combined tarball SHA-256 is `9a6fdadbd9cb2b36e2de8e8bf9ab93fb0c5129c8075a9054856f89f104267d38`. This supersedes the initial tarball above. Raw screenshots and measurements are under `artifacts/verification/dsh-283-combined/` and `artifacts/verification/compact-workspace/`.

| ID | Result |
| --- | --- |
| AC-001, AC-003 | The 0.3.0-rc.4 host evaluator accepted the target alone among 11 version samples. All 72 installed files matched the tarball. Both release note formats were rendered with a stand-in for the publish command. |
| AC-002, AC-004 | Installed the tarball in DSH Web using an isolated home. Login against the local Doca server returned 401 for a wrong password and 200 for valid credentials. The plugin created one personal MCP service. Both views showed the current identity and an active MCP connection after restarting DSH. All 325 tests passed with the five HTTP contract cases enabled in `pnpm check:dsh-doca`. |
| AC-005 | Checked Chinese light and English dark views. Seven window sizes covered first use. The 714 px panel allowed clicks on the left of the address input. The 343 px sidebar kept submission visible. Opening credential management with Enter, displaying only the MCP key suffix, closing and reopening the form worked. Component tests cover selection, reveal and re-hiding. |
| AC-006 | Across 40 page and viewport combinations between 320 and 1090 px there was no page-wide horizontal overflow. The first document began at y=161 px at 320 and 390 px. The library name had a positive width at all seven sampled widths including 320 and 700 px. Verified filtering, pinning, favorites, opening another tab, the 320 px search result width and a regular desktop layout. |
| AC-007 | The old build failed the center-click check in a short Markdown window. The combined build had zero conflicts in 30 size combinations, down from ten. Tested Markdown comments in edit and read modes, the spreadsheet toggle and rich-text reading navigation. The Markdown toolbar measured 46 px at all six sampled sizes. |

Reproduce the isolated browser regression with `pnpm build` and `pnpm exec tsx scripts/qa-compact-workspace.mts` using local Chrome. The app build and app and mobile type checks passed. `pnpm test --maxWorkers=4` passed 3,843 tests with 11 skipped. Documentation and SDD checks passed, including 6 documentation and 13 SDD tests. Native Desktop guest behavior remains covered by the simulated bridge only. The compact site was checked separately in Chrome using the DSH layout marker. No physical device, publishing or deployment was verified.
