import { routeModels } from "@core/modules/ai/hub.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { DB } from "@db/index.js";
import { fail } from "@core/shared/errors.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { aiConfig } from "@core/modules/ai/config.js";
import { readsPaused } from "@core/modules/ai/embedding-rebuild.js";
import {
  embeddingDimensions,
  embeddingIndexVersion,
  embeddingModelIssue,
  runtimeEmbeddingFingerprint,
} from "@core/modules/ai/embeddings.js";
import { createChunkEmbedder } from "../services/search/chunk-embedder.js";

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
    const modelId = settings.bindings.embedding?.modelId ?? null;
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
    const modelId = settings.bindings.embedding?.modelId ?? null;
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

  api.put(path, async (req) => {
    admin(req);
    fail(410, "ai_hub_required");
  });

  return { ...createChunkEmbedder(db, options.fetch), refreshStatus };
}
