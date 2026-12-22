# DSH plugin update verification

**Spec**: [Latest DSH support](spec.md)
**Result**: passed

## Scope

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
