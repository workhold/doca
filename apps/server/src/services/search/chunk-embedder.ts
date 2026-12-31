import { routeModels } from "@core/modules/ai/hub.js";
import { createHash } from "node:crypto";
import type { DB } from "@db/index.js";
import { aiConfig, type AIModel } from "@core/modules/ai/config.js";
import { embeddingApi } from "@core/modules/ai/providers.js";
import {
  readsPaused,
  writesPaused,
} from "@core/modules/ai/embedding-rebuild.js";
import {
  embeddingDimensions,
  embeddingFingerprint,
  embeddingFingerprintVersion,
  embeddingIndexVersion,
  embeddingModelIssue,
  runtimeEmbeddingFingerprint,
} from "@core/modules/ai/embeddings.js";
import {
  beginCandidateEmbeddingCall,
  beginEmbeddingCall,
  candidateEmbeddingModel,
  settleCall,
} from "@core/modules/ai/usage.js";
import type { AssistantAttributionBase } from "@core/modules/ai/usage.js";
import { activeActor } from "@core/modules/access/queries.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { requestEmbeddingVectors } from "../ai/embeddings.js";

type Target = {
  model: AIModel;
  fingerprint: string;
  dimensions: number;
};
type Binding = Target & {
  revision: number;
  generation: number;
};
type Candidate = Target & {
  lease: { operationId: string; leaseToken: string };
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
  const version = embeddingFingerprintVersion(model);
  const digest = createHash("sha256")
    .update(model + contentHash)
    .digest("hex");
  return version === "v3" ? "v3:" + digest : digest;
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

  async function binding(
    mode: "query" | "write" | "inspect",
  ): Promise<Binding | undefined> {
    const settings = await db
      .selectFrom("search_settings")
      .select([
        "enabled",
        "embedding_model_id",
        "generation",
        "chunk_index_version",
      ])
      .where("id", "=", "system")
      .executeTakeFirstOrThrow();
    if (!settings.enabled) return;
    const config = await routeModels(db, await aiConfig(db), ["embedding"]);
    const modelId =
      config.bindings.embedding?.modelId ?? settings.embedding_model_id;
    if (!modelId) return;
    const model = config.models.find((m) => m.id === modelId);
    const dimensions = model && embeddingDimensions(model);
    if (!model || !dimensions || embeddingModelIssue(config, model)) {
      fail(503, "请检查 AI 模型管理中的向量模型", {
        code: "search_embedding_unavailable",
      });
    }
    const fingerprint = runtimeEmbeddingFingerprint(
      model,
      settings.chunk_index_version,
    );
    if (
      mode !== "inspect" &&
      ((settings.chunk_index_version !== null &&
        settings.chunk_index_version !== embeddingIndexVersion(fingerprint)) ||
        (await (mode === "query" ? readsPaused(db) : writesPaused(db))))
    )
      fail(409, "向量索引与模型配置不匹配", { code: "search_embedding_stale" });
    return {
      model,
      dimensions,
      fingerprint,
      revision: config.revision,
      generation: settings.generation,
    };
  }

  async function request(
    selected: Binding | Candidate,
    texts: string[],
    userId: string | null,
    signal?: AbortSignal,
    attribution?: AssistantAttributionBase,
  ) {
    signal?.throwIfAborted();
    const inputUpper = texts.reduce(
      (sum, text) => sum + Buffer.byteLength(text),
      0,
    );
    const { id, model } =
      "lease" in selected
        ? await beginCandidateEmbeddingCall(
            db,
            selected.lease,
            selected.model.id,
            inputUpper,
            attribution,
          )
        : await beginEmbeddingCall(
            db,
            userId,
            selected.model.id,
            selected,
            inputUpper,
            attribution,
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

  async function embed(
    selected: Binding | Candidate | undefined,
    chunks: readonly Chunk[],
    force: boolean,
  ) {
    const result = new Map<string, EmbeddedChunk>();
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

  async function embedChunks(chunks: readonly Chunk[], force: boolean) {
    return embed(await binding("write"), chunks, force);
  }

  async function embedCandidate(
    operationId: string,
    leaseToken: string,
    chunks: readonly Chunk[],
  ) {
    const lease = { operationId, leaseToken };
    const model = await candidateEmbeddingModel(db, lease);
    const target = {
      lease,
      model,
      dimensions: embeddingDimensions(model)!,
      fingerprint: embeddingFingerprint(model),
    };
    const result = await embed(target, chunks, true);
    // An attempt may finish after cancellation. Settle its actual usage, but
    // never pass its vectors to the staging writer after the lease is lost.
    if ((await candidateEmbeddingModel(db, lease)).id !== model.id)
      fail(409, "向量模型配置已变化", { code: "search_embedding_stale" });
    return result;
  }

  async function queryVector(
    query: string,
    actor: Actor,
    signal?: AbortSignal,
    attribution?: AssistantAttributionBase,
  ) {
    signal?.throwIfAborted();
    await activeActor(db, actor);
    const selected = await binding("query");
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
      const loading = request(
        selected,
        [query],
        actor.id,
        controller.signal,
        attribution,
      )
        .then(async ([vector]) => {
          // A live query can overlap the remote swap. Never cache or return
          // its vector once the read gate closes or the identity changes.
          const current = await binding("query");
          if (
            current?.generation !== selected.generation ||
            current.fingerprint !== selected.fingerprint
          )
            fail(409, "向量模型配置已变化", { code: "search_embedding_stale" });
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
    dimensions: async () => (await binding("inspect"))?.dimensions,
    modelFingerprint: async () => (await binding("inspect"))?.fingerprint,
    queryVector,
    embedChunks,
    embedCandidate,
  };
}
