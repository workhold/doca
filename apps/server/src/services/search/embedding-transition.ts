import { randomUUID } from "node:crypto";
import { searchIndexNames } from "@smartdoca/search-host";
import type { DB } from "@db/index.js";
import { fail } from "@core/shared/errors.js";
import { hubModel, type HubBinding } from "@core/modules/ai/hub.js";
import {
  embeddingDimensions,
  embeddingEndpointHash,
  embeddingFingerprint,
  embeddingIndexVersion,
  runtimeEmbeddingFingerprint,
} from "@core/modules/ai/embeddings.js";
import { requireNoRebuild } from "@core/modules/ai/embedding-rebuild.js";
import { enqueueProjection } from "@core/modules/automation/jobs.js";
import {
  resetSearchReconciliation,
  type SearchConfig,
} from "@core/modules/discovery/search-reconciliation.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import { chunkSearchSource } from "./chunk-source.js";

export const chunkIndexes = searchIndexNames(chunkSearchSource);
export const rebuildKind = "embedding-rebuild";

// An interrupted rebuild can leave both settings markers empty. A chunk
// receipt still witnesses a vector space and cannot be discarded on startup.
export async function hasVectorHistory(db: DB, search: SearchConfig) {
  return !!(
    search.embedding_model_id ||
    (search.chunk_index_version &&
      search.chunk_index_version !== "v2-keyword") ||
    (await db
      .selectFrom("knowledge_chunks")
      .select("id")
      .where("vector_fingerprint", "is not", null)
      .limit(1)
      .executeTakeFirst())
  );
}

// Called with the search settings row locked. A queued operation is NOT a
// binding. The old model, generation and receipts remain live until commit.
export async function prepareEmbeddingBinding(
  tx: DB,
  actor: string,
  search: SearchConfig,
  previous: HubBinding,
  input: { modelId: string | null; confirmRebuild?: boolean },
) {
  await requireNoRebuild(tx);
  const version = search.chunk_index_version;
  const oldId = previous.modelId ?? search.embedding_model_id;
  if (input.modelId === previous.modelId && !input.confirmRebuild) return;
  if (!input.modelId && search.embedding_model_id)
    fail(409, "ai_hub_rebuild_required");
  if (input.modelId && (await hasVectorHistory(tx, search))) {
    const old = previous.modelId
      ? await hubModel(tx, previous.modelId, "embedding", true)
      : undefined;
    const fp = old ? runtimeEmbeddingFingerprint(old, version) : undefined;
    const known = fp && version === embeddingIndexVersion(fp) ? fp : null;
    const candidate = await hubModel(tx, input.modelId, "embedding");
    const target = embeddingFingerprint(candidate);
    if (known === target) return;
    if (!input.confirmRebuild) fail(409, "ai_hub_rebuild_required");
    // A retired model ID is a CAS witness only. A suspended rebuild may have
    // no version or an unleased retry. Only a live writer can conflict then.
    const suspended = !previous.modelId;
    const pending = await tx
      .selectFrom("projection_jobs")
      .select("lease_until")
      .where("id", "=", "search-rebuild:system")
      .executeTakeFirst();
    if (
      !search.enabled ||
      (!suspended && (!version || pending)) ||
      (pending?.lease_until && pending.lease_until > new Date().toISOString())
    )
      fail(409, "ai_hub_rebuild_unavailable");
    const dimensions = embeddingDimensions(candidate);
    if (!dimensions) fail(400, "ai_hub_invalid_dimensions");
    const id = randomUUID(),
      now = new Date().toISOString();
    const result = await tx
      .insertInto("ai_hub_embedding_rebuilds")
      .values({
        id,
        actor_id: actor,
        active_key: "system",
        status: "queued",
        old_model_id: oldId,
        old_fingerprint: known,
        target_model_id: input.modelId,
        target_fingerprint: target,
        dimensions,
        target_version: embeddingIndexVersion(target),
        generation: search.generation,
        slot_revision: previous.revision,
        endpoint_hash: embeddingEndpointHash(
          search.endpoint,
          search.index_name,
        ),
        active_index: search.index_name + "__" + chunkIndexes.alias,
        staging_index: search.index_name + "__" + chunkIndexes.version(id),
        lease_token: null,
        lease_until: null,
        swap_task_uid: null,
        swap_confirmed: 0,
        retained_index: null,
        validation_json: null,
        last_error: null,
        created_at: now,
        updated_at: now,
      })
      .onConflict((c) => c.column("active_key").doNothing())
      .executeTakeFirst();
    if (!result.numInsertedOrUpdatedRows)
      fail(409, "ai_hub_rebuild_in_progress");
    await enqueueProjection(tx, rebuildKind, id, { id });
    await securityAudit(tx, actor, null, "ai.embedding_rebuild_queued", {
      operationId: id,
      modelId: input.modelId,
    });
    return { operationId: id, status: "queued" };
  }
  const generation = search.generation + 1,
    now = new Date().toISOString();
  await tx
    .updateTable("search_settings")
    .set({ generation, updated_at: now, chunk_index_version: null })
    .where("id", "=", "system")
    .execute();
  await resetSearchReconciliation(tx, generation, now);
}
