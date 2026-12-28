# Proposed assistant package, team policy and runtime binding

[SDD 111](spec.md) · [Plan](plan.md) · [Validation](validation.md)

**Decision state**: Proposed for PR C. PR A made no format change. No package installation, runtime replacement, persisted policy or compatibility implementation is authorized by this document.

## Records and ownership

The application store owns immutable package archives and manifest metadata. Doca owns trust decisions, administrator policy, assistant readiness, actor and resource authorization, runtime binding, usage facts, audit and delivery. A third-party runtime owns its remote process and internal state, which Doca never treats as a trusted checkpoint.

### Manifest

A future manifest contains:

```text
{
  version: 1,
  assistantId,
  packageVersion,
  contractRange,
  capabilities,
  toolNamespaces,
  modelSlots,
  endpoint,
  deploymentMode,
  dataDestination,
  readinessRequirements
}
```

The host validates shape, signature or trusted source, SDK range, endpoint allowlist, declared tools, model slot requirements and package status before activation. It stores no provider bearer token in the manifest. A manifest shape check does not install or trust a runtime.

### Site policy

A future versioned administrator policy records enabled assistant package IDs, the selected team default, a revision, disable generation and readiness snapshot. It contains references to host-managed credentials or Token Hub slots, never raw secrets. A failed readiness check leaves the previous policy unchanged. A stale revision conflicts. Only administrators can write it.

### Session and job binding

After the compatibility decision, a new ordinary session and job may carry a server-written binding such as:

```text
runtimeBinding = {
  version: 1,
  assistantId,
  packageVersion,
  contractVersion,
  policyRevision,
  executionGeneration,
  modelSlot
}
```

The client cannot submit or alter this object. A job inherits the session binding and a retry inherits its parent after host validation. Existing sessions and jobs never silently switch when the site default changes. Browser, MCP and other restricted entry points keep their separate policies.

## External stream state

An external runtime receives one host-admitted request and returns bounded events. A future checkpoint may retain a protocol sequence, citation references and a provider request identity. It must not retain copied document bodies, bearer credentials, Doca leases or callback authority. If safe continuation cannot be proven, Doca interrupts and preserves the raw result for diagnosis instead of replaying the prompt.

The host rechecks actor, ACL, content hash, cancellation and disabled generation before tool calls and final delivery. Cited references are resolved through host-owned reads. Unknown, malformed, late or duplicate events are isolated to the affected job.

## Historical data and compatibility

The current PR A data and Mastra messages remain unchanged. Before adding any policy, session field, job binding or package archive reference, obtain a separate agreement that names affected released versions, retain/reject/convert behavior, mixed-worker handling, backup, validation and rollback. Validate old retained data on isolated SQLite and PostgreSQL 17/18. Do not infer a default over evidence of a previously configured site, delete rows, or silently reinterpret an old job as an external runtime.

## Recovery rules

- A failed install or readiness check retains the previous package and policy.
- A disabled generation fences queued, waiting, retrying, streaming and delivery work before signaling the external runtime.
- A stale worker cannot claim a job with an unsupported binding.
- A restore preserves post-backup work and reconciles it on a binding-aware build. Downgrade is not a recovery mechanism.

This document is a proposed preservation plan, not compatibility approval.
