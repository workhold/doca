# Doca server release checks

**Level**: full
**Status**: verified
**Created**: 2026-11-30
**Decision**: The user requested hourly release checks, a default-on admin control, an upgrade command and deployment counting. The user selected the official plugin store for the endpoint and reserved implementation of the store side for later.

## Scope

Move the existing Site and services entry directly below Overview in the default administration navigation. Its default tab is Site information. Add the release check to this tab. The baseline host in this checkout reports `0.3.1` from the root package. The new external protocol and the new deployment-scoped state make this a full change.

## Acceptance

- **AC-001**: The default administrator navigation places Site and services immediately after Overview and opens Site information. The site info card always shows the installed server version when local state is readable.
- **AC-002**: An enabled deployment makes a check at startup when due and attempts at most one every 60 minutes across reloads, restarts and host replicas. The store receives the actual server version and a deployment-scoped random ID.
- **AC-003**: An administrator can persistently turn off checks. Saved disabled state stops scheduled outbound traffic and browser status polling. An earlier request cannot overwrite the new setting. Ordinary users cannot read or write the setting.
- **AC-004**: A validated newer stable release produces an update notice and a copyable Compose command with the exact image tag displayed alongside. An equal or older release produces a current-version status. Remote errors keep the management page usable.
- **AC-005**: The handoff protocol fixes the public request and response, data minimization, and the store's 3-hour deduplicated counting rule. The official store implementation and rollout are outside this change.

## Architecture and contracts

Doca owns the admin routes, scheduler and presentation. The official store owns stable release discovery and the deployment count. The [release check protocol](../../docs/doca-release-check-protocol.md) defines the new interface. [Deployment](../../docs/deployment.md) explains the manual upgrade procedure.

## Compatibility decision

No existing column, configuration record, API payload or persisted format is changed. The release checker uses a new key in the existing revisioned settings table, where there was no prior version-check state. All previous records retain their existing readers and values.
