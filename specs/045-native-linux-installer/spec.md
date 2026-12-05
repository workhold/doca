# Linux native installer

**Level**: full
**Status**: implemented
**Created**: 2026-12-05
**Decision**: Ship a single install command that installs and starts Doca and enables startup at boot, with a wizard for administrator credentials, site default language, database and file storage. The installer provisions operating system credentials, persistent directories and a system service, so this change affects deployment and credential boundaries.

## Scope

Provide a native server release for fresh Debian 12 systemd hosts on amd64 and arm64. The command selects the distribution for the current architecture, provisions the initial site administrator, starts Doca and reports the available URL once the service is healthy and enabled at boot. The wizard offers the eight current site languages, SQLite or a dedicated PostgreSQL deployment, and local disk or private S3-compatible storage. The bundle carries the Node binary and production application. The installer configures the system and Python rendering dependencies.

The baseline is Doca 0.3.10 at tag v0.3.10. This is an additional distribution of the server. Existing-site adoption, cross-version native updates and rollback require a separate scope and agreement.

## Acceptance

- **AC-001**: A stable GitHub release built with this workflow supplies a version-specific installer, both Linux archives and their SHA-256 checksums. The archived Node binary, runtime modules and Web resources start together without a host Node, pnpm or Docker installation.
- **AC-002**: A first run on a supported host verifies the archive, creates a persistent configuration and key, installs the PDF and Office render dependencies and uses the existing administrator bootstrap. The administrator password is accepted through a terminal or a root-supplied file and is excluded from the site configuration and service environment.
- **AC-003**: The installed application runs under a dedicated unprivileged account and binds to loopback. The installer checks the actual release version on the local health route using the configured Host, enables the persistent systemd unit and reports the site URL. The enabled unit starts Doca after boot.
- **AC-004**: A repeat invocation of the same release uses its installed configuration, key, credentials and files. If interrupted PostgreSQL provisioning leaves a populated database without a completed local setup record, the installer reports that it needs review. Unsupported hosts, corrupt archives, incompatible arguments and occupied installation paths report failure. An unhealthy service cannot produce a successful install result.
- **AC-005**: Release and deployment documentation give the one-command entry point, supported hosts, proxy requirements and service administration commands.
- **AC-006**: Interactive setup asks for the site origin, administrator login and password, supported site language, database and storage. PostgreSQL collects connection URLs for dedicated empty databases and checks them before initializing the site. S3 collects bucket, region, addressing, optional endpoint and credentials, and validates the existing storage configuration format. The selected locale is written with first administrator creation and is available on first login. The terminal masks passwords, PostgreSQL URLs and S3 credentials.

## Architecture and contracts

Use the current server, database drivers, file-store parser, locale list, site setting and transactional administrator creation. Add a native distribution target to the existing image build, an installation entry point and a systemd unit. Update [deployment](../../docs/deployment.md) and [configuration](../../docs/configuration.md). See [the plan](plan.md), [tasks](tasks.md) and [validation](validation.md).

## Compatibility decision

This scope provisions a new native installation using the schema and credential format of the bundled host. Same-release repeats operate only on a site marked by that native installer. The existing schema reconciliation, explicit history upgrades and obsolete environment-key rejection remain current host behavior. This work creates no adoption, conversion, migration, cross-version update or persisted format decision.

## References

[Doca workflow](../../docs/sdd.md) · [Module index](../../docs/sdd-module-index.md) · [Repository rules](../../AGENTS.md)
