import { routeModels, hubBindings } from "@core/modules/ai/hub.js";
import { randomUUID } from "node:crypto";
import { Type, type Static } from "@sinclair/typebox";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { DB } from "@db/index.js";
import { transact } from "@db/transactions.js";
import { fail } from "@core/shared/errors.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { aiConfig } from "@core/modules/ai/config.js";
import {
  lockSearchSettings,
  readsPaused,
  requireNoRebuild,
} from "@core/modules/ai/embedding-rebuild.js";
import {
  embeddingDimensions,
  embeddingIndexVersion,
  embeddingModelIssue,
  runtimeEmbeddingFingerprint,
} from "@core/modules/ai/embeddings.js";
import { resetSearchReconciliation } from "@core/modules/discovery/search-reconciliation.js";
import { createChunkEmbedder } from "../services/search/chunk-embedder.js";

const schema = Type.Object(
  {
    generation: Type.Integer({ minimum: 0 }),
    modelId: Type.Union([
      Type.Null(),
      Type.String({ pattern: "^[a-zA-Z0-9_-]{1,64}$" }),
    ]),
    aiRevision: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export function safeEmbeddingError(message: string) {
  return message
    .replace(/Bearer\s+\S+/gi, "Bearer ***")
    .replace(
      /(["']?api[-_ ]?key["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|\S+)/gi,
      "$1***",
    )
    .trim();
}

export async function registerSearchEmbeddings(
  api: FastifyInstance,
  db: DB,
  admin: (req: FastifyRequest) => Actor,
  options: {
    indexing: () => boolean;
    rebuild: () => Promise<void>;
    fetch?: typeof fetch;
  },
) {
  const config = (tx: DB) =>
    tx
      .selectFrom("search_settings")
      .selectAll()
      .where("id", "=", "system")
      .executeTakeFirstOrThrow();
  const path = "/api/v1/admin/search/embeddings";

  async function refreshStatus() {
    const current = await config(db);
    const settings = await routeModels(db, await aiConfig(db), ["embedding"]);
    const modelId =
      settings.bindings.embedding?.modelId ?? current.embedding_model_id;
    const selected = settings.models.find((m) => m.id === modelId);
    const status =
      !current.enabled || !modelId
        ? "disabled"
        : !selected || embeddingModelIssue(settings, selected)
          ? "unavailable"
          : options.indexing()
            ? "building"
            : current.chunk_index_version ===
                  embeddingIndexVersion(
                    runtimeEmbeddingFingerprint(
                      selected,
                      current.chunk_index_version,
                    ),
                  ) && !(await readsPaused(db))
              ? "ready"
              : "pending";
    return {
      status,
      name: selected?.alias || selected?.model || "",
      notice: "",
      error: "",
    } as const;
  }

  api.get(path, async (req) => {
    admin(req);
    const current = await config(db);
    const settings = await routeModels(db, await aiConfig(db), ["embedding"]);
    const modelId =
      settings.bindings.embedding?.modelId ?? current.embedding_model_id;
    return {
      generation: current.generation,
      enabled: !!current.enabled,
      modelId,
      aiRevision: settings.revision,
      minScore: current.ai_min_score,
      models: settings.models
        .filter((m) => m.embedding)
        .map((m) => ({
          id: m.id,
          name: m.alias || m.model,
          model: m.model,
          vendor: settings.vendors.find((v) => v.id === m.vendorId)?.name ?? "",
          dimensions: embeddingDimensions(m) ?? null,
          issue: embeddingModelIssue(settings, m),
        })),
    };
  });

  api.put<{ Body: Static<typeof schema> }>(
    path,
    { schema: { body: schema } },
    async (req) => {
      const actor = admin(req);
      const { generation, modelId, aiRevision } = req.body;
      const stale = () =>
        fail(409, "搜索或模型配置已变化，请刷新", {
          code: "search_embedding_stale",
        });
      await transact(db, async (tx) => {
        const current = await lockSearchSettings(tx);
        await requireNoRebuild(tx);
        if ((await hubBindings(tx, ["embedding"])).embedding?.modelId)
          fail(409, "ai_hub_slot_bound");
        const settings = await aiConfig(tx);
        if (
          current.generation !== generation ||
          settings.revision !== aiRevision ||
          !current.enabled
        )
          stale();
        if (modelId !== null) {
          const selected = settings.models.find((m) => m.id === modelId);
          if (!selected || embeddingModelIssue(settings, selected))
            fail(400, "请检查 AI 模型管理中的向量模型", {
              code: "search_embedding_unavailable",
            });
        }
        if (options.indexing())
          fail(409, "搜索索引正在重建", { code: "search_embedding_building" });
        const now = new Date().toISOString();
        const updated = await tx
          .updateTable("search_settings")
          .set({
            embedding_model_id: modelId,
            generation: generation + 1,
            updated_at: now,
            chunk_index_version: null,
          })
          .where("id", "=", "system")
          .where("generation", "=", generation)
          .executeTakeFirst();
        if (!updated.numUpdatedRows) stale();
        await resetSearchReconciliation(tx, generation + 1, now);
        await tx
          .insertInto("audit_events")
          .values({
            id: randomUUID(),
            actor_id: actor.id,
            resource_id: null,
            action:
              modelId === null
                ? "search.embedding_settings_deleted"
                : "search.embedding_settings_updated",
            created_at: now,
          })
          .execute();
      });
      // A failed build leaves chunk_index_version unset; the search host owns retries and diagnostics.
      void options
        .rebuild()
        .catch(() => req.log.warn("Search index rebuild failed"));
      return { generation: generation + 1, modelId };
    },
  );

  return { ...createChunkEmbedder(db, options.fetch), refreshStatus };
}
