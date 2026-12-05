# Linux native installer validation

**Spec**: [Linux native installer](spec.md)
**Result**: partial

## Scope

2026-12-05. Doca 0.3.10 source baseline 3c91029c with this installer change. Source checks used Node.js 24 and isolated databases. The ARM64 installer fixture packaged the cached 0.2.26 renderer candidate with the current installer bootstrap and language package. Its systemctl and renderer installation commands used test doubles.

## Initial local acceptance results

| Acceptance ID | Check | Result and limits |
| --- | --- | --- |
| AC-001 | Buildx native target configuration check and archive packaging on Linux ARM64 | Buildx check passed. The cached ARM64 fixture was packaged and unpacked without a preinstalled Node. The current-source ARM64 build was stopped after repeated Debian package-index download stalls. The real amd64 and arm64 release builds and upload remain pending. |
| AC-002 | Native fixture run and pseudoterminal setup with SQLite | Archive checksum rejection preceded persistent setup. The fixture started a real Doca server and stored a generated configuration. Administrator input was masked and absent from the persisted environment file. APT, Python environment installation and external renderers were replaced in the fixture. |
| AC-003 | Service installation with systemctl test double | The installer checked HTTP health and the version of a real Doca process. The unit runs as the dedicated user and the fixture observed the persistent enable command and symlink. A real systemd boot/reboot test remained pending in this run because the isolated Debian package setup could not download its package index. |
| AC-004 | Re-run and bad-input fixture runs | An invalid checksum failed before installation. The same-release run preserved the configuration and credential key. Changing the requested initial language was rejected. The activation command releases the installer lock descriptor before the service starts. |
| AC-005 | SDD, documentation, shell and workflow checks | Passed the SDD structure, repository links, Bash syntax and workflow YAML checks. |
| AC-006 | Locale bootstrap tests, pseudoterminal and isolated PostgreSQL 17/RustFS integration | The interactive ARM64 fixture set French. Current-source tests verified locale initialization and retained user settings on another bootstrap. With PostgreSQL 17 and RustFS 1.0.4, the installer configuration initialized Japanese, rejected reusing the populated database, signed in and uploaded and downloaded a file through Doca. |

## Evidence and exclusions

The native configuration, HTTP session and release check suites passed 21 tests. The SDD suite passed 13 tests. TypeScript check passed. Raw build, pseudoterminal, installer and PostgreSQL/RustFS outputs are under artifacts/verification/native-install. The release workflow has an archive smoke test for both architectures. Publication, renderer provisioning and automatic restart on real systemd remained pending after the local run.

## AMD64 systemd follow-up

On 2026-12-05, a Debian 12 AMD64 guest with systemd 252 ran on the operator's CentOS 8 host. The native test archive used the runtime of published Doca 0.3.10 with Node 22.23.5. The AMD64 manifest digest matched the published manifest and the archive added the installer bootstrap and service files from the working tree. The installer ran from that archive in a guest that had no Node, npm, pnpm or Docker executable.

| Acceptance ID | Check | Result |
| --- | --- | --- |
| AC-001 | AMD64 test archive and SHA-256 | The installer verified the checksum and started the matching 0.3.10 runtime. The release workflow's full matrix and publication remain pending. |
| AC-002, AC-006 | Real installer in a pseudoterminal | All seven prompts completed. The password was hidden and absent from the site configuration. SQLite and local storage started with English as the site default. Admin sign-in, Web assets, WebSocket and file round trip passed. The installer provisioned WeasyPrint and LibreOffice. Both the PDF export and DOCX conversion produced PDF files with selectable Chinese. |
| AC-003 | Real systemd and guest reboot | The unit ran as the dedicated doca user and was enabled. Restarting the isolated guest brought Doca back via systemd. The same administrator and file bytes were present after reboot. |
| AC-004 | Fresh systemd preflight and repeat invocation | Real systemd returned exit 1 from the filtered unit listing when the service was absent. The installer now checks the unit's LoadState and requires not-found for that case. The same-release rerun preserved the configuration and running process. |

The follow-up used a test archive assembled from the published runtime. Raw evidence is under `artifacts/verification/native-install/remote-49.232.14.169/evidence/`. Full ARM64 systemd installation and release publishing remain pending.

## Contracts and compatibility

Deployment and configuration references document the fresh native installation. This change uses the current locale, identity, database and file storage contracts. Existing site adoption and cross-release database or storage changes are outside this scope.
