import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { transact, type DB } from "@db/index.js";
import {
  activeRebuild,
  lockSearchSettings,
  type EmbeddingRebuild,
} from "@core/modules/ai/embedding-rebuild.js";
import {
  embeddingDimensions,
  embeddingEndpointHash,
  embeddingFingerprint,
  embeddingIndexVersion,
} from "@core/modules/ai/embeddings.js";
import {
  checkHubAdmin,
  commitHubBinding,
  hubBindings,
  hubModel,
} from "@core/modules/ai/hub.js";
import { candidateEmbeddingModel } from "@core/modules/ai/usage.js";
import {
  enqueueProjectionOnce,
  processProjections,
} from "@core/modules/automation/jobs.js";
import { resetSearchReconciliation } from "@core/modules/discovery/search-reconciliation.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import { EmbeddingSwapNotSent } from "./meilisearch-provider.js";
import { chunkIndexes, rebuildKind } from "./embedding-transition.js";
import {
  stageEmbedding,
  verifyPublished,
  type RebuildRuntime,
} from "./embedding-stage.js";

const table = "ai_hub_embedding_rebuilds";
const leaseMs = 120_000;
const now = () => new Date().toISOString();
const expiry = () => new Date(Date.now() + leaseMs).toISOString();
const interrupted = () => new Error("Embedding rebuild lease or phase changed");

export async function verifyNames(
  runtime: RebuildRuntime,
  op: EmbeddingRebuild,
) {
  const { provider, db } = runtime;
  const search = await db
    .selectFrom("search_settings")
    .select(["endpoint", "index_name"])
    .where("id", "=", "system")
    .executeTakeFirstOrThrow();
  if (
    op.endpoint_hash !==
      embeddingEndpointHash(search.endpoint, search.index_name) ||
    op.active_index === op.staging_index ||
    op.active_index !== (await provider.physicalName(chunkIndexes.alias)) ||
    op.staging_index !==
      (await provider.physicalName(chunkIndexes.version(op.id)))
  )
    throw new Error("Embedding index identity changed");
}

export function swapState(runtime: RebuildRuntime, op: EmbeddingRebuild) {
  return runtime.provider.embeddingSwapState(
    chunkIndexes.alias,
    chunkIndexes.version(op.id),
    op.swap_task_uid === null ? null : Number(op.swap_task_uid),
  );
}

async function run(
  runtime: RebuildRuntime,
  id: string,
  renew: () => Promise<void>,
) {
  const { db, provider, stopping } = runtime;
  const token = randomUUID();
  const op = await transact(db, async (tx) => {
    const current = await activeRebuild(tx);
    if (!current || current.id !== id) return;
    const claimed = await tx
      .updateTable(table)
      .set({
        lease_token: token,
        lease_until: expiry(),
        updated_at: now(),
        status: current.status === "queued" ? "building" : current.status,
      })
      .where("id", "=", id)
      .where("active_key", "=", "system")
      .where("status", "=", current.status)
      .where((eb) =>
        eb.or([eb("lease_until", "is", null), eb("lease_until", "<", now())]),
      )
      .executeTakeFirst();
    if (!claimed.numUpdatedRows) throw interrupted();
    return current;
  });
  if (!op) return;
  function owned(tx: DB) {
    return tx
      .updateTable(table)
      .where("id", "=", id)
      .where("active_key", "=", "system")
      .where("lease_token", "=", token)
      .where("lease_until", ">", now());
  }
  async function update(
    fields: Partial<EmbeddingRebuild>,
    states: string[],
    tx = db,
  ) {
    const ok = await owned(tx)
      .set({ ...fields, updated_at: now() })
      .where("status", "in", states)
      .executeTakeFirst();
    if (!ok.numUpdatedRows) throw interrupted();
  }
  async function current() {
    return db
      .selectFrom(table)
      .selectAll()
      .where("id", "=", id)
      .where("active_key", "=", "system")
      .where("lease_token", "=", token)
      .where("lease_until", ">", now())
      .executeTakeFirstOrThrow();
  }
  async function heartbeat() {
    await renew();
    const result = await owned(db)
      .set({ lease_until: expiry() })
      .executeTakeFirst();
    if (!result.numUpdatedRows) throw interrupted();
  }
  async function guard() {
    if (stopping()) throw interrupted();
    await heartbeat();
    await candidateEmbeddingModel(db, { operationId: id, leaseToken: token });
  }
  async function drain() {
    await update({ status: "draining" }, ["building"]);
    const deadline = Date.now() + leaseMs;
    for (;;) {
      await guard();
      const writer = await db
        .selectFrom("projection_jobs")
        .select("id")
        .where("kind", "in", [
          "search-chunk",
          "search-repair",
          "search-rebuild",
        ])
        .where("lease_until", ">", now())
        .limit(1)
        .executeTakeFirst();
      if (!writer) return;
      if (Date.now() >= deadline) throw interrupted();
      await delay(100);
    }
  }
  const released = { lease_until: null, lease_token: null, active_key: null };
  async function abort(row: EmbeddingRebuild, reason: string) {
    // Only pre-intent interruption or a conclusively failed swap comes here.
    await heartbeat();
    await verifyNames(runtime, row);
    // A collision or cancellation while queued gives us no ownership.
    // SearchHost normally removes failed stages itself. Retry cleanup only
    // with durable creation evidence and a still-existing private index.
    const staging = chunkIndexes.version(id);
    if (
      row.validation_json &&
      JSON.parse(row.validation_json).created === true &&
      (await provider.resolveAlias(staging))
    )
      await provider.deleteIndex(staging);
    await transact(db, async (tx) => {
      const status = row.status === "cancelling" ? "cancelled" : "failed";
      await update(
        {
          ...released,
          status,
          last_error: status === "failed" ? reason : null,
        },
        [row.status],
        tx,
      );
      await securityAudit(
        tx,
        row.actor_id,
        null,
        "ai.embedding_rebuild_" + status,
        { operationId: id },
      );
    });
  }
  async function commit(row: EmbeddingRebuild) {
    const records = await verifyPublished(provider, row);
    await heartbeat();
    await transact(db, async (tx) => {
      await checkHubAdmin(tx, row.actor_id);
      const settings = await lockSearchSettings(tx);
      const slot = (await hubBindings(tx, ["embedding"])).embedding!;
      const target = await hubModel(tx, row.target_model_id, "embedding");
      if (
        !settings.enabled ||
        settings.generation !== row.generation ||
        embeddingEndpointHash(settings.endpoint, settings.index_name) !==
          row.endpoint_hash ||
        (slot.modelId ?? settings.embedding_model_id) !== row.old_model_id ||
        slot.revision !== row.slot_revision ||
        embeddingFingerprint(target) !== row.target_fingerprint ||
        embeddingDimensions(target) !== row.dimensions ||
        embeddingIndexVersion(row.target_fingerprint) !== row.target_version
      )
        throw interrupted();
      const at = now(),
        generation = row.generation + 1;
      await update(
        {
          ...released,
          status: "completed",
          swap_confirmed: 1,
          retained_index: row.staging_index,
          last_error: null,
        },
        ["verifying"],
        tx,
      );
      await commitHubBinding(
        tx,
        row.actor_id,
        "embedding",
        row.target_model_id,
        row.slot_revision,
      );
      const changed = await tx
        .updateTable("search_settings")
        .set({
          embedding_model_id: row.target_model_id,
          generation,
          chunk_index_version: row.target_version,
          updated_at: at,
        })
        .where("id", "=", "system")
        .where("generation", "=", row.generation)
        .executeTakeFirst();
      if (!changed.numUpdatedRows) throw interrupted();
      for (const [key, value] of records) {
        await tx
          .updateTable("knowledge_chunks")
          .set({
            vector_fingerprint: value.fingerprint,
            vector_synced_at: at,
            vector_error: null,
          })
          .where("id", "=", key)
          .where("content_hash", "=", value.hash)
          .execute();
      }
      await resetSearchReconciliation(tx, generation, at);
      await securityAudit(
        tx,
        row.actor_id,
        null,
        "ai.embedding_rebuild_completed",
        { operationId: id, count: records.size },
      );
    });
  }
  const timer = setInterval(
    () => void heartbeat().catch(() => {}),
    leaseMs / 4,
  );
  try {
    await verifyNames(runtime, op);
    // Never re-enter rebuild once intent was durable. Even an empty target
    // with identical dimensions requires terminal evidence for this exact pair.
    if (op.status === "queued") {
      try {
        await guard();
        await stageEmbedding(runtime, op, token, {
          guard,
          drain,
          created: () =>
            update({ validation_json: JSON.stringify({ created: true }) }, [
              "building",
            ]),
          async swap(validation_json) {
            await guard();
            await update({ status: "swapping", validation_json }, ["draining"]);
          },
          task: (swap_task_uid) => update({ swap_task_uid }, ["swapping"]),
        });
      } catch (error) {
        const row = await current();
        if (error instanceof EmbeddingSwapNotSent)
          return await abort(row, "swap_not_sent");
        if (row.status !== "swapping") return await abort(row, "stage_failed");
      }
    }
    const row = await current();
    if (["building", "draining", "cancelling"].includes(row.status))
      return await abort(row, "interrupted");
    if (!["swapping", "verifying", "ambiguous"].includes(row.status))
      throw interrupted();
    const state = await swapState(runtime, row);
    if (state === "failed") return await abort(row, "swap_failed");
    if (state !== "succeeded") throw interrupted();
    await update({ status: "verifying" }, [row.status]);
    await commit(row);
  } catch {
    // A retry only checks task history and both inventories. It cannot send a
    // second swap. Leave an expired build recoverable if cleanup itself failed.
    await owned(db)
      .set({
        status: "ambiguous",
        last_error: "swap_unconfirmed",
        updated_at: now(),
        lease_token: null,
        lease_until: null,
      })
      .where("status", "in", ["swapping", "verifying", "ambiguous"])
      .execute();
    await owned(db)
      .set({
        last_error: "recovery_pending",
        updated_at: now(),
        lease_token: null,
        lease_until: null,
      })
      .execute();
    throw new Error("Embedding rebuild pending recovery");
  } finally {
    clearInterval(timer);
  }
}

export async function processEmbeddingRebuild(
  db: DB,
  pinned: (generation: number, fn: () => Promise<void>) => Promise<void>,
  createRuntime: () => RebuildRuntime,
) {
  const op = await activeRebuild(db);
  if (!op || (op.lease_until && op.lease_until > now())) return;
  await enqueueProjectionOnce(db, rebuildKind, op.id, { id: op.id });
  await pinned(op.generation, async () => {
    await processProjections(
      db,
      rebuildKind,
      (payload, renew) => run(createRuntime(), String(payload.id), renew),
      1,
      leaseMs,
    );
  });
}
