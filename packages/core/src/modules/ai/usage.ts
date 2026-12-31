import { checkHubAdmin, hubBindings, hubModel, routeModels } from "./hub.js";
import { readsPaused, writesPaused } from "./embedding-rebuild.js";
import { randomUUID } from "node:crypto";
import type { DB } from "../../../../db/src/index.js";
import { databaseDriver, transact } from "../../../../db/src/transactions.js";
import {
  embeddingDimensions,
  embeddingEndpointHash,
  embeddingFingerprint,
  embeddingIndexVersion,
  embeddingModelIssue,
  runtimeEmbeddingFingerprint,
} from "./embeddings.js";
import { fail } from "../../shared/errors.js";
import { requireCapability } from "../access/operation-policy.js";
import { checkOperation } from "../../shared/plugin-services.js";
import { emitIntegrationEvent } from "../automation/events.js";
import {
  aiConfig,
  rerankModel,
  lockAIUser,
  requireInferenceModel,
  requireImageModel,
  displayModel,
  modelUsageRates,
} from "./config.js";

type ProviderUsage = {
  input: number;
  output: number;
  cached?: number;
  images?: number;
  raw?: unknown;
};
export type AssistantAttributionSlot =
  "chat" | "embedding" | "rerank" | "vision" | "search_summary";
export type AssistantAttributionBase = {
  version: 1;
  assistantId: string;
  assistantVersion: string;
  slot: AssistantAttributionSlot;
  turnAttemptId: string;
};
type AssistantAttribution = AssistantAttributionBase & {
  providerAttemptId: string;
};
const attributionSlots = new Set<AssistantAttributionSlot>([
  "chat",
  "embedding",
  "rerank",
  "vision",
  "search_summary",
]);
function validAttribution(value: AssistantAttributionBase) {
  return (
    !!value &&
    value.version === 1 &&
    typeof value.assistantId === "string" &&
    value.assistantId.length > 0 &&
    value.assistantId.length <= 128 &&
    typeof value.assistantVersion === "string" &&
    value.assistantVersion.length > 0 &&
    value.assistantVersion.length <= 64 &&
    attributionSlots.has(value.slot) &&
    typeof value.turnAttemptId === "string" &&
    value.turnAttemptId.length > 0 &&
    value.turnAttemptId.length <= 128
  );
}
export function providerAttemptAttribution(
  base: AssistantAttributionBase,
): AssistantAttribution {
  if (!validAttribution(base)) throw new Error("invalid assistant attribution");
  return { ...base, providerAttemptId: randomUUID() };
}
function recordValue(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export function parseModelSnapshot(value: unknown): Record<string, any> {
  if (typeof value !== "string") return {};
  try {
    return recordValue(JSON.parse(value));
  } catch {
    return {};
  }
}
export function publicModelSnapshot(snapshot: unknown) {
  const safe = recordValue(snapshot);
  const allowed = [
    "id",
    "model",
    "provider",
    "displayName",
    "callKind",
    "usageRates",
    "inputRate",
    "outputRate",
    "imageRate",
  ] as const;
  return Object.fromEntries(
    allowed
      .filter((key) => Object.prototype.hasOwnProperty.call(safe, key))
      .map((key) => [key, safe[key]]),
  );
}
type UsageRates = ReturnType<typeof modelUsageRates>;
const precise = (value: number) => Math.round(value * 1_000_000) / 1_000_000;
function ratedUsage(
  usage: Pick<ProviderUsage, "input" | "output" | "cached" | "images">,
  rates: UsageRates,
  callKind: "chat" | "image" | "embedding" | "rerank",
) {
  if (callKind === "image") {
    const image = precise((usage.images ?? 0) * rates.image);
    return { input: 0, output: 0, cached: 0, image, total: image };
  }
  const input = precise(usage.input * rates.input);
  const output = precise(usage.output * rates.output);
  const cached = precise(
    Math.min(usage.input, usage.cached ?? 0) * rates.input,
  );
  return { input, output, cached, image: 0, total: precise(input + output) };
}

export function aiPeriods(timezone: string, at = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const value = (key: string) => parts.find((p) => p.type === key)!.value;
  const date = `${value("year")}-${value("month")}-${value("day")}`;
  const monday = new Date(`${date}T12:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return {
    day: date,
    week: monday.toISOString().slice(0, 10),
    month: date.slice(0, 7),
  };
}

/** Opens an actual provider attempt and snapshots usage rates; commercial balances and quotas remain external. */
export async function beginCall(
  db: DB,
  userId: string,
  modelId: string,
  jobId: string | null,
  inputUpper: number,
  outputUpper: number,
  imageCount?: number,
  imageSize?: string,
  attribution?: AssistantAttributionBase,
) {
  return reserveCall(
    db,
    userId,
    modelId,
    jobId,
    inputUpper,
    outputUpper,
    imageCount,
    imageSize,
    undefined,
    attribution,
  );
}

// Indexing is a site operation. It must never charge a document owner or
// create an ai_users profile. Query calls keep the requesting user's identity.
const searchIndexer = "site:search-index";
type ActiveEmbedding = {
  revision: number;
  generation: number;
  fingerprint: string;
};
type CandidateLease = { operationId: string; leaseToken: string };

export function beginEmbeddingCall(
  db: DB,
  userId: string | null,
  modelId: string,
  active: ActiveEmbedding,
  inputUpper: number,
  attribution?: AssistantAttributionBase,
) {
  return reserveCall(
    db,
    userId ?? searchIndexer,
    modelId,
    null,
    inputUpper,
    0,
    undefined,
    undefined,
    { kind: "embedding", active },
    attribution,
  );
}

function staleEmbedding(): never {
  return fail(409, "向量模型配置已变化", { code: "search_embedding_stale" });
}

/** Only the active rebuild worker may use a model outside the live slot.
 * Revalidate inside every reservation transaction and before returning work. */
export async function candidateEmbeddingModel(db: DB, lease: CandidateLease) {
  const query = db
    .selectFrom("ai_hub_embedding_rebuilds")
    .selectAll()
    .where("id", "=", lease.operationId)
    .where("active_key", "=", "system")
    .where("lease_token", "=", lease.leaseToken)
    .where("status", "in", ["building", "draining"]);
  const row = await (
    db.isTransaction && databaseDriver(db) === "postgres"
      ? query.forShare()
      : query
  ).executeTakeFirst();
  if (!row?.lease_until || !lease.leaseToken) staleEmbedding();
  await checkHubAdmin(db, row.actor_id);
  const settings = await db
    .selectFrom("search_settings")
    .select(["endpoint", "index_name", "embedding_model_id"])
    .where("id", "=", "system")
    .where("enabled", "=", 1)
    .where("generation", "=", row.generation)
    .executeTakeFirst();
  const { embedding } = await hubBindings(db, ["embedding"]);
  if (
    !settings ||
    embeddingEndpointHash(settings.endpoint, settings.index_name) !==
      row.endpoint_hash ||
    embedding?.revision !== row.slot_revision ||
    (embedding.modelId ?? settings.embedding_model_id) !== row.old_model_id
  )
    staleEmbedding();
  const model = await hubModel(db, row.target_model_id, "embedding");
  const fingerprint = embeddingFingerprint(model);
  if (
    fingerprint !== row.target_fingerprint ||
    embeddingIndexVersion(fingerprint) !== row.target_version ||
    embeddingDimensions(model) !== row.dimensions ||
    !(Date.parse(row.lease_until) > Date.now())
  )
    staleEmbedding();
  return model;
}

export function beginCandidateEmbeddingCall(
  db: DB,
  lease: CandidateLease,
  modelId: string,
  inputUpper: number,
  attribution?: AssistantAttributionBase,
) {
  return reserveCall(
    db,
    searchIndexer,
    modelId,
    null,
    inputUpper,
    0,
    undefined,
    undefined,
    { kind: "embedding", lease },
    attribution,
  );
}

type RerankPurpose = "retrieve" | "query";
export function beginRerankCall(
  db: DB,
  userId: string,
  modelId: string,
  purpose: RerankPurpose,
  inputUpper: number,
  jobId?: string,
  attribution?: AssistantAttributionBase,
) {
  return reserveCall(
    db,
    userId,
    modelId,
    jobId ?? null,
    inputUpper,
    0,
    undefined,
    undefined,
    {
      kind: "rerank",
      purpose,
    },
    attribution,
  );
}

async function requireRerankModel(
  db: DB,
  userId: string,
  id: string,
  purpose: RerankPurpose,
) {
  const selected = await db
    .selectFrom("search_settings")
    .select("rerank_model_id")
    .where("id", "=", "system")
    .where("enabled", "=", 1)
    .where(purpose === "query" ? "rag_query_enabled" : "rag_enabled", "=", 1)
    .executeTakeFirst();
  const config = await routeModels(db, await aiConfig(db), ["rerank"]);
  const model = rerankModel(config, id);
  if (
    !selected ||
    (config.bindings.rerank?.modelId ?? selected.rerank_model_id) !== id ||
    !model
  )
    fail(409, "重排模型配置已变化", { code: "model_config_changed" });
  await requireCapability(db, userId, "ai.rag");
  await requireCapability(
    db,
    userId,
    purpose === "query" ? "rag.query" : "rag.retrieve",
  );
  if (purpose === "query") await requireCapability(db, userId, "ai.create");
  return { config, model };
}

type EmbeddingAttempt =
  | { kind: "embedding"; active: ActiveEmbedding }
  | { kind: "embedding"; lease: CandidateLease };

async function requireEmbeddingModel(
  db: DB,
  id: string,
  attempt: EmbeddingAttempt,
  indexing: boolean,
) {
  if ("lease" in attempt) {
    if (!indexing) staleEmbedding();
    const model = await candidateEmbeddingModel(db, attempt.lease);
    if (model.id !== id) staleEmbedding();
    return { model, config: await aiConfig(db) };
  }
  if (await (indexing ? writesPaused(db) : readsPaused(db))) staleEmbedding();
  const { revision, generation, fingerprint } = attempt.active;
  const config = await routeModels(db, await aiConfig(db), ["embedding"]);
  const model = config.models.find((item) => item.id === id);
  const selected = await db
    .selectFrom("search_settings")
    .select(["embedding_model_id", "chunk_index_version"])
    .where("id", "=", "system")
    .where("enabled", "=", 1)
    .where("generation", "=", generation)
    .executeTakeFirst();
  if (
    !model ||
    config.revision !== revision ||
    !selected ||
    (config.bindings.embedding?.modelId ?? selected.embedding_model_id) !==
      id ||
    runtimeEmbeddingFingerprint(model, selected.chunk_index_version) !==
      fingerprint ||
    (selected.chunk_index_version !== null &&
      selected.chunk_index_version !== embeddingIndexVersion(fingerprint)) ||
    embeddingModelIssue(config, model)
  )
    staleEmbedding();
  return { config, model };
}

async function reserveCall(
  db: DB,
  userId: string,
  modelId: string,
  jobId: string | null,
  inputUpper: number,
  outputUpper: number,
  imageCount?: number,
  imageSize?: string,
  search?: EmbeddingAttempt | { kind: "rerank"; purpose: RerankPurpose },
  attribution?: AssistantAttributionBase,
) {
  const id = randomUUID();
  return transact(db, async (tx) => {
    if (userId !== searchIndexer) await lockAIUser(tx, userId);
    const { model, config } =
      search?.kind === "rerank"
        ? await requireRerankModel(tx, userId, modelId, search.purpose)
        : search?.kind === "embedding"
          ? await requireEmbeddingModel(
              tx,
              modelId,
              search,
              userId === searchIndexer,
            )
          : await (
              imageCount === undefined
                ? requireInferenceModel
                : requireImageModel
            )(tx, userId, modelId);
    if (jobId) {
      const job = await tx
        .selectFrom("ai_jobs")
        .select(["status", "cancelled"])
        .where("id", "=", jobId)
        .where("user_id", "=", userId)
        .executeTakeFirst();
      if (!job || job.cancelled || job.status !== "running")
        fail(409, "任务已停止");
    }
    await checkOperation(tx, userId, "ai.call", {
      callId: id,
      modelId,
      jobId,
      inputUpper,
      outputUpper,
      images: imageCount ?? 0,
      imageSize: imageSize ?? null,
    });
    const now = new Date().toISOString();
    const callKind =
      search?.kind ?? (imageCount === undefined ? "chat" : "image");
    const rates = modelUsageRates(model);
    await tx
      .insertInto("ai_calls")
      .values({
        id,
        user_id: userId,
        job_id: jobId,
        model_id: modelId,
        model_snapshot: JSON.stringify({
          id: model.id,
          model: model.model,
          provider: model.provider,
          displayName: displayModel(config, model),
          callKind,
          usageRates: rates,
          ...(attribution
            ? { assistantAttribution: providerAttemptAttribution(attribution) }
            : {}),
        }),
        periods: JSON.stringify(aiPeriods("UTC")),
        state: "reserved",
        input_tokens: 0,
        output_tokens: 0,
        cached_tokens: 0,
        usage: JSON.stringify({
          known: false,
          estimate: {
            provider: {
              input: inputUpper,
              output: outputUpper,
              images: imageCount ?? 0,
            },
            rated: ratedUsage(
              { input: inputUpper, output: outputUpper, images: imageCount },
              rates,
              callKind,
            ),
          },
          imageSize,
        }),
        created_at: now,
        updated_at: now,
      })
      .execute();
    return { id, model };
  });
}
const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
export async function settleCall(
  db: DB,
  id: string,
  usage: ProviderUsage | null,
  state = "confirmed",
) {
  return transact(db, async (tx) => {
    const first = await tx
      .selectFrom("ai_calls")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    // Site attempts have no ai_users row. The serializable transaction
    // protects their single call row and retries competing settlements.
    if (first.user_id !== searchIndexer) await lockAIUser(tx, first.user_id);
    const call = await tx
      .selectFrom("ai_calls")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    if (!["reserved", "pending"].includes(call.state)) return;
    if (!usage) {
      await tx
        .updateTable("ai_calls")
        .set({ state: "pending", updated_at: new Date().toISOString() })
        .where("id", "=", id)
        .execute();
      return;
    }
    const raw = usage.raw as Record<string, any> | undefined;
    const providerMetrics = {
      input: count(usage.input),
      output: count(usage.output),
      cached: count(usage.cached),
      images: count(usage.images),
      cacheWrite: count(
        raw?.inputTokenDetails?.cacheWriteTokens ??
          raw?.cache_creation_input_tokens,
      ),
      reasoning: count(
        raw?.outputTokenDetails?.reasoningTokens ??
          raw?.output_tokens_details?.reasoning_tokens,
      ),
      inputAudio: count(raw?.input_tokens_details?.audio_tokens),
      outputAudio: count(raw?.output_tokens_details?.audio_tokens),
    };
    const snapshot = parseModelSnapshot(call.model_snapshot);
    const rates: UsageRates = snapshot.usageRates ?? {
      input: snapshot.inputRate ?? 1,
      output: snapshot.outputRate ?? 1,
      image: snapshot.imageRate ?? 1,
    };
    const callKind = snapshot.callKind === "image" ? "image" : "chat";
    const metrics = ratedUsage(usage, rates, callKind);
    await tx
      .updateTable("ai_calls")
      .set({
        state,
        input_tokens: providerMetrics.input ?? 0,
        output_tokens: providerMetrics.output ?? 0,
        cached_tokens: providerMetrics.cached ?? 0,
        usage: JSON.stringify({
          known: true,
          metrics,
          providerMetrics,
          rates,
          ...(usage.raw !== undefined ? { raw: usage.raw } : {}),
        }),
        updated_at: new Date().toISOString(),
      })
      .where("id", "=", id)
      .execute();
    await emitIntegrationEvent(tx, "ai.usage.recorded", {
      callId: id,
      userId: call.user_id,
      modelId: call.model_id,
      jobId: call.job_id,
      state,
      metrics,
      units: "rated_tokens",
      provider: {
        metrics: providerMetrics,
        units:
          callKind === "image"
            ? { images: "image" }
            : { input: "token", output: "token", cached: "token" },
      },
    });
  });
}
export async function usageSummary(db: DB, userId: string) {
  const config = await aiConfig(db);
  const periods = aiPeriods("UTC");
  const calls = await db
    .selectFrom("ai_calls")
    .selectAll()
    .where("user_id", "=", userId)
    .where(
      "created_at",
      ">=",
      new Date(Date.now() - 40 * 86400000).toISOString(),
    )
    .orderBy("created_at", "desc")
    .execute();
  return {
    periods,
    tokens: Object.fromEntries(
      (["day", "week", "month"] as const).map((period) => [
        period,
        calls
          .filter(
            (c) =>
              JSON.parse(c.periods)[period] === periods[period] &&
              c.state !== "site_test",
          )
          .reduce(
            (total, c) => {
              const detail = JSON.parse(c.usage);
              const snapshot = parseModelSnapshot(c.model_snapshot);
              const rates: UsageRates = detail.rates ??
                snapshot.usageRates ?? {
                  input: snapshot.inputRate ?? 1,
                  output: snapshot.outputRate ?? 1,
                  image: snapshot.imageRate ?? 1,
                };
              const metrics = detail.known
                ? typeof detail.metrics?.total === "number"
                  ? detail.metrics
                  : ratedUsage(
                      {
                        input: c.input_tokens,
                        output: c.output_tokens,
                        cached: c.cached_tokens,
                        images:
                          detail.providerMetrics?.images ??
                          detail.metrics?.images,
                      },
                      rates,
                      snapshot.callKind === "image" ? "image" : "chat",
                    )
                : { input: 0, output: 0, cached: 0, image: 0, total: 0 };
              return {
                input: precise(total.input + metrics.input),
                output: precise(total.output + metrics.output),
                cached: precise(total.cached + metrics.cached),
                image: precise(total.image + (metrics.image ?? 0)),
                total: precise(total.total + metrics.total),
              };
            },
            { input: 0, output: 0, cached: 0, image: 0, total: 0 },
          ),
      ]),
    ),
    calls: calls.slice(0, 100).map((c) => {
      const detail = JSON.parse(c.usage);
      const snapshot = parseModelSnapshot(c.model_snapshot);
      const rates: UsageRates = detail.rates ??
        snapshot.usageRates ?? {
          input: snapshot.inputRate ?? 1,
          output: snapshot.outputRate ?? 1,
          image: snapshot.imageRate ?? 1,
        };
      const providerMetrics =
        detail.providerMetrics ??
        (detail.known
          ? {
              input: c.input_tokens,
              output: c.output_tokens,
              cached: c.cached_tokens,
              images: detail.metrics?.images,
            }
          : null);
      const metrics = detail.known
        ? typeof detail.metrics?.total === "number"
          ? detail.metrics
          : ratedUsage(
              providerMetrics,
              rates,
              snapshot.callKind === "image" ? "image" : "chat",
            )
        : null;
      return {
        id: c.id,
        jobId: c.job_id,
        modelId: c.model_id,
        model:
          snapshot.displayName ??
          (config.display === "alias" ? snapshot.alias : snapshot.model) ??
          "unknown",
        input: metrics?.input ?? null,
        output: metrics?.output ?? null,
        cached: metrics?.cached ?? null,
        image: metrics?.image ?? null,
        total: metrics?.total ?? null,
        images: providerMetrics?.images ?? null,
        metrics,
        callKind: snapshot.callKind ?? "chat",
        state: c.state,
        createdAt: c.created_at,
      };
    }),
  };
}
