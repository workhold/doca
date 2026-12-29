import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { transact } from "@db/transactions.js";
import { fail } from "@core/shared/errors.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { checkHubAdmin } from "@core/modules/ai/hub.js";
import {
  lockSearchSettings,
  requireNoRebuild,
  type EmbeddingRebuild,
} from "@core/modules/ai/embedding-rebuild.js";
import {
  verifyNames,
  swapState,
} from "../services/search/embedding-rebuild.js";
import { chunkIndexes } from "../services/search/embedding-transition.js";
import {
  verifyDisplaced,
  type RebuildRuntime,
} from "../services/search/embedding-stage.js";

export function registerEmbeddingRebuilds(
  api: FastifyInstance,
  admin: (req: FastifyRequest) => Actor,
  runtime: RebuildRuntime,
  pinned: <T>(generation: number, fn: () => Promise<T>) => Promise<T>,
) {
  const { db, provider } = runtime;
  const path = "/api/v1/admin/ai/hub/embedding-rebuilds";
  const table = "ai_hub_embedding_rebuilds";
  type Op = { Params: { id: string } };
  function status(row: EmbeddingRebuild) {
    return {
      operationId: row.id,
      status: row.status,
      targetModelId: row.target_model_id,
      dimensions: row.dimensions,
      retained: !!row.retained_index,
      swapConfirmed: !!row.swap_confirmed,
      error: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
  api.get(path, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    admin(req);
    return {
      items: (
        await db
          .selectFrom(table)
          .selectAll()
          .orderBy("created_at", "desc")
          .limit(100)
          .execute()
      ).map(status),
    };
  });
  api.get<Op>(path + "/:id", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    admin(req);
    const row = await db
      .selectFrom(table)
      .selectAll()
      .where("id", "=", req.params.id)
      .executeTakeFirst();
    if (!row) fail(404, "ai_hub_rebuild_missing");
    return status(row);
  });
  api.post<Op>(path + "/:id/cancel", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const actor = admin(req);
    const id = req.params.id;
    await transact(db, async (tx) => {
      await checkHubAdmin(tx, actor.id);
      const changed = await tx
        .updateTable(table)
        .set({ status: "cancelling", updated_at: new Date().toISOString() })
        .where("id", "=", id)
        .where("active_key", "=", "system")
        .where("status", "in", ["queued", "building", "draining"])
        .executeTakeFirst();
      if (!changed.numUpdatedRows) fail(409, "ai_hub_rebuild_not_cancellable");
      await securityAudit(
        tx,
        actor.id,
        null,
        "ai.embedding_rebuild_cancel_requested",
        { operationId: id },
      );
    });
    return { operationId: id, status: "cancelling" };
  });
  api.delete<Op>(path + "/:id/retained", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const actor = admin(req);
    if (
      !z
        .object({ confirm: z.literal(true) })
        .strict()
        .safeParse(req.body).success
    )
      fail(400, "ai_hub_confirmation_required");
    const id = req.params.id;
    const { row, generation } = await transact(db, async (tx) => {
      await checkHubAdmin(tx, actor.id);
      const settings = await lockSearchSettings(tx);
      await requireNoRebuild(tx);
      const row = await tx
        .selectFrom(table)
        .selectAll()
        .where("id", "=", id)
        .where("status", "=", "completed")
        .where("swap_confirmed", "=", 1)
        .where("active_key", "is", null)
        .executeTakeFirst();
      if (
        !row ||
        !row.retained_index ||
        row.retained_index !== row.staging_index ||
        row.retained_index === row.active_index ||
        !settings.enabled
      )
        fail(409, "ai_hub_index_not_retained");
      return { row, generation: settings.generation };
    });
    await pinned(generation, async () => {
      // A request can never supply a physical UID. Derive the only eligible
      // target again and check its identity against the pre-swap manifest.
      try {
        await verifyNames(runtime, row);
        if (
          (await swapState(runtime, row)) !== "succeeded" ||
          !(await provider.resolveAlias(chunkIndexes.alias))
        )
          fail(409, "ai_hub_index_unconfirmed");
        // A prior cleanup may have succeeded just before losing its DB
        // acknowledgment. Only a confirmed 404 permits a metadata-only retry.
        if (!(await provider.resolveAlias(chunkIndexes.version(id)))) return;
        await verifyDisplaced(provider, row);
        await verifyNames(runtime, row);
      } catch {
        fail(409, "ai_hub_index_unconfirmed");
      }
      await checkHubAdmin(db, actor.id);
      await provider
        .deleteIndex(chunkIndexes.version(id))
        .catch(() => fail(502, "ai_hub_cleanup_failed"));
    });
    await transact(db, async (tx) => {
      const changed = await tx
        .updateTable(table)
        .set({ retained_index: null, updated_at: new Date().toISOString() })
        .where("id", "=", id)
        .where("retained_index", "=", row.staging_index)
        .executeTakeFirst();
      if (changed.numUpdatedRows)
        await securityAudit(
          tx,
          actor.id,
          null,
          "ai.embedding_retained_deleted",
          { operationId: id },
        );
    });
    return { operationId: id, retained: false };
  });
}
