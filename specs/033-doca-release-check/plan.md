# Doca server release check implementation

**Spec**: [Feature specification](spec.md)
**Date**: 2026-11-30

## Decisions and boundaries

- The built-in navigation registry supplies the default entry order. Retain explicit published navigation placements and reuse the existing Site information route.
- Use a dedicated `account_settings` key for the toggle, random deployment UUID, last attempt time and latest result. Reuse revision-checked writes. An atomic attempt claim applies to the shared deployment database, including PostgreSQL hosts with multiple replicas. Claim before network I/O so an interrupted attempt still consumes its hourly slot.
- Check from the production server entry point with a bounded timeout. Admin reads return local state. A site-wide disable clears the result, cancels local in-flight work and prevents an older claim from writing a result. Pending transport failures resolve to an unavailable status.
- Pin the destination to the official HTTPS store origin. The outbound payload has only the protocol version, server version and deployment UUID. The Web UI polls local state while enabled, with full host locale coverage.
- Generate the Docker image and release URL locally from the strict stable release version. Use the existing Compose service and deployment instructions. Preserve the original Compose project and storage.

## Verification

| Acceptance | Verification |
| --- | --- |
| AC-001 | Resolve default and customized navigation; exercise the Site information card in an isolated browser session |
| AC-002 | Simulate concurrent checks, restart, failure and time advancement against an isolated database and stub store |
| AC-003 | Exercise permissions, persisted disable, and a late response after changing the setting |
| AC-004 | Exercise older, equal, newer and malformed responses; inspect the exact upgrade image and copy action |
| AC-005 | Compare the JSON and fixed endpoint used by the host to the handoff document; run documentation checks |

Raw verification output goes under `artifacts/verification/doca-release-check/`. The store service is outside local validation.
