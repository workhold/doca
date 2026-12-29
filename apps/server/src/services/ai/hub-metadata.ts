import { transact } from "@db/transactions.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  checkHubAdmin,
  createHubEntry,
  hubSlot,
  type HubSlot,
} from "@core/modules/ai/hub.js";
import {
  aiProviders,
  embeddingSource,
  supportsRerank,
} from "@core/modules/ai/providers.js";
import { fail } from "@core/shared/errors.js";
import type { DB } from "@db/index.js";
import { bundledSnapshot } from "./hub-metadata-snapshot.js";

const source = "models.dev";
const maxBytes = 16 * 1024 * 1024;
const ttl = 30 * 24 * 60 * 60 * 1000;
const providerIds = aiProviders.map((p) => p.id);
const modelId = createHubEntry.shape.model;
const context = z.number().int().positive().max(100_000_000);
const modelsSchema = z
  .array(
    z
      .object({
        provider: z.enum(providerIds),
        sourceProvider: z.enum([...providerIds, "stepping-stone"]),
        model: modelId,
        capabilities: z.array(hubSlot).min(1).max(5),
        context,
        tools: z.boolean(),
      })
      .strict(),
  )
  .min(1)
  .max(2048);

export type HubMetadata = {
  revision: number;
  source: typeof source;
  status: "verified" | "stale";
  version: string;
  provenance: "bundled" | "refresh";
  fetchedAt: string;
  expiresAt: string;
  payloadHash: string;
  models: z.infer<typeof modelsSchema>;
};

const digest = (payload: string) =>
  createHash("sha256").update(payload).digest("hex");
function invalid(): never {
  fail(500, "Invalid AI Hub metadata snapshot");
}

function snapshot(
  models: HubMetadata["models"],
  provenance: HubMetadata["provenance"],
  fetchedAt: string,
  revision: number,
): HubMetadata {
  const payloadHash = digest(JSON.stringify(models));
  const expires = Date.parse(fetchedAt) + ttl;
  return {
    revision,
    source,
    status: Date.now() >= expires ? "stale" : "verified",
    provenance,
    version: provenance + ":" + payloadHash,
    fetchedAt,
    expiresAt: new Date(expires).toISOString(),
    payloadHash,
    models,
  };
}

export async function hubMetadata(db: DB): Promise<HubMetadata> {
  const row = await db
    .selectFrom("ai_hub_catalog")
    .selectAll()
    .where("id", "=", source)
    .executeTakeFirst();
  if (!row) {
    const result = snapshot(
      modelsSchema.parse(bundledSnapshot.models),
      "bundled",
      bundledSnapshot.fetchedAt,
      0,
    );
    if (result.payloadHash !== bundledSnapshot.payloadHash) invalid();
    return result;
  }
  if (
    row.source !== source ||
    row.schema_version !== 1 ||
    row.credential_ref !== null ||
    !["verified", "stale"].includes(row.status) ||
    !z.iso.datetime().safeParse(row.fetched_at).success ||
    digest(row.payload) !== row.payload_hash
  )
    invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.payload);
  } catch {
    invalid();
  }
  const models = modelsSchema.safeParse(parsed);
  if (!models.success) invalid();
  const result = snapshot(
    models.data,
    row.catalog_version.startsWith("bundled:") ? "bundled" : "refresh",
    row.fetched_at,
    row.revision,
  );
  if (
    row.catalog_version !== result.version ||
    row.expires_at !== result.expiresAt
  )
    invalid();
  if (row.status === "stale") result.status = "stale";
  return result;
}

// Explicit projection. Neither provider hosts, request templates, SDK names nor
// prices can come from the public directory. Only Doca presets are addressable.
const providerRecord = z.object({
  id: z.string(),
  models: z.record(z.string(), z.unknown()),
});
const hint = z.object({
  id: modelId,
  type: z.string().optional(),
  status: z.string().optional(),
});
const details = z.object({
  modalities: z.object({
    input: z.array(z.string()),
    output: z.array(z.string()),
  }),
  tool_call: z.boolean(),
  limit: z.object({ context }),
});
function project(value: unknown) {
  const data = z.record(z.string(), z.unknown()).parse(value);
  const models: HubMetadata["models"] = [];
  for (const sourceProvider of [...providerIds, "stepping-stone"] as const) {
    const raw = data[sourceProvider];
    if (raw === undefined) continue;
    const group = providerRecord.parse(raw);
    if (group.id !== sourceProvider) throw new Error("Incorrect provider ID");
    // BGE reference entries use a generic compatible adapter. Their source
    // does not become a new configured provider or an authorized destination.
    const provider =
      sourceProvider === "stepping-stone" ? "compatible" : sourceProvider;
    for (const [model, item] of Object.entries(group.models)) {
      // OpenRouter also publishes mutable family aliases outside Doca's model ID grammar.
      if (sourceProvider === "openrouter" && model.startsWith("~")) continue;
      const { id, type = "chat", status } = hint.parse(item);
      if (id !== model) throw new Error("Incorrect model ID");
      if (
        status === "deprecated" ||
        (type === "embedding" && !embeddingSource(provider)) ||
        (type === "reranking" && !supportsRerank(provider)) ||
        !["chat", "embedding", "reranking"].includes(type)
      )
        continue;
      const { modalities, limit, tool_call } = details.parse(item);
      if (
        !modalities.input.includes("text") ||
        !modalities.output.includes("text")
      )
        continue;
      const capabilities: HubSlot[] = [];
      if (type === "embedding") capabilities.push("embedding");
      else if (type === "reranking") capabilities.push("rerank");
      else {
        if (tool_call) capabilities.push("chat");
        if (modalities.input.includes("image")) capabilities.push("vision");
        capabilities.push("search_summary");
      }
      models.push({
        provider,
        sourceProvider,
        model,
        capabilities,
        context: limit.context,
        tools: tool_call,
      });
      if (models.length > 2048) throw new Error("Oversized metadata catalog");
    }
  }
  models.sort((a, b) => {
    const left = a.provider + "|" + a.sourceProvider + "|" + a.model;
    const right = b.provider + "|" + b.sourceProvider + "|" + b.model;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return modelsSchema.parse(models);
}

async function download(fetcher: typeof fetch) {
  const response = await fetcher("https://models.dev/api.json", {
    redirect: "error",
    signal: AbortSignal.timeout(30000),
  });
  if (
    response.status !== 200 ||
    !response.body ||
    Number(response.headers.get("content-length")) > maxBytes
  ) {
    await response.body?.cancel();
    throw new Error("Metadata refresh rejected");
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error("Oversized metadata response");
    parts.push(chunk);
  }
  return project(
    JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts)),
    ),
  );
}

function conflict(): never {
  fail(409, "AI Hub metadata changed", { code: "model_config_changed" });
}

export async function refreshHubMetadata(
  db: DB,
  revision: number,
  fetcher: typeof fetch = fetch,
  actor?: string,
): Promise<HubMetadata> {
  const current = await hubMetadata(db);
  if (current.revision !== revision) conflict();
  let next: HubMetadata;
  try {
    const models = await download(fetcher);
    next = snapshot(models, "refresh", new Date().toISOString(), revision + 1);
  } catch {
    next = { ...current, status: "stale", revision: revision + 1 };
  }
  // No DB lock spans a network call. A late success OR failure must never
  // replace a newer snapshot, including two simultaneous first refreshes.
  const row = {
    id: source,
    schema_version: 1,
    catalog_version: next.version,
    source,
    fetched_at: next.fetchedAt,
    expires_at: next.expiresAt,
    status: next.status,
    payload_hash: next.payloadHash,
    payload: JSON.stringify(next.models),
    revision: next.revision,
    updated_at: new Date().toISOString(),
    credential_ref: null,
  };
  return transact(db, async (tx) => {
    if (actor) await checkHubAdmin(tx, actor);
    const written =
      revision === 0
        ? await tx
            .insertInto("ai_hub_catalog")
            .values(row)
            .onConflict((oc) => oc.column("id").doNothing())
            .returning("id")
            .executeTakeFirst()
        : await tx
            .updateTable("ai_hub_catalog")
            .set(row)
            .where("id", "=", source)
            .where("revision", "=", revision)
            .returning("id")
            .executeTakeFirst();
    if (!written) conflict();
    if (actor)
      await securityAudit(tx, actor, null, "ai.hub_metadata_refreshed", {
        revision: next.revision,
        status: next.status,
      });
    return next;
  });
}
