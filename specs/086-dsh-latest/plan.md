# DSH plugin update plan

**Spec**: [Latest DSH support](spec.md)

## Decisions and boundaries

Use the npm `@deepseek-ai/dsh` latest release as the upgrade reference. Resolve the matching Typert protocol by exact version because individual package distribution tags can differ. Align the protocol peers, Cordis, Schemastery and Node requirements with DSH. Keep the existing service name, client and host descriptors, login flow and data ownership. Exercise the actual gateway in addition to direct service tests.

| Acceptance ID | Implementation | Verification |
| --- | --- | --- |
| AC-001 | Set exact host and dependency declarations in the plugin manifest and root lockfile. | Compare the manifest with the installed host packages and run the upstream compatibility evaluator against representative releases. |
| AC-002 | Use the upstream Cordis 4.2 protocol for host and client. | Test the gateway and service with isolated credentials, exercise login and MCP from the packed artifact, and rerun the existing owner and file tests. |
| AC-003 | Update discovery metadata, installation and smoke guides, root READMEs and the release workflow. | Check the package contents, workflow and documentation links against the supported version. |
| AC-004 | Local Web verification exposed a second error after successful login. Mount the embedded site only on Desktop, preserving Web identity management. | Exercise both surfaces without the bridge and sign in through the live Web client. |
| AC-005 | Adapt the identity form to its container and move secret controls inside a per-identity disclosure. | Component tests and packed DSH Web checks in isolated profiles. |
| AC-006 | Scope responsive list, search and library drawer changes to the compact workspace. | Check real filters, menus, long titles, missing text and normal layout in Chrome. |
| AC-007 | Use the existing host comment control in a dedicated toolbar or header slot. | Check the center hit target, opening and closing, short viewports, reading mode and spreadsheet controls. |

## Validation and recovery

Use isolated profiles and test sites under `artifacts/verification/dsh-issue-283/`. Never modify an installed desktop profile. Follow the recovery decision in the [spec](spec.md). Publishing, tagging and deployment are separate from local verification.

Combined checks use the same isolation under `artifacts/verification/dsh-283-combined/`.
