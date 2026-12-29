import { routeModels } from "@core/modules/ai/hub.js";
import { createHash } from "node:crypto";
import type { DB } from "@db/index.js";
import { aiConfig, type AIModel } from "@core/modules/ai/config.js";
import { embeddingApi } from "@core/modules/ai/providers.js";
import {
  embeddingDimensions,
  embeddingFingerprint,
  embeddingModelIssue,
} from "@core/modules/ai/embeddings.js";
import { beginEmbeddingCall, settleCall } from "@core/modules/ai/usage.js";
import { activeActor } from "@core/modules/access/queries.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { requestEmbeddingVectors } from "../ai/embeddings.js";

type Binding = {
  model: AIModel;
  fingerprint: string;
  dimensions: number;
  revision: number;
  generation: number;
};
type Chunk = {
  id: string;
  text: string;
  content_hash: string;
  vector_fingerprint?: string | null;
};
type EmbeddedChunk = { vector: number[]; fingerprint: string };
const hash = (...parts: string[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function embeddingBatchSize(dimensions: number) {
  return Math.max(1, Math.min(32, Math.floor(65536 / dimensions)));
}

export function chunkVectorFingerprint(model: string, contentHash: string) {
  return createHash("sha256")
    .update(model + contentHash)
    .digest("hex");
}

export function createChunkEmbedder(db: DB, fetcher: typeof fetch = fetch) {
  const cache = new Map<string, { expires: number; vector: number[] }>();
  const pending = new Map<
    string,
    {
      controller: AbortController;
      waiters: number;
      loading: Promise<number[]>;
    }
  >();
  const maxQueries = 500;
  const ttlMs = 5 * 60 * 1000;

  async function binding(): Promise<Binding | undefined> {
    const settings = await db
      .selectFrom("search_settings")
      .select(["enabled", "embedding_model_id", "generation"])
      .where("id", "=", "system")
      .executeTakeFirstOrThrow();
    if (!settings.enabled) return;
    const config = await routeModels(db, await aiConfig(db), ["embedding"]);
    const modelId = config.bindings.embedding?.modelId ?? settings.embedding_model_id;
    if (!modelId) return;
    const model = config.models.find(
      (m) => m.id === modelId,
    );
    const dimensions = model && embeddingDimensions(model);
    if (!model || !dimensions || embeddingModelIssue(config, model)) {
      fail(503, "请检查 AI 模型管理中的向量模型", {
        code: "search_embedding_unavailable",
      });
    }
    return {
      model,
      dimensions,
      fingerprint: embeddingFingerprint(model),
      revision: config.revision,
      generation: settings.generation,
    };
  }

  async function request(
    selected: Binding,
    texts: string[],
    userId: string | null,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    const { id, model } = await beginEmbeddingCall(
      db,
      userId,
      selected.model.id,
      selected.revision,
      texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0),
    );
    let usage: {
      input: number;
      output: number;
      raw: Record<string, number>;
    } | null = null;
    try {
      return await requestEmbeddingVectors(
        model,
        texts,
        fetcher,
        (input, raw) => {
          usage = { input, output: 0, raw };
        },
        selected.dimensions,
        signal,
      );
    } catch {
      fail(502, "向量请求失败，请检查模型、密钥与输出维度", {
        code: "search_embedding_unavailable",
      });
    } finally {
      await settleCall(db, id, usage);
    }
  }

  async function embedChunks(chunks: readonly Chunk[], force: boolean) {
    const result = new Map<string, EmbeddedChunk>();
    const selected = await binding();
    if (!selected) return result;
    const changed = chunks
      .map((chunk) => ({
        chunk,
        fingerprint: chunkVectorFingerprint(
          selected.fingerprint,
          chunk.content_hash,
        ),
      }))
      .filter(
        ({ chunk, fingerprint }) =>
          force || chunk.vector_fingerprint !== fingerprint,
      );
    // Keep each response under the same byte budget as the connection probe.
    const batchSize =
      embeddingApi(selected.model) === "doubao-multimodal"
        ? 1
        : embeddingBatchSize(selected.dimensions);
    for (let start = 0; start < changed.length; start += batchSize) {
      const batch = changed.slice(start, start + batchSize);
      const vectors = await request(
        selected,
        batch.map(({ chunk }) => chunk.text),
        null,
      );
      batch.forEach(({ chunk, fingerprint }, i) =>
        result.set(chunk.id, { vector: vectors[i]!, fingerprint }),
      );
    }
    return result;
  }

  async function queryVector(
    query: string,
    actor: Actor,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    await activeActor(db, actor);
    const selected = await binding();
    signal?.throwIfAborted();
    if (!selected) return;
    const key = hash(
      actor.id,
      String(selected.generation),
      selected.fingerprint,
      query,
    );
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      if (hit.expires > Date.now()) {
        cache.set(key, hit);
        return hit.vector.slice();
      }
    }
    // Shared queries are cancelled upstream only after their final reader leaves.
    let job = pending.get(key);
    if (!job) {
      if (pending.size >= maxQueries)
        fail(503, "向量服务繁忙", { code: "search_embedding_unavailable" });
      const controller = new AbortController();
      const loading = request(selected, [query], actor.id, controller.signal)
        .then(([vector]) => {
          controller.signal.throwIfAborted();
          if (cache.size >= maxQueries)
            cache.delete(cache.keys().next().value!);
          cache.set(key, { expires: Date.now() + ttlMs, vector: vector! });
          return vector!;
        })
        .finally(() => {
          if (pending.get(key)?.controller === controller) pending.delete(key);
        });
      job = { controller, waiters: 0, loading };
      pending.set(key, job);
    }
    job.waiters++;
    const listener = new AbortController();
    try {
      if (!signal) return (await job.loading).slice();
      const stopped = new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
          signal: listener.signal,
        }),
      );
      return (await Promise.race([job.loading, stopped])).slice();
    } finally {
      listener.abort();
      job.waiters--;
      if (!job.waiters && pending.get(key) === job) {
        pending.delete(key);
        job.controller.abort();
      }
    }
  }

  return {
    dimensions: async () => (await binding())?.dimensions,
    modelFingerprint: async () => (await binding())?.fingerprint,
    queryVector,
    embedChunks,
  };
}
