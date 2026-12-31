import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { DB, Schema } from "../../../../db/src/schema.js";
import { createCredentialCipher } from "../../shared/credential-cipher.js";
import { fail } from "../../shared/errors.js";
import { securityAudit } from "../identity/accounts.js";
import type { AIModel, AIConfig } from "./config.js";
import {
  allowedOrigin,
  canonicalOrigin,
  gatewayBase,
  standardBase,
} from "./gateway.js";
import {
  aiProviders,
  embeddingSource,
  supportsRerank,
  providerPreset,
} from "./providers.js";
import { databaseDriver, transact } from "../../../../db/src/transactions.js";

export const hubSlots = [
  "chat",
  "embedding",
  "rerank",
  "vision",
  "image_generation",
  "search_summary",
] as const;
export const hubSlot = z.enum(hubSlots);
export type HubSlot = z.infer<typeof hubSlot>;
export const gateways = [
  "magpie",
  "new-api",
  "bifrost",
  "litellm",
  "openai-compatible",
] as const;
// The colon excludes collisions with the legacy modelSchema ID alphabet.
export const hubId = z.string().regex(/^hub:[0-9a-f-]{36}$/);
const rate = z
  .number()
  .min(0)
  .max(1000)
  .refine((v) => Math.abs(v * 1e6 - Math.round(v * 1e6)) < 0.000001);
export const hubUpstreamId = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_][a-zA-Z0-9._:/@+-]*$/)
  .refine((s) => !s.split("/").some((v) => !v || v === "." || v === ".."));
const entry = z
  .object({
    source: z.enum(["direct", "gateway"]),
    gateway: z.enum(gateways).optional(),
    provider: z.enum(aiProviders.map((p) => p.id)),
    origin: z.string().max(512),
    basePath: z.string().max(200).optional(),
    model: hubUpstreamId,
    alias: z.string().trim().min(1).max(80),
    capabilities: z.array(hubSlot).min(1).max(6),
    dimensions: z.number().int().min(1).max(65536).optional(),
    apiMode: z.enum(["chat", "responses"]).optional(),
    apiVersion: z
      .string()
      .regex(/^[a-zA-Z0-9_.-]{1,60}$/)
      .optional(),
    maxInput: z.number().int().min(1000).max(10000000).default(8192),
    maxOutput: z.number().int().min(32).max(1000000).default(1024),
    inputRate: rate.default(1),
    outputRate: rate.default(1),
  })
  .strict();
export const createHubEntry = entry.extend({
  apiKey: z
    .string()
    .min(1)
    .max(8000)
    .regex(/^[\x21-\x7e]+$/)
    .optional(),
});
type Entry = z.infer<typeof entry>;
export type HubCatalogModel = Entry & {
  id: string;
  revision: number;
  hasKey: boolean;
  credentialRef: string | null;
};
export type HubBinding = { modelId: string | null; revision: number };

function invalid(): never {
  return fail(400, "ai_hub_invalid_model");
}
function validate(data: Entry, hasKey: boolean) {
  const origin = canonicalOrigin(data.origin);
  const preset = providerPreset(data.provider);
  const gateway = data.source === "gateway";
  if (
    !origin ||
    gateway !== !!data.gateway ||
    (gateway && !["compatible", "openai"].includes(data.provider))
  )
    invalid();
  const builtin =
    !gateway && preset.baseUrl.startsWith("https:")
      ? new URL(preset.baseUrl)
      : undefined;
  const basePath = gateway
    ? gatewayBase(origin, data.basePath).basePath
    : (data.basePath ?? builtin?.pathname ?? "").replace(/\/$/, "");
  if (
    !gateway &&
    ((origin !== builtin?.origin && !allowedOrigin(origin)) ||
      (basePath &&
        !standardBase.test(basePath) &&
        basePath !== builtin?.pathname))
  )
    invalid();
  const { capabilities: c, provider } = data;
  const embedding = c.includes("embedding"),
    rerank = c.includes("rerank");
  if (
    (provider !== "ollama" && !hasKey) ||
    new Set(c).size !== c.length ||
    ((embedding || rerank) && c.length !== 1) ||
    (embedding && !embeddingSource(provider)) ||
    embedding !== !!data.dimensions ||
    (rerank && !supportsRerank(provider)) ||
    (data.apiVersion && provider !== "azure") ||
    (data.apiMode === "responses" &&
      !gateway &&
      !["openai", "azure"].includes(preset.protocol))
  )
    invalid();
  return { ...data, origin, basePath };
}
function hash(payload: string) {
  return createHash("sha256").update(payload).digest("hex");
}
type Row = Schema["ai_hub_catalog"];
function decoded(row: Row) {
  if (
    row.schema_version !== 1 ||
    row.status !== "configured" ||
    hash(row.payload) !== row.payload_hash
  )
    fail(503, "ai_hub_catalog_invalid");
  let raw: unknown;
  try {
    raw = JSON.parse(row.payload);
  } catch {
    fail(503, "ai_hub_catalog_invalid");
  }
  const parsed = entry.safeParse(raw);
  if (!parsed.success) fail(503, "ai_hub_catalog_invalid");
  return parsed.data;
}
export function catalogDTO(row: Row): HubCatalogModel {
  return {
    ...decoded(row),
    id: row.id,
    revision: row.revision,
    hasKey: !!row.credential_ref,
    credentialRef: row.credential_ref,
  };
}
function binding(id: string, hash: string, ref: string) {
  return { pluginId: id + "|" + hash, credentialId: ref, revision: 1 };
}
// Catalog entries are immutable. Rotation creates a fresh entry and probes it
// before a slot compare-and-set. Credentials cannot be rebound to another URL.
export async function addHubEntry(
  db: DB,
  actor: string,
  input: z.infer<typeof createHubEntry>,
) {
  const { apiKey, ...params } = input;
  const data = validate(params, !!apiKey);
  const id = "hub:" + randomUUID(),
    now = new Date().toISOString(),
    payload = JSON.stringify(data);
  const row: Row = {
    id,
    schema_version: 1,
    catalog_version: "1",
    source: data.source,
    fetched_at: now,
    expires_at: null,
    status: "configured",
    payload_hash: hash(payload),
    payload,
    revision: 1,
    updated_at: now,
    credential_ref: apiKey ? randomUUID() : null,
  };
  return transact(db, async (tx) => {
    await checkHubAdmin(tx, actor);
    if (apiKey && row.credential_ref) {
      const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
      try {
        const sealed = cipher.seal(
          binding(id, row.payload_hash, row.credential_ref),
          apiKey,
        );
        await tx
          .insertInto("ai_hub_credentials")
          .values({
            id: row.credential_ref,
            revision: 1,
            created_at: now,
            sealed: JSON.stringify(sealed),
          })
          .execute();
      } finally {
        cipher.dispose();
      }
    }
    await tx.insertInto("ai_hub_catalog").values(row).execute();
    await securityAudit(tx, actor, null, "ai.hub_model_created", {
      id,
      source: data.source,
    });
    return catalogDTO(row);
  });
}
async function loadEntry(db: DB, id: string) {
  const row = await db
    .selectFrom("ai_hub_catalog")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row) fail(404, "ai_hub_model_missing");
  return row;
}

async function openKey(db: DB, row: Row) {
  let apiKey: string | null = null;
  if (row.credential_ref) {
    const key = await db
      .selectFrom("ai_hub_credentials")
      .selectAll()
      .where("id", "=", row.credential_ref)
      .executeTakeFirstOrThrow();
    const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
    try {
      apiKey = cipher.open(
        binding(row.id, row.payload_hash, key.id),
        JSON.parse(key.sealed),
      );
    } catch {
      fail(503, "ai_hub_credential_unavailable");
    } finally {
      cipher.dispose();
    }
  }
  return apiKey;
}

const discoveryTarget = z.union([
  z.object({ modelId: hubId }).strict(),
  z
    .object({
      gateway: z.enum(gateways),
      origin: entry.shape.origin,
      basePath: entry.shape.basePath,
      apiKey: createHubEntry.shape.apiKey.unwrap(),
    })
    .strict(),
]);

/** Internal only. A stored key can only accompany its own authenticated base. */
export async function resolveGatewayAccess(db: DB, input: unknown) {
  const parsed = discoveryTarget.safeParse(input);
  if (!parsed.success) invalid();
  const data = parsed.data;
  if ("modelId" in data) {
    const row = await loadEntry(db, data.modelId);
    const desc = validate(decoded(row), !!row.credential_ref);
    if (desc.source !== "gateway") invalid();
    const apiKey = await openKey(db, row);
    if (!apiKey) invalid();
    return { baseUrl: desc.origin + desc.basePath, apiKey };
  }
  const { origin, basePath } = gatewayBase(data.origin, data.basePath);
  return { baseUrl: origin + basePath, apiKey: data.apiKey };
}

export async function hubModel(
  db: DB,
  id: string,
  slot: HubSlot,
  metadataOnly = false,
): Promise<AIModel> {
  const writable = await (db as any)
    .selectFrom("ai_hub_models")
    .select("id")
    .where("id", "=", id)
    .executeTakeFirst();
  if (writable) {
    const { unifiedRuntimeModel } = await import("./hub-unification.js");
    const model = await unifiedRuntimeModel(db, id);
    if (!model.embedding && slot === "embedding") invalid();
    if (!model.rerank && slot === "rerank") invalid();
    if (slot === "vision" && !model.vision) invalid();
    if (slot === "image_generation" && !model.imageGeneration) invalid();
    if (slot === "chat" && !model.tools) invalid();
    // Only the image grant participates in image billing. A multi-purpose
    // model bound to chat must remain eligible for text inference.
    if (slot !== "image_generation" && model.imageGeneration)
      return { ...model, imageGeneration: false, imageProfile: undefined, imageSize: undefined };
    return model;
  }
  const row = await loadEntry(db, id);
  const d = metadataOnly
    ? decoded(row)
    : validate(decoded(row), !!row.credential_ref);
  if (!d.capabilities.includes(slot)) invalid();
  const apiKey = metadataOnly ? null : await openKey(db, row);
  return {
    id,
    vendorId: id,
    gateway: d.source === "gateway",
    provider: d.provider,
    baseUrl: d.origin + d.basePath,
    apiKey,
    model: d.model,
    alias: d.alias,
    apiMode:
      d.apiMode ??
      (["openai", "azure"].includes(d.provider) ? "responses" : "chat"),
    embeddingApi: d.source === "gateway" ? "openai" : undefined,
    apiVersion: d.apiVersion,
    enabled: true,
    tools: slot === "chat",
    vision: slot === "vision",
    imageGeneration: slot === "image_generation",
    embedding: slot === "embedding",
    rerank: slot === "rerank",
    embeddingDimensions: d.dimensions,
    maxInput: d.maxInput,
    maxOutput: d.maxOutput,
    inputRate: d.inputRate,
    outputRate: d.outputRate,
  };
}

export async function hubBindings(db: DB, slots: readonly HubSlot[]) {
  const rows = await db
    .selectFrom("ai_hub_slots")
    .selectAll()
    .where("slot", "in", slots)
    .execute();
  const bindings: Partial<Record<HubSlot, HubBinding>> = {};
  for (const slot of slots) {
    const row = rows.find((r) => r.slot === slot);
    bindings[slot] = {
      modelId: row?.hub_model_id ?? row?.model_id ?? null,
      revision: row?.revision ?? 0,
    };
  }
  return bindings;
}

// A runtime-only overlay. aiConfig(), its save path and the admin vendor form
// must never see decrypted Hub keys or serialize a Hub model into old settings.
export async function routeModels<T extends AIConfig>(
  db: DB,
  config: T,
  slots: readonly HubSlot[],
  onlyId?: string,
) {
  const bindings = await hubBindings(db, slots);
  const models = [...config.models],
    vendors = [...config.vendors];
  const primaryChatId = bindings.chat?.modelId;
  function attach(model: AIModel, id: string) {
    models.push({ ...model, id, vendorId: id });
    vendors.push({
      id,
      name: model.alias,
      provider: model.provider!,
      baseUrl: model.baseUrl,
      apiKey: null,
      enabled: true,
    });
  }
  const imageToolModels = { ...(config.imageToolModels ?? {}) };
  for (const slot of slots) {
    const current = bindings[slot];
    if (!current?.modelId) continue;
    // Model IDs travel through sessions and jobs. Scope inference IDs to the
    // exact grant so a revoke/rebind cannot revive an old request. Search has
    // separate admission and a durable vector identity that must not rotate.
    const scoped = slot !== "embedding" && slot !== "rerank";
    const catalogId = current.modelId;
    const id = scoped
      ? "hub:" + catalogId + ":" + slot[0] + ":" + current.revision
      : catalogId;
    bindings[slot] = { ...current, modelId: id };
    if (onlyId && onlyId !== id) continue;
    const model = await hubModel(db, catalogId, slot, scoped && !onlyId);
    attach(model, id);
  }
  if (config.chatMemberSwitchEnabled === true && slots.includes("chat")) {
    const { selectableChatModels } = await import("./hub-unification.js");
    for (const candidate of await selectableChatModels(db, primaryChatId, onlyId))
      attach(candidate, candidate.id);
  }
  // Image operation overrides are policy-owned model IDs rather than slot
  // rows. Resolve them through the same Hub credential and capability checks,
  // while retaining the legacy values when no Hub policy is present.
  const policy = slots.includes("image_generation")
    ? await (db as any)
        .selectFrom("ai_hub_policies")
        .select([
          "revision",
          "image_generate_model_id",
          "image_reference_model_id",
          "image_edit_model_id",
        ])
        .where("id", "=", "system")
        .executeTakeFirst()
    : null;
  if (policy) {
    const overrides = [
      ["generate", policy.image_generate_model_id],
      ["reference", policy.image_reference_model_id],
      ["edit", policy.image_edit_model_id],
    ] as const;
    const { activeImageOverrideIds } = await import("./hub-unification.js");
    const active = await activeImageOverrideIds(db, overrides.map(([, id]) => id));
    for (const [operation, rawId] of overrides) {
      if (!rawId || !active.has(rawId)) continue;
      const id = `hub:${rawId}:i:${policy.revision}`;
      if (!models.some((model) => model.id === id)) {
        const model = await hubModel(db, rawId, "image_generation");
        attach(model, id);
      }
      imageToolModels[operation] = id;
    }
  }
  return {
    ...config,
    models,
    vendors,
    bindings,
    defaultModel: bindings.chat?.modelId ?? config.defaultModel,
    mediaModel: bindings.vision?.modelId ?? config.mediaModel,
    imageModel: bindings.image_generation?.modelId ?? config.imageModel,
    imageToolModels,
  };
}

export async function checkHubAdmin(tx: DB, actor: string) {
  const q = tx
    .selectFrom("users")
    .select("id")
    .where("id", "=", actor)
    .where("status", "=", "active")
    .where("admin", "=", 1);
  if (
    !(await (
      databaseDriver(tx) === "postgres" ? q.forShare() : q
    ).executeTakeFirst())
  )
    fail(403, "ai_hub_admin_required");
}

/** Shared CAS for a direct bind and the final transaction of a vector cutover. */
export async function commitHubBinding(
  tx: DB,
  actor: string,
  slot: HubSlot,
  modelId: string | null,
  revision: number,
) {
  const writable = modelId
    ? await (tx as any)
        .selectFrom("ai_hub_models")
        .select("id")
        .where("id", "=", modelId)
        .executeTakeFirst()
    : null;
  const data = {
    model_id: writable ? null : modelId,
    hub_model_id: writable ? modelId : null,
    revision: revision + 1,
    updated_at: new Date().toISOString(),
  };
  const changed =
    revision === 0
      ? (
          await tx
            .insertInto("ai_hub_slots")
            .values({ slot, ...data })
            .onConflict((c) => c.column("slot").doNothing())
            .executeTakeFirst()
        ).numInsertedOrUpdatedRows
      : (
          await tx
            .updateTable("ai_hub_slots")
            .set(data)
            .where("slot", "=", slot)
            .where("revision", "=", revision)
            .executeTakeFirst()
        ).numUpdatedRows;
  if (!changed) fail(409, "ai_hub_revision_conflict");
  const result = { slot, modelId, revision: data.revision };
  await securityAudit(tx, actor, null, "ai.hub_slot_updated", result);
  return result;
}
