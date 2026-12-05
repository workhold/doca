# Linux native installer plan

**Spec**: [Linux native installer](spec.md)

## Build and publish

Export a native filesystem target from the same build that produces the Docker runtime. Preserve Node's module resolution, native addon binaries, application workers and all Web build files. GitHub Actions runs the build for each architecture with its native runner. Each archive has a release-specific checksum and the installer embedded with that release tag.

## Install and run

Require Debian 12 and a running systemd manager. Serialize installation, verify the selected GitHub release asset, and publish the complete application directory under /opt/doca. Collect site choices at the controlling terminal. Use current database and file-store configuration parsers, check dedicated PostgreSQL databases for pre-existing relations, write /etc/doca/doca.env with restricted access, and generate the credential key once. Use /var/lib/doca for local data. Validate S3 settings using the established storage JSON shape. Install the distro renderer packages and the locked Python environment. Create the initial administrator through the existing identity service and set the existing default-locale field in the same transaction under the service user. Keep service installation separate from data creation so retry can continue after setup or startup failures.

Install doca.service with the packaged binary as its executable and the app directory as its working directory. Start it, verify the exact version on /health and enable it persistently. On an existing matching installation, use its configuration and resume the initial bootstrap only when needed. A bootstrap after an interruption recognizes an existing administrator within that same installation. Foreign installation paths and other release versions need operator review.

## Verification

Run the installer on an isolated Linux environment. Test fresh setup, failure before initialization, same-release retry, status and automatic start after restart. Verify the real app login, chosen language, PostgreSQL empty-database checks, S3 configuration, and artifact serving, and run rendering checks where the renderer packages are available. Keep the production release claim scoped to the tag and tested architectures.
