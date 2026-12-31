# External assistant compatibility review

[SDD 111](spec.md) · [Plan](plan.md) · [Validation](validation.md)

## PR B review

**B1–B5 approved for the isolated PR B implementation.** Applies to the Doca 0.3.39 source tree at `83b44122`, private runtime contract `2` and plugin SDK source `0.2.0`. The current [runtime contract](../../docs/ai-runtime-contract.md) remains authoritative. These proposals do not activate an endpoint or authorize data transfer.

| Decision | Recommended behavior | Existing contract and recovery |
| --- | --- | --- |
| B1 · Manifest and trust | Admit only a separately signed external descriptor v1, with an explicitly trusted signer, pinned content and compatible versions. | Keep the open internal manifest check, runtime v2 and business plugin registry v2 unchanged. Reject unsupported input before contact. Removing the test trust entry blocks further use. |
| B2 · Destination and data | Only an explicitly approved exact HTTPS destination and a sanitized test scope. Deny by default. | No implicit trust from Hub or MCP configuration. No new credential store. Revoke trust and abort outstanding requests on policy loss. |
| B3 · Turn and interruption | Use one versioned, bounded stream per logical turn with host-controlled continuations. Keep external state in memory. | No new session, job or checkpoint format. Never infer an external route for an existing job. Interrupt on loss of authority or uncertain completion. |
| B4 · Models and tools | Host-mediated chat inference and at most five read tools. Reauthorize each operation and withhold unverified output. | Preserve Mastra, existing AI Hub policy, member rights and independent MCP grants. Discard the in-memory permission on termination. |
| B5 · Usage | Add optional versioned attribution only to new provider attempts made for an external turn. | No table, column, index, baseline, rate, public API or event change. Keep all older rows byte-for-byte. Stop new external attempts to revert behavior. |

### B1 · Separate external descriptor

The external input is a strict envelope around the existing `AssistantPackageManifest`. Pin its exact signed bytes and the tuple of assistant ID, package version and digest in the isolated host's trust list. Verify a detached signature with an independently provisioned public key before any network use. A key supplied by the descriptor cannot establish trust.

- Require envelope version 1, wire version 1, runtime contract `"2"`, a compatible `supportedDocaSdkRange`, immutable ID and package version, `runtimeType: "external"`, `deploymentMode: "external-process"`, `job-execute`, `memoryScope: "none"`, host approval and no UI entries. Permit only known permissions and the B4 model and tool subset.
- Bind the exact destination, data disclosure notice and readiness requirements into the signed content. Reject duplicate fields or identities, unknown versions, conflicting digests, reserved Mastra identity and incompatible declarations. No remote code import, ZIP installation, implicit upgrade or execution of a legacy manifest.
- Leave `isAssistantPackageManifest` as the existing structural check. A positive result alone grants no authority. Business plugins and their SDK ranges retain their current loader and isolation rules.

### B2 · Outbound boundary

Use a separate, empty-by-default list of canonical origin and exact path pairs for readiness and turns. Validate the entire address before normalization, check all resolved addresses and pin the approved public address for connection while retaining TLS hostname validation. Deny redirects, URL credentials, queries, fragments, private management paths, traversal, non-public and metadata addresses. An isolated test double may use a test-only injected transport. Real staging uses the approved HTTPS endpoint.

For the independent reference run, use mutually authenticated TLS with test certificates provisioned outside Doca. Bind each round to the same authenticated peer. An opaque turn ID alone cannot resume a request or retrieve results. No certificate material enters the manifest, Doca settings or logs. Remove the test trust configuration after acceptance.

Before contact, record the permitted destination, data classes, test actor, synthetic resource scope, model and limits. Send only the sanitized question, admitted schemas, bounded tool projections, model output and opaque correlation IDs needed for the turn. Keep raw identities, leases, internal prompts, ambient history, cookies, authorization headers, credentials and full transcripts out of the external envelope and logs. Recheck before each send. Cancellation prevents later transmissions but cannot recall data already sent.

### B3 · No external resume

Only the isolated harness can select B. Use a dedicated test database that no ordinary scheduler scans. A harness-owned worker claims the fixture job and binds a fresh random turn attempt to its lease. No live site queue may hold that job. Keep sequence numbers, action IDs, deduplication records and reference maps in memory. Reject externally supplied session bindings, actor IDs and checkpoint bytes.

If the stream disconnects, a lease expires, the process exits or completion is uncertain, stop the turn and preserve usage evidence. The harness closes interrupted fixture jobs before reuse of the test database, including after a crash. Never hand the job to a second worker, silently transfer it to Mastra or automatically retry it. Both peers clear temporary turn state on completion, cancellation or expiry. Existing PR A resume and delivery stay untouched.

### B4 · Host-only authority

Scope inference to the current test member, assistant and version, job, turn attempt, admitted chat model and revision, expiry and remaining budget. Never mint a transferable credential. The host checks these facts before reservation and again before outbound work. A changed model or permission ends the affected turn. Direct provider access by the assistant and arbitrary callbacks are excluded.

Discovery and execution both intersect the five-tool ceiling with the manifest, member rights, data scope, site switches and live host checks. Retrieval may trigger the member's existing metered embedding and rerank paths. It grants no direct access to those slots, model selection, raw indices, MCP services or write tools. Preserve the normal host approval boundary. Deny operations that would require an external approval or continuation.

### B5 · One optional usage extension

Proposed example inside a new `ai_calls.model_snapshot` for a host-mediated external attempt. All existing snapshot fields stay alongside this object.

```json
{
  "assistantAttribution": {
    "version": 1,
    "assistantId": "reference.reader",
    "assistantVersion": "1.0.0",
    "slot": "chat",
    "turnAttemptId": "host-generated-turn-id",
    "providerAttemptId": "host-generated-attempt-id"
  }
}
```

- Generate attribution in Doca. Keep `ai_calls.id` as the call ID. Associate every distinct provider attempt with its own attempt ID, including any admitted retry and indirect query-time `embedding` or `rerank` call. Keep the actor and model in their existing columns. Preserve nullable job IDs, site indexing, probes, ordinary Mastra and MCP behavior. Never store a lease, prompt, endpoint, authorization handle or key in the extension.
- Check for duplicate actions **before** reserving a call. Settle each reservation at most once using the existing rate snapshot. Unknown usage stays pending. Cancellation forbids new execution and delivery but still permits accounting for an incurred cost. A replay of transport, delivery or settlement cannot cause a new provider attempt.
- Absence means unattributed. Never infer the assistant from a model ID or backfill historical JSON. Reject malformed new attribution before writing. Preserve and flag unknown or corrupt attribution on read, with no routing or pricing decisions based on it. Exclude the extension from existing public snapshot responses and leave `ai.call` and `ai.usage.recorded` payloads unchanged.
- Verify retained snapshots, old-reader projections, repeated startup and settlement in isolated SQLite and PostgreSQL 17/18. Keep the current schema generation. Disable the harness, revoke trust and reconcile outstanding calls to stop B. Preserve new rows, audit records and all previous data. Do not downgrade binaries, rewrite snapshots or restore over newer usage. Any need for DDL, a public event extension, persisted credentials or resumable external jobs requires fresh review under the [upgrade contract](../../docs/database-schema-evolution.md).

## PR C records and recovery (deferred)

T018 must independently settle package archive trust, stored policy, credential references, historical sessions, empty sessions, queued jobs, retry and wake behavior, old clients, mixed workers, external checkpoints, backup and recovery. B1–B5 grant none of these.

A future administrator policy would record enabled package IDs, team default, revision, disable generation and readiness snapshot. A future host-written `runtimeBinding` would contain a version, assistant ID, package version, contract version, policy revision, execution generation and model slot. The client could never assign it. A retry would inherit its parent binding only after host validation. Neither record exists for B.

Preserve historical data and archive bytes. Reject ambiguous bindings without redirecting or deleting work. A failed installation or stale policy write leaves the prior selection active. Fence disabled generations across all workers before admitting new work. Test explicit switch-back, retained data and restoration on binding-aware hosts before offering team selection.
