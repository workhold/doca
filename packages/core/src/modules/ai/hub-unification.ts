import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { DB } from "../../../../db/src/schema.js";
import { createCredentialCipher } from "../../shared/credential-cipher.js";
import { fail } from "../../shared/errors.js";
import { securityAudit } from "../identity/accounts.js";
import { checkHubAdmin } from "./hub.js";
import { allowedOrigin, canonicalOrigin, gatewayBase } from "./gateway.js";
import { gatewayPinnedFetch, resolveGatewayTarget } from "./gateway.js";
import { defaultImageProfile } from "./image-model-catalog.js";
import { transact } from "../../../../db/src/transactions.js";
import { type AIModel, aiConfigSchema, vendorSchema } from "./config.js";
import { aiProviders } from "./providers.js";

export const unifiedProtocols = [
  "openai_compatible",
  "openai_responses",
  "anthropic",
  "gemini",
] as const;
export const unifiedProtocol = z.enum(unifiedProtocols);
export const unifiedSlots = [
  "chat",
  "embedding",
  "rerank",
  "vision",
  "image_generation",
  "search_summary",
] as const;
export const unifiedSlot = z.enum(unifiedSlots);
export type UnifiedSlot = z.infer<typeof unifiedSlot>;
export const unifiedCapabilities = unifiedSlots;
export const unifiedCapability = unifiedSlot;
export const gatewayKinds = [
  "new-api",
  "magpie",
  "bifrost",
  "litellm",
  "openai-compatible",
] as const;
export const unifiedGatewayKind = z.enum(gatewayKinds);

const basePath = z
  .string()
  .max(200)
  .regex(/^(|\/(?:[a-zA-Z0-9._~-]+\/)*[a-zA-Z0-9._~-]+)$/);
const identifier = z.string().trim().min(1).max(160);
const secret = z
  .string()
  .min(1)
  .max(8000)
  .regex(/^[\x21-\x7e]+$/);
const rate = z.number().min(0).max(1000);

export const connectionInput = z
  .object({
    source: z.enum(["direct", "gateway"]),
    providerFamily: identifier,
    gatewayKind: unifiedGatewayKind.nullable().optional(),
    protocol: unifiedProtocol,
    origin: z.string().max(512),
    basePath: basePath.default("/v1"),
    name: z.string().trim().min(1).max(120),
    credential: secret.optional(),
  })
  .strict();
export type ConnectionInput = z.infer<typeof connectionInput>;

export const modelInput = z
  .object({
    connectionId: z.string().uuid(),
    upstreamModel: identifier,
    alias: z.string().trim().min(1).max(120),
    capabilities: z.array(unifiedCapability).min(1).max(unifiedSlots.length),
    dimensions: z.number().int().min(1).max(65536).nullable().optional(),
    contextLimit: z.number().int().min(1000).max(10000000).default(8192),
    maxOutput: z.number().int().min(32).max(1000000).default(1024),
    inputRate: rate.default(1),
    outputRate: rate.default(1),
    imageRate: rate.default(1),
    pdfEnabled: z.boolean().default(false),
    memberSelectable: z.boolean().default(false),
  })
  .strict();
export type ModelInput = z.infer<typeof modelInput>;

export const modelPatch = z
  .object({
    revision: z.number().int().min(1).max(2147483646),
    alias: z.string().trim().min(1).max(120).optional(),
    contextLimit: z.number().int().min(1000).max(10000000).optional(),
    maxOutput: z.number().int().min(32).max(1000000).optional(),
    inputRate: rate.optional(),
    outputRate: rate.optional(),
    imageRate: rate.optional(),
    pdfEnabled: z.boolean().optional(),
    memberSelectable: z.boolean().optional(),
  })
  .strict()
  .refine(({ revision: _, ...values }) => Object.keys(values).length > 0, {
    message: "ai_hub_empty_model_patch",
  });

export const serviceInput = z
  .object({
    kind: z.enum(["web_search", "web_fetch"]),
    provider: identifier,
    baseUrl: z.string().max(512).nullable().optional(),
    credential: secret.optional(),
  })
  .strict();

export const servicePatch = z
  .object({
    revision: z.number().int().min(1).max(2147483646),
    provider: identifier.optional(),
    baseUrl: z.string().max(512).nullable().optional(),
    credential: secret.optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine(({ revision: _, ...values }) => Object.keys(values).length > 0, {
    message: "ai_hub_empty_service_patch",
  });

export const policyInput = z
  .object({
    revision: z.number().int().min(0),
    chatMemberSwitchEnabled: z.boolean(),
    displayMode: z.enum(["alias", "real"]),
    historyRounds: z.number().int().min(1).max(50),
    maxSteps: z.number().int().min(1).max(100),
    memoryEnabled: z.boolean().optional(),
    imageGenerateModelId: z.string().uuid().nullable(),
    imageReferenceModelId: z.string().uuid().nullable(),
    imageEditModelId: z.string().uuid().nullable(),
    webSearchServiceId: z.string().uuid().nullable(),
    webFetchServiceId: z.string().uuid().nullable(),
  })
  .strict();

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function immutableBinding(
  id: string,
  origin: string,
  path: string,
  protocol: string,
  credentialId: string,
) {
  const pluginId = `connection:${id}:${digest({ origin, path, protocol }).slice(0, 48)}`;
  return { pluginId, credentialId, revision: 1 };
}
function normalizeAddress(originValue: string, path: string) {
  const origin = canonicalOrigin(originValue);
  if (!origin) fail(400, "ai_hub_invalid_origin");
  const normalizedPath = path || "/v1";
  if (normalizedPath.includes("..") || normalizedPath.includes("//"))
    fail(400, "ai_hub_invalid_base_path");
  // With no configured allowlist the SSRF adapter performs the explicit DNS
  // and IP checks before any network call.
  if (process.env.DOCA_AI_HUB_ALLOWED_ORIGINS && !allowedOrigin(origin))
    fail(400, "ai_hub_origin_not_allowed");
  return { origin, basePath: normalizedPath };
}
function capabilityAllowed(
  protocol: z.infer<typeof unifiedProtocol>,
  capability: UnifiedSlot,
) {
  if (
    (protocol === "anthropic" || protocol === "gemini") &&
    ["embedding", "rerank"].includes(capability)
  )
    return false;
  return true;
}
function validateCapabilities(
  protocol: z.infer<typeof unifiedProtocol>,
  capabilities: readonly UnifiedSlot[],
) {
  if (
    new Set(capabilities).size !== capabilities.length ||
    capabilities.some((c) => !capabilityAllowed(protocol, c))
  )
    fail(400, "ai_hub_capability_not_allowed");
}
function redactConnection(row: any) {
  return {
    id: row.id,
    source: row.source,
    providerFamily: row.provider_family,
    gatewayKind: row.gateway_kind,
    protocol: row.protocol,
    origin: row.origin,
    basePath: row.base_path,
    name: row.name,
    enabled: !!row.enabled,
    revision: row.revision,
    archivedAt: row.archived_at,
    hasCredential: !!row.credential_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
function redactModel(row: any) {
  let capabilities: unknown = [];
  try {
    capabilities = JSON.parse(row.capabilities_json);
  } catch {
    capabilities = [];
  }
  return {
    id: row.id,
    connectionId: row.connection_id,
    upstreamModel: row.upstream_model,
    alias: row.alias,
    capabilities,
    dimensions: row.dimensions,
    contextLimit: row.context_limit,
    maxOutput: row.max_output,
    inputRate: row.input_rate,
    outputRate: row.output_rate,
    imageRate: row.image_rate,
    pdfEnabled: !!row.pdf_enabled,
    memberSelectable: !!row.member_selectable,
    enabled: !!row.enabled,
    revision: row.revision,
    archivedAt: row.archived_at,
  };
}
async function readConnection(db: any, id: string) {
  const row = await db
    .selectFrom("ai_hub_connections")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row) fail(404, "ai_hub_connection_missing");
  return row;
}
async function readModel(db: any, id: string) {
  const row = await db
    .selectFrom("ai_hub_models")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row) fail(404, "ai_hub_model_missing");
  return row;
}

export async function unifiedRuntimeModel(
  db: DB,
  id: string,
  allowUnverified = false,
): Promise<AIModel> {
  const row: any = await readModel(db as any, id);
  const connection: any = await readConnection(db as any, row.connection_id);
  if (
    !connection.enabled ||
    connection.archived_at ||
    (!allowUnverified && !row.enabled) ||
    row.archived_at
  )
    fail(409, "ai_hub_model_unavailable");
  let capabilities: string[];
  try {
    capabilities = JSON.parse(row.capabilities_json);
  } catch {
    fail(503, "ai_hub_model_invalid");
  }
  const credential = connection.credential_ref
    ? await (db as any)
        .selectFrom("ai_hub_credentials")
        .selectAll()
        .where("id", "=", connection.credential_ref)
        .executeTakeFirst()
    : null;
  let apiKey: string | null = null;
  if (credential) {
    const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
    try {
      apiKey = cipher.open(
        immutableBinding(
          connection.id,
          connection.origin,
          connection.base_path,
          connection.protocol,
          credential.id,
        ),
        JSON.parse(credential.sealed),
      );
    } catch {
      fail(503, "ai_hub_credential_unavailable");
    } finally {
      cipher.dispose();
    }
  }
  const provider =
    connection.protocol === "anthropic"
      ? "anthropic"
      : connection.protocol === "gemini"
        ? "google"
        : connection.source === "gateway"
          ? "compatible"
          : connection.provider_family;
  const imageProfile = capabilities.includes("image_generation")
    ? defaultImageProfile(provider as string, row.upstream_model)
    : undefined;
  return {
    id: row.id,
    vendorId: connection.id,
    provider: provider as any,
    baseUrl: connection.origin + connection.base_path,
    apiKey,
    model: row.upstream_model,
    alias: row.alias,
    apiMode: connection.protocol === "openai_responses" ? "responses" : "chat",
    gateway: connection.source === "gateway",
    embeddingApi: connection.source === "gateway" ? "openai" : undefined,
    enabled: true,
    tools: capabilities.includes("chat"),
    vision: capabilities.includes("vision"),
    embedding: capabilities.includes("embedding"),
    rerank: capabilities.includes("rerank"),
    imageGeneration: capabilities.includes("image_generation"),
    imageProfile: imageProfile?.id,
    imageSize: imageProfile?.defaultSize,
    embeddingDimensions: row.dimensions ?? undefined,
    maxInput: row.context_limit ?? 8192,
    maxOutput: row.max_output ?? 1024,
    inputRate: row.input_rate ?? 1,
    outputRate: row.output_rate ?? 1,
    imageRate: row.image_rate ?? 1,
    pdf: !!row.pdf_enabled,
  } as AIModel;
}

export async function markUnifiedModelVerified(
  db: DB,
  actor: string,
  id: string,
) {
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await readModel(tx, id);
    const next = row.revision + 1;
    const result = await tx
      .updateTable("ai_hub_models")
      .set({ enabled: 1, revision: next, updated_at: new Date().toISOString() })
      .where("id", "=", id)
      .where("revision", "=", row.revision)
      .executeTakeFirst();
    if (!result.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    await securityAudit(tx, actor, null, "ai.hub_model_verified", {
      id,
      revision: next,
    });
    return { id, enabled: true, revision: next };
  });
}

// The temporary importer reads only candidates supported by the current Hub.
// Never run whole-site model validation or resolve credentials to show a preview.
const legacyVendor = vendorSchema.strip().partial({
  name: true,
  apiKey: true,
  enabled: true,
});
const legacyModel = aiConfigSchema.shape.models.element
  .strip()
  .partial({
    maxInput: true,
    maxOutput: true,
    tools: true,
    alias: true,
    enabled: true,
  })
  .extend({ memberSelectable: z.boolean().optional() });

function importAddress(vendor: z.infer<typeof legacyVendor>) {
  // Check the raw authority and path before URL normalization can erase details.
  const parts = /^(https?:\/\/[^/?#]+)(\/[^?#]*)?$/i.exec(vendor.baseUrl);
  const origin = parts && canonicalOrigin(parts[1]!);
  if (!origin || !allowedOrigin(origin)) return;
  const path = parts[2]?.replace(/\/$/, "") || "/v1";
  if (path.endsWith("/")) return;
  if (
    aiProviders.some(
      (p) => p.id === vendor.provider && p.baseUrl === origin + path,
    )
  )
    return { origin, basePath: path };
  try {
    return gatewayBase(origin, path);
  } catch {
    return;
  }
}

async function readLegacySource(db: DB) {
  const row = await db
    .selectFrom("account_settings")
    .select(["config", "revision"])
    .where("id", "=", "ai")
    .executeTakeFirst();
  if (!row) return null;
  let value: Partial<z.infer<typeof aiConfigSchema>>;
  try {
    value = JSON.parse(row.config);
  } catch {
    return { invalid: true } as const;
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { invalid: true } as const;
  return { invalid: false as const, revision: row.revision, value };
}

// Validate each candidate before deduplicating. A broken entry must not mask
// a usable model of the same name or abort the SQL transaction.
async function legacyImportSource(db: DB) {
  const row = await readLegacySource(db);
  if (!row || row.invalid) return row;
  const { value } = row;
  const rawVendors = Array.isArray(value.vendors) ? value.vendors : [];
  const rawModels = Array.isArray(value.models) ? value.models : [];
  const protocols = new Map<string, z.infer<typeof unifiedProtocol>>();
  const vendors = rawVendors.flatMap((item) => {
    const parsed = legacyVendor.safeParse(item);
    if (!parsed.success || protocols.has(parsed.data.id)) return [];
    const address = importAddress(parsed.data);
    if (!address) return [];
    const { id, provider, name, apiKey } = parsed.data;
    if (name?.includes("\0") || (apiKey && !secret.safeParse(apiKey).success))
      return [];
    const protocol: z.infer<typeof unifiedProtocol> =
      provider === "anthropic"
        ? "anthropic"
        : provider === "google"
          ? "gemini"
          : "openai_compatible";
    protocols.set(id, protocol);
    return [{ ...parsed.data, ...address, protocol }];
  });
  const seen = new Set<string>();
  const models = rawModels.flatMap((item) => {
    const parsed = legacyModel.safeParse(item);
    if (!parsed.success) return [];
    const model = parsed.data;
    const protocol = protocols.get(model.vendorId);
    if (!protocol || model.model.includes("\0") || model.alias?.includes("\0"))
      return [];
    const capabilities: UnifiedSlot[] = model.embedding
      ? ["embedding"]
      : model.rerank
        ? ["rerank"]
        : ["chat"];
    if (!model.embedding && !model.rerank) {
      if (model.vision) capabilities.push("vision");
      if (model.imageGeneration) capabilities.push("image_generation");
    }
    if (
      capabilities.some((c) => !capabilityAllowed(protocol, c)) ||
      (model.embedding && !model.embeddingDimensions)
    )
      return [];
    const key = model.vendorId + ":" + model.model;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ ...model, capabilities }];
  });
  return {
    ...row,
    vendors,
    models,
    skipped:
      vendors.length !== rawVendors.length ||
      models.length !== rawModels.length ||
      (value.vendors !== undefined && !Array.isArray(value.vendors)) ||
      (value.models !== undefined && !Array.isArray(value.models)),
  };
}

// Configuration hints only. Never probe an upstream or resolve a member's
// personal preferences when rendering the administrator's slot cards.
export async function listUnifiedSlots(db: DB) {
  const rows = await db.selectFrom("ai_hub_slots").selectAll().execute();
  const search = await db
    .selectFrom("search_settings")
    .select(["embedding_model_id", "rerank_model_id"])
    .where("id", "=", "system")
    .executeTakeFirst();
  const policy = await db
    .selectFrom("ai_hub_policies")
    .select([
      "image_generate_model_id",
      "image_reference_model_id",
      "image_edit_model_id",
    ])
    .where("id", "=", "system")
    .executeTakeFirst();
  const source = await readLegacySource(db);
  const config = source?.invalid ? undefined : source?.value;
  const vendors = Array.isArray(config?.vendors) ? config.vendors : [];
  const models = Array.isArray(config?.models) ? config.models : [];
  const legacy = models.filter(
    (model) =>
      model?.enabled &&
      !model.embedding &&
      !model.rerank &&
      vendors.some(
        (v) =>
          v?.enabled &&
          v.id === model.vendorId &&
          (v.apiKey || v.provider === "ollama"),
      ),
  );
  const chat = rows.find((row) => row.slot === "chat");
  const fallbacks: Record<UnifiedSlot, boolean> = {
    chat: legacy.some((model) => model.tools),
    search_summary:
      !!(chat?.hub_model_id ?? chat?.model_id) ||
      legacy.some((model) => !model.imageGeneration),
    vision: legacy.some(
      (model) => model.id === config?.mediaModel && model.vision,
    ),
    image_generation:
      !!(
        policy?.image_generate_model_id ||
        policy?.image_reference_model_id ||
        policy?.image_edit_model_id
      ) ||
      legacy.some(
        (model) =>
          model.imageGeneration &&
          (model.id === config?.imageModel ||
            Object.values(config?.imageToolModels ?? {}).includes(model.id)),
      ),
    embedding: !!search?.embedding_model_id,
    rerank: !!search?.rerank_model_id,
  };
  return unifiedSlots.map((slot) => {
    const row = rows.find((item) => item.slot === slot);
    return {
      slot,
      modelId: row?.hub_model_id ?? null,
      legacyModelId: row?.model_id ?? null,
      fallbackConfigured:
        !row?.hub_model_id && (!!row?.model_id || fallbacks[slot]),
      revision: row?.revision ?? 0,
    };
  });
}

export async function listUnifiedHub(db: DB) {
  const [connections, models, services, policies] = await Promise.all([
    (db as any)
      .selectFrom("ai_hub_connections")
      .selectAll()
      .where("archived_at", "is", null)
      .orderBy("created_at")
      .execute(),
    (db as any)
      .selectFrom("ai_hub_models")
      .selectAll()
      .where("archived_at", "is", null)
      .orderBy("created_at")
      .execute(),
    (db as any)
      .selectFrom("ai_hub_services")
      .selectAll()
      .where("archived_at", "is", null)
      .orderBy("created_at")
      .execute(),
    (db as any)
      .selectFrom("ai_hub_policies")
      .selectAll()
      .where("id", "=", "system")
      .executeTakeFirst(),
  ]);
  const activeConnectionIds = new Set(connections.map((row: any) => row.id));
  return {
    connections: connections.map(redactConnection),
    models: models
      .filter((row: any) => activeConnectionIds.has(row.connection_id))
      .map(redactModel),
    services: services.map((row: any) => ({
      id: row.id,
      kind: row.service_kind,
      provider: row.provider,
      baseUrl: row.base_url,
      enabled: !!row.enabled,
      revision: row.revision,
      hasCredential: !!row.credential_ref,
    })),
    policy: policies
      ? { ...policies, memory_enabled: !!policies.memory_enabled }
      : null,
  };
}

export async function createUnifiedConnection(
  db: DB,
  actor: string,
  input: ConnectionInput,
) {
  const address = normalizeAddress(input.origin, input.basePath);
  await resolveGatewayTarget(address.origin);
  if (input.source === "gateway" && !input.gatewayKind)
    fail(400, "ai_hub_gateway_kind_required");
  if (input.source === "direct" && input.gatewayKind)
    fail(400, "ai_hub_gateway_kind_invalid");
  const id = randomUUID(),
    now = new Date().toISOString();
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const credentialRef = input.credential ? randomUUID() : null;
    const row = {
      id,
      source: input.source,
      provider_family: input.providerFamily,
      gateway_kind: input.gatewayKind ?? null,
      protocol: input.protocol,
      protocol_revision: 1,
      origin: address.origin,
      base_path: address.basePath,
      name: input.name,
      credential_ref: credentialRef,
      enabled: 1,
      revision: 1,
      archived_at: null,
      created_at: now,
      updated_at: now,
      payload_hash: digest({
        source: input.source,
        providerFamily: input.providerFamily,
        protocol: input.protocol,
        origin: address.origin,
        basePath: address.basePath,
      }),
    };
    if (credentialRef && input.credential) {
      const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
      try {
        const sealed = cipher.seal(
          immutableBinding(
            id,
            address.origin,
            address.basePath,
            input.protocol,
            credentialRef,
          ),
          input.credential,
        );
        await tx
          .insertInto("ai_hub_credentials")
          .values({
            id: credentialRef,
            revision: 1,
            created_at: now,
            sealed: JSON.stringify(sealed),
          })
          .execute();
      } finally {
        cipher.dispose();
      }
    }
    await tx.insertInto("ai_hub_connections").values(row).execute();
    await securityAudit(tx, actor, null, "ai.hub_connection_created", {
      id,
      source: row.source,
      protocol: row.protocol,
    });
    return redactConnection(row);
  });
}

export async function addUnifiedModel(
  db: DB,
  actor: string,
  input: ModelInput,
) {
  validateCapabilities(
    (await readConnection(db as any, input.connectionId)).protocol,
    input.capabilities,
  );
  if (input.capabilities.includes("embedding") !== !!input.dimensions)
    fail(400, "ai_hub_dimensions_required");
  const now = new Date().toISOString(),
    id = randomUUID();
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const connection = await readConnection(tx, input.connectionId);
    validateCapabilities(connection.protocol, input.capabilities);
    const row = {
      id,
      connection_id: input.connectionId,
      upstream_model: input.upstreamModel,
      alias: input.alias,
      capabilities_json: JSON.stringify(input.capabilities),
      dimensions: input.dimensions ?? null,
      context_limit: input.contextLimit,
      max_output: input.maxOutput,
      input_rate: input.inputRate,
      output_rate: input.outputRate,
      image_rate: input.imageRate,
      pdf_enabled: input.pdfEnabled ? 1 : 0,
      member_selectable: input.memberSelectable ? 1 : 0,
      // Candidate model metadata is never active before its capability probe.
      // The probe route uses allowUnverified and markUnifiedModelVerified is
      // the only transition that makes a model eligible for a slot.
      enabled: 0,
      archived_at: null,
      revision: 1,
      created_at: now,
      updated_at: now,
    };
    await tx.insertInto("ai_hub_models").values(row).execute();
    await securityAudit(tx, actor, null, "ai.hub_model_created", {
      id,
      connectionId: input.connectionId,
      capabilities: input.capabilities,
    });
    return redactModel(row);
  });
}

export async function updateUnifiedModel(
  db: DB,
  actor: string,
  id: string,
  input: z.infer<typeof modelPatch>,
) {
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await readModel(tx, id);
    if (row.revision !== input.revision) fail(409, "ai_hub_revision_conflict");
    if (row.archived_at) fail(409, "ai_hub_model_unavailable");
    const nextRevision = row.revision + 1;
    const now = new Date().toISOString();
    const changed = await tx
      .updateTable("ai_hub_models")
      .set({
        ...(input.alias === undefined ? {} : { alias: input.alias }),
        ...(input.contextLimit === undefined
          ? {}
          : { context_limit: input.contextLimit }),
        ...(input.maxOutput === undefined
          ? {}
          : { max_output: input.maxOutput }),
        ...(input.inputRate === undefined
          ? {}
          : { input_rate: input.inputRate }),
        ...(input.outputRate === undefined
          ? {}
          : { output_rate: input.outputRate }),
        ...(input.imageRate === undefined
          ? {}
          : { image_rate: input.imageRate }),
        ...(input.pdfEnabled === undefined
          ? {}
          : { pdf_enabled: input.pdfEnabled ? 1 : 0 }),
        ...(input.memberSelectable === undefined
          ? {}
          : { member_selectable: input.memberSelectable ? 1 : 0 }),
        revision: nextRevision,
        updated_at: now,
      })
      .where("id", "=", id)
      .where("revision", "=", input.revision)
      .executeTakeFirst();
    if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    const updated = await readModel(tx, id);
    await securityAudit(tx, actor, null, "ai.hub_model_updated", {
      id,
      revision: nextRevision,
    });
    return redactModel(updated);
  });
}

export async function rotateUnifiedConnectionKey(
  db: DB,
  actor: string,
  id: string,
  credential: string,
  revision: number,
  probe?: (model: AIModel, slot: UnifiedSlot) => Promise<boolean>,
) {
  const now = new Date().toISOString();
  const current = await readConnection(db as any, id);
  if (current.revision !== revision) fail(409, "ai_hub_revision_conflict");
  const models = await (db as any)
    .selectFrom("ai_hub_models")
    .selectAll()
    .where("connection_id", "=", id)
    .where("archived_at", "is", null)
    .where("enabled", "=", 1)
    .orderBy("created_at")
    .execute();
  if (models.length) {
    // A connection with models is validated through the same capability probes
    // used by the admin diagnostics. This avoids requiring /models, which is
    // absent on several Anthropic and Gemini-compatible services.
    if (!probe) fail(502, "ai_hub_credential_probe_failed");
    for (const row of models) {
      let capabilities: unknown;
      try {
        capabilities = JSON.parse(row.capabilities_json);
      } catch {
        fail(502, "ai_hub_credential_probe_failed");
      }
      if (!Array.isArray(capabilities))
        fail(502, "ai_hub_credential_probe_failed");
      const slots = (capabilities as UnifiedSlot[]).filter(
        (slot) => slot !== "image_generation",
      );
      // Image generation has a separate provider contract and is not covered
      // by the capability probe yet. Never rotate a credential for a model
      // that has no probeable capability.
      if (!slots.length) fail(502, "ai_hub_credential_probe_failed");
      let model: AIModel;
      try {
        model = await unifiedRuntimeModel(db, row.id);
      } catch {
        fail(502, "ai_hub_credential_probe_failed");
      }
      model = { ...model!, apiKey: credential, enabled: true };
      for (const slot of slots) {
        if (!(await probe(model, slot)))
          fail(502, "ai_hub_credential_probe_failed");
      }
    }
  } else {
    // With no declared model there is no capability-specific request to make.
    // Keep the standard /models probe as a lightweight credential check.
    try {
      const response = await gatewayPinnedFetch(
        `${current.origin}${current.base_path}/models`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${credential}` },
          signal: AbortSignal.timeout(10000),
        },
      );
      await response.body?.cancel().catch(() => {});
      if (!response.ok) fail(502, "ai_hub_credential_probe_failed");
    } catch (error) {
      if ((error as { status?: number }).status) throw error;
      fail(502, "ai_hub_credential_probe_failed");
    }
  }
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await readConnection(tx, id);
    if (row.revision !== revision) fail(409, "ai_hub_revision_conflict");
    const credentialRef = randomUUID();
    const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
    try {
      const sealed = cipher.seal(
        immutableBinding(
          id,
          row.origin,
          row.base_path,
          row.protocol,
          credentialRef,
        ),
        credential,
      );
      await tx
        .insertInto("ai_hub_credentials")
        .values({
          id: credentialRef,
          revision: 1,
          created_at: now,
          sealed: JSON.stringify(sealed),
        })
        .execute();
    } finally {
      cipher.dispose();
    }
    const changed = await tx
      .updateTable("ai_hub_connections")
      .set({
        credential_ref: credentialRef,
        revision: revision + 1,
        updated_at: now,
      })
      .where("id", "=", id)
      .where("revision", "=", revision)
      .executeTakeFirst();
    if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    await securityAudit(tx, actor, null, "ai.hub_connection_key_rotated", {
      id,
      revision: revision + 1,
    });
    return { id, revision: revision + 1, hasCredential: true };
  });
}

async function assertModelNoReferences(tx: any, modelId: string) {
  const checks: Array<[string, string]> = [
    ["ai_hub_slots", "hub_model_id"],
    ["ai_hub_slots", "model_id"],
    ["ai_users", "default_model"],
    ["ai_hub_embedding_rebuilds", "target_model_id"],
    ["ai_hub_embedding_rebuilds", "old_model_id"],
    ["ai_sessions", "model_id"],
    ["ai_jobs", "model_id"],
    ["ai_calls", "model_id"],
  ];
  for (const [table, column] of checks) {
    const row = await tx
      .selectFrom(table)
      .select(column)
      .where(column, "=", modelId)
      .executeTakeFirst();
    if (row) fail(409, "ai_hub_reference_exists");
  }
  const search = await tx
    .selectFrom("search_settings")
    .select(["embedding_model_id", "rerank_model_id"])
    .where("id", "=", "system")
    .executeTakeFirst();
  if (
    search &&
    [search.embedding_model_id, search.rerank_model_id].includes(modelId)
  )
    fail(409, "ai_hub_reference_exists");
  const legacy = await tx
    .selectFrom("account_settings")
    .select("config")
    .where("id", "=", "ai")
    .executeTakeFirst();
  if (legacy) {
    try {
      const value = JSON.parse(legacy.config);
      const refs = [
        value.defaultModel,
        value.imageModel,
        value.mediaModel,
        value.imageToolModels?.generate,
        value.imageToolModels?.reference,
        value.imageToolModels?.edit,
      ];
      if (refs.includes(modelId)) fail(409, "ai_hub_reference_exists");
    } catch {
      fail(503, "ai_hub_legacy_config_invalid");
    }
  }
}
async function assertNoReferences(tx: any, connectionId: string) {
  const models = await tx
    .selectFrom("ai_hub_models")
    .select("id")
    .where("connection_id", "=", connectionId)
    .execute();
  for (const model of models) await assertModelNoReferences(tx, model.id);
}

export async function archiveUnifiedModel(
  db: DB,
  actor: string,
  id: string,
  revision: number,
) {
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await readModel(tx, id);
    if (row.revision !== revision) fail(409, "ai_hub_revision_conflict");
    await assertModelNoReferences(tx, id);
    const now = new Date().toISOString();
    const changed = await tx
      .updateTable("ai_hub_models")
      .set({
        archived_at: now,
        enabled: 0,
        revision: revision + 1,
        updated_at: now,
      })
      .where("id", "=", id)
      .where("revision", "=", revision)
      .executeTakeFirst();
    if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    await securityAudit(tx, actor, null, "ai.hub_model_archived", { id });
    return { id, archivedAt: now, revision: revision + 1 };
  });
}

export async function archiveUnifiedConnection(
  db: DB,
  actor: string,
  id: string,
  revision: number,
) {
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await readConnection(tx, id);
    if (row.revision !== revision) fail(409, "ai_hub_revision_conflict");
    await assertNoReferences(tx, id);
    const now = new Date().toISOString();
    const changed = await tx
      .updateTable("ai_hub_connections")
      .set({
        archived_at: now,
        enabled: 0,
        revision: revision + 1,
        updated_at: now,
      })
      .where("id", "=", id)
      .where("revision", "=", revision)
      .executeTakeFirst();
    if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    await tx
      .updateTable("ai_hub_models")
      .set({ archived_at: now, enabled: 0, updated_at: now })
      .where("connection_id", "=", id)
      .where("archived_at", "is", null)
      .execute();
    await securityAudit(tx, actor, null, "ai.hub_connection_archived", { id });
    return { id, archivedAt: now, revision: revision + 1 };
  });
}

export async function createUnifiedService(
  db: DB,
  actor: string,
  input: z.infer<typeof serviceInput>,
) {
  const now = new Date().toISOString();
  if (input.baseUrl) {
    const normalized = normalizeAddress(input.baseUrl, "");
    await resolveGatewayTarget(normalized.origin);
  }
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const id = randomUUID();
    let baseUrl: string | null = null;
    if (input.baseUrl) baseUrl = normalizeAddress(input.baseUrl, "").origin;
    const credentialRef = input.credential ? randomUUID() : null;
    if (credentialRef && input.credential) {
      const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
      try {
        const sealed = cipher.seal(
          immutableBinding(
            id,
            baseUrl ?? "builtin://local",
            "",
            `service:${input.kind}`,
            credentialRef,
          ),
          input.credential,
        );
        await tx
          .insertInto("ai_hub_credentials")
          .values({
            id: credentialRef,
            revision: 1,
            created_at: now,
            sealed: JSON.stringify(sealed),
          })
          .execute();
      } finally {
        cipher.dispose();
      }
    }
    const row = {
      id,
      service_kind: input.kind,
      provider: input.provider,
      base_url: baseUrl,
      credential_ref: credentialRef,
      enabled: 1,
      revision: 1,
      archived_at: null,
      payload_hash: digest({
        kind: input.kind,
        provider: input.provider,
        baseUrl,
      }),
      created_at: now,
      updated_at: now,
    };
    await tx.insertInto("ai_hub_services").values(row).execute();
    await securityAudit(tx, actor, null, "ai.hub_service_created", {
      id,
      kind: input.kind,
      hasCredential: !!credentialRef,
    });
    return {
      id,
      kind: input.kind,
      provider: input.provider,
      baseUrl,
      hasCredential: !!credentialRef,
      revision: 1,
    };
  });
}

function serviceDTO(row: any) {
  return {
    id: row.id,
    kind: row.service_kind,
    provider: row.provider,
    baseUrl: row.base_url,
    enabled: !!row.enabled,
    revision: row.revision,
    archivedAt: row.archived_at,
    hasCredential: !!row.credential_ref,
  };
}

async function readService(db: any, id: string) {
  const row = await db
    .selectFrom("ai_hub_services")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row) fail(404, "ai_hub_service_missing");
  return row;
}

export async function updateUnifiedService(
  db: DB,
  actor: string,
  id: string,
  input: z.infer<typeof servicePatch>,
) {
  let nextBaseUrl: string | null | undefined;
  if (input.baseUrl !== undefined) {
    if (input.baseUrl === null) nextBaseUrl = null;
    else {
      const normalized = normalizeAddress(input.baseUrl, "");
      await resolveGatewayTarget(normalized.origin);
      nextBaseUrl = normalized.origin;
    }
  }
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await readService(tx, id);
    if (row.revision !== input.revision) fail(409, "ai_hub_revision_conflict");
    if (row.archived_at) fail(409, "ai_hub_service_unavailable");
    const baseChanged =
      nextBaseUrl !== undefined && nextBaseUrl !== row.base_url;
    if (baseChanged && row.credential_ref && !input.credential)
      fail(400, "ai_hub_credential_required_for_endpoint_change");
    const now = new Date().toISOString();
    let credentialRef = row.credential_ref;
    if (input.credential) {
      credentialRef = randomUUID();
      const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
      try {
        const sealed = cipher.seal(
          immutableBinding(
            id,
            nextBaseUrl === undefined
              ? (row.base_url ?? "builtin://local")
              : (nextBaseUrl ?? "builtin://local"),
            "",
            `service:${row.service_kind}`,
            credentialRef,
          ),
          input.credential,
        );
        await tx
          .insertInto("ai_hub_credentials")
          .values({
            id: credentialRef,
            revision: 1,
            created_at: now,
            sealed: JSON.stringify(sealed),
          })
          .execute();
      } finally {
        cipher.dispose();
      }
    }
    const next = row.revision + 1;
    const changed = await tx
      .updateTable("ai_hub_services")
      .set({
        ...(input.provider === undefined ? {} : { provider: input.provider }),
        ...(nextBaseUrl === undefined ? {} : { base_url: nextBaseUrl }),
        ...(input.enabled === undefined
          ? {}
          : { enabled: input.enabled ? 1 : 0 }),
        ...(input.credential === undefined
          ? {}
          : { credential_ref: credentialRef }),
        revision: next,
        updated_at: now,
        payload_hash: digest({
          kind: row.service_kind,
          provider: input.provider ?? row.provider,
          baseUrl: nextBaseUrl === undefined ? row.base_url : nextBaseUrl,
        }),
      })
      .where("id", "=", id)
      .where("revision", "=", input.revision)
      .executeTakeFirst();
    if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    const updated = await readService(tx, id);
    await securityAudit(tx, actor, null, "ai.hub_service_updated", {
      id,
      revision: next,
    });
    return serviceDTO(updated);
  });
}

export async function archiveUnifiedService(
  db: DB,
  actor: string,
  id: string,
  revision: number,
) {
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await readService(tx, id);
    if (row.revision !== revision) fail(409, "ai_hub_revision_conflict");
    const policy = await tx
      .selectFrom("ai_hub_policies")
      .select(["web_search_service_id", "web_fetch_service_id"])
      .where("id", "=", "system")
      .executeTakeFirst();
    if (
      policy &&
      [policy.web_search_service_id, policy.web_fetch_service_id].includes(id)
    )
      fail(409, "ai_hub_reference_exists");
    const now = new Date().toISOString();
    const changed = await tx
      .updateTable("ai_hub_services")
      .set({
        archived_at: now,
        enabled: 0,
        revision: revision + 1,
        updated_at: now,
      })
      .where("id", "=", id)
      .where("revision", "=", revision)
      .executeTakeFirst();
    if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    await securityAudit(tx, actor, null, "ai.hub_service_archived", { id });
    return { id, archivedAt: now, revision: revision + 1 };
  });
}

export async function previewLegacyHubImport(db: DB, actor: string) {
  await checkHubAdmin(db, actor);
  const source = await legacyImportSource(db);
  if (!source || source.invalid)
    return {
      available: false,
      activeImportId: null,
      digest: null,
      revision: 0,
      vendors: [],
      models: [],
      warnings: [source ? "legacy_items_skipped" : "legacy_ai_config_missing"],
    };
  const { value, revision } = source;
  const vendors = source.vendors.map((v) => ({
    id: v.id,
    provider: v.provider,
    baseUrl: v.baseUrl,
    hasKey: !!v.apiKey,
  }));
  const models = source.models.map((m) => ({
    id: m.id,
    vendorId: m.vendorId,
    model: m.model,
    alias: m.alias,
    capabilities: {
      chat: !!m.tools,
      vision: !!m.vision,
      embedding: !!m.embedding,
      rerank: !!m.rerank,
      imageGeneration: !!m.imageGeneration,
    },
  }));
  const sourceDigest = digest(value);
  const active = await db
    .selectFrom("ai_hub_imports")
    .select(["id", "status"])
    .where("source_digest", "=", sourceDigest)
    .where("status", "in", ["completed", "completed_with_warnings"])
    .executeTakeFirst();
  return {
    available: !!active || vendors.length > 0,
    activeImportId: active?.id ?? null,
    digest: sourceDigest,
    revision,
    vendors,
    models,
    policy: {
      display:
        aiConfigSchema.shape.display.safeParse(value.display).data ?? "alias",
      historyRounds:
        aiConfigSchema.shape.historyRounds.safeParse(value.historyRounds)
          .data ?? 6,
      maxSteps:
        aiConfigSchema.shape.maxSteps.safeParse(value.maxSteps).data ?? 12,
    },
    warnings: [
      "legacy_credentials_are_imported_only_as_encrypted_records",
      "protocol_and_capabilities_require_probe",
      ...(source.skipped || active?.status === "completed_with_warnings"
        ? ["legacy_items_skipped"]
        : []),
    ],
  };
}

export async function importLegacyHub(
  db: DB,
  actor: string,
  sourceDigest: string,
  sourceRevision: number,
) {
  await checkHubAdmin(db, actor);
  const source = await legacyImportSource(db);
  if (source?.invalid) fail(503, "ai_hub_legacy_config_invalid");
  if (!source || source.revision !== sourceRevision)
    fail(409, "ai_hub_legacy_revision_conflict");
  if (digest(source.value) !== sourceDigest)
    fail(409, "ai_hub_legacy_digest_conflict");
  // Resolve outside the transaction. A blocked destination must not prevent
  // importing an unrelated vendor, or authorize a later batch restoration.
  const reachable = new Set<string>();
  for (const origin of new Set(source.vendors.map((vendor) => vendor.origin))) {
    try {
      await resolveGatewayTarget(origin);
      reachable.add(origin);
    } catch {
      continue;
    }
  }
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await tx
      .selectFrom("account_settings")
      .selectAll()
      .where("id", "=", "ai")
      .executeTakeFirst();
    if (!row || row.revision !== sourceRevision)
      fail(409, "ai_hub_legacy_revision_conflict");
    let value: any;
    try {
      value = JSON.parse(row.config);
    } catch {
      fail(503, "ai_hub_legacy_config_invalid");
    }
    if (digest(value) !== sourceDigest)
      fail(409, "ai_hub_legacy_digest_conflict");
    const existing = await tx
      .selectFrom("ai_hub_imports")
      .selectAll()
      .where("source_digest", "=", sourceDigest)
      .executeTakeFirst();
    if (existing) {
      if (
        existing.status === "completed" ||
        existing.status === "completed_with_warnings"
      )
        return { id: existing.id, status: existing.status, idempotent: true };
      if (existing.status !== "rolled_back")
        fail(409, "ai_hub_import_not_reimportable");

      let mapping: {
        connections?: Array<{ id?: unknown }>;
        models?: Array<{ id?: unknown }>;
      };
      let importWarnings: unknown;
      try {
        mapping = JSON.parse(existing.mapping_json);
        importWarnings = JSON.parse(existing.warnings_json);
      } catch {
        fail(503, "ai_hub_import_mapping_invalid");
      }
      if (!mapping || typeof mapping !== "object")
        fail(503, "ai_hub_import_mapping_invalid");
      if (!Array.isArray(importWarnings))
        fail(503, "ai_hub_import_mapping_invalid");
      const connectionIds = (mapping.connections ?? [])
        .map((value) => value.id)
        .filter((value): value is string => typeof value === "string");
      const modelIds = (mapping.models ?? [])
        .map((value) => value.id)
        .filter((value): value is string => typeof value === "string");
      if (
        connectionIds.length !== (mapping.connections ?? []).length ||
        modelIds.length !== (mapping.models ?? []).length ||
        new Set(connectionIds).size !== connectionIds.length ||
        new Set(modelIds).size !== modelIds.length
      )
        fail(503, "ai_hub_import_mapping_invalid");

      const [connections, models] = await Promise.all([
        connectionIds.length
          ? tx
              .selectFrom("ai_hub_connections")
              .select(["id", "revision", "origin", "base_path"])
              .where("id", "in", connectionIds)
              .execute()
          : [],
        modelIds.length
          ? tx
              .selectFrom("ai_hub_models")
              .select(["id", "revision"])
              .where("id", "in", modelIds)
              .execute()
          : [],
      ]);
      if (
        connections.length !== connectionIds.length ||
        models.length !== modelIds.length
      )
        fail(409, "ai_hub_import_records_missing");

      const now = new Date().toISOString();
      for (const connection of connections) {
        if (
          !reachable.has(connection.origin) ||
          !source.vendors.some(
            (v) =>
              v.origin === connection.origin &&
              v.basePath === connection.base_path,
          )
        )
          fail(422, "ai_hub_legacy_no_importable_items");
        const changed = await tx
          .updateTable("ai_hub_connections")
          .set({
            archived_at: null,
            enabled: 1,
            revision: connection.revision + 1,
            updated_at: now,
          })
          .where("id", "=", connection.id)
          .where("revision", "=", connection.revision)
          .executeTakeFirst();
        if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
      }
      for (const model of models) {
        const changed = await tx
          .updateTable("ai_hub_models")
          .set({
            archived_at: null,
            enabled: 0,
            revision: model.revision + 1,
            updated_at: now,
          })
          .where("id", "=", model.id)
          .where("revision", "=", model.revision)
          .executeTakeFirst();
        if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
      }
      const status = importWarnings.length
        ? "completed_with_warnings"
        : "completed";
      const changed = await tx
        .updateTable("ai_hub_imports")
        .set({ status, completed_at: now })
        .where("id", "=", existing.id)
        .where("status", "=", "rolled_back")
        .executeTakeFirst();
      if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
      await securityAudit(tx, actor, null, "ai.hub_legacy_reimported", {
        importId: existing.id,
        sourceRevision,
        warningCount: importWarnings.length,
      });
      return { id: existing.id, status, idempotent: false };
    }
    const importId = randomUUID(),
      now = new Date().toISOString();
    const warnings: string[] = source.skipped ? ["legacy_items_skipped"] : [],
      mapping: any = { connections: [], models: [] };
    const vendorRows = new Map<string, string>();
    if (!reachable.size) fail(422, "ai_hub_legacy_no_importable_items");
    for (const vendor of source.vendors) {
      const { origin, basePath: vendorBasePath, protocol } = vendor;
      if (!reachable.has(origin)) {
        warnings.push("legacy_items_skipped");
        continue;
      }
      const connectionId = randomUUID();
      const credentialRef = vendor.apiKey ? randomUUID() : null;
      if (credentialRef && vendor.apiKey) {
        const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
        try {
          const sealed = cipher.seal(
            immutableBinding(
              connectionId,
              origin,
              vendorBasePath,
              protocol,
              credentialRef,
            ),
            vendor.apiKey,
          );
          await tx
            .insertInto("ai_hub_credentials")
            .values({
              id: credentialRef,
              revision: 1,
              created_at: now,
              sealed: JSON.stringify(sealed),
            })
            .execute();
        } finally {
          cipher.dispose();
        }
      }
      const conn = {
        id: connectionId,
        source: "direct",
        provider_family: vendor.provider,
        gateway_kind: null,
        protocol,
        protocol_revision: 1,
        origin,
        base_path: vendorBasePath,
        name: vendor.name ?? vendor.id,
        credential_ref: credentialRef,
        enabled: 1,
        revision: 1,
        archived_at: null,
        created_at: now,
        updated_at: now,
        payload_hash: digest({
          origin,
          protocol,
          provider: vendor.provider,
          basePath: vendorBasePath,
        }),
      };
      await tx.insertInto("ai_hub_connections").values(conn).execute();
      vendorRows.set(vendor.id, connectionId);
      mapping.connections.push({ legacyId: vendor.id, id: connectionId });
    }
    for (const model of source.models) {
      const connectionId = vendorRows.get(model.vendorId);
      if (!connectionId) {
        warnings.push(`model:${model.id}:vendor_missing`);
        continue;
      }
      const modelId = randomUUID();
      const item = {
        id: modelId,
        connection_id: connectionId,
        upstream_model: model.model,
        alias: model.alias ?? model.model,
        capabilities_json: JSON.stringify(model.capabilities),
        dimensions: model.embeddingDimensions ?? null,
        context_limit: model.maxInput ?? 8192,
        max_output: model.maxOutput ?? 1024,
        input_rate: model.inputRate ?? 1,
        output_rate: model.outputRate ?? 1,
        image_rate: model.imageRate ?? 1,
        pdf_enabled: model.pdf ? 1 : 0,
        member_selectable: model.memberSelectable ? 1 : 0,
        // Legacy import preserves the source JSON but does not silently
        // activate an unprobed candidate. Each model must pass its capability
        // probe before it can be bound to a slot.
        enabled: 0,
        archived_at: null,
        revision: 1,
        created_at: now,
        updated_at: now,
      };
      await tx.insertInto("ai_hub_models").values(item).execute();
      mapping.models.push({ legacyId: model.id, id: modelId });
    }
    await tx
      .insertInto("ai_hub_imports")
      .values({
        id: importId,
        source_revision: sourceRevision,
        source_digest: sourceDigest,
        status: warnings.length ? "completed_with_warnings" : "completed",
        mapping_json: JSON.stringify(mapping),
        warnings_json: JSON.stringify(warnings),
        actor_id: actor,
        created_at: now,
        completed_at: now,
      })
      .execute();
    await securityAudit(tx, actor, null, "ai.hub_legacy_imported", {
      importId,
      sourceRevision,
      warningCount: warnings.length,
    });
    return {
      id: importId,
      status: warnings.length ? "completed_with_warnings" : "completed",
      idempotent: false,
      warnings,
    };
  });
}

/**
 * Deactivate one explicit legacy import batch without deleting its durable
 * records. The old account_settings JSON remains byte-for-byte unchanged and
 * becomes the runtime fallback after any slots created from this batch are
 * cleared. A second request for the same receipt is an idempotent no-op.
 */
export async function rollbackLegacyHubImport(
  db: DB,
  actor: string,
  importId: string,
) {
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const receipt = await tx
      .selectFrom("ai_hub_imports")
      .selectAll()
      .where("id", "=", importId)
      .executeTakeFirst();
    if (!receipt) fail(404, "ai_hub_import_missing");
    if (receipt.status === "rolled_back")
      return { id: importId, status: "rolled_back", idempotent: true };
    if (!String(receipt.status).startsWith("completed"))
      fail(409, "ai_hub_import_not_rollbackable");

    let mapping: {
      models?: Array<{ id?: string }>;
      connections?: Array<{ id?: string }>;
    };
    try {
      mapping = JSON.parse(receipt.mapping_json);
    } catch {
      fail(503, "ai_hub_import_mapping_invalid");
    }
    const modelIds = (mapping.models ?? [])
      .map((value) => value.id)
      .filter((value): value is string => !!value);
    const connectionIds = (mapping.connections ?? [])
      .map((value) => value.id)
      .filter((value): value is string => !!value);
    const now = new Date().toISOString();

    // Only clear bindings that still point at this batch. Legacy catalog
    // references remain intact, and no usage, audit, session, or index rows
    // are deleted by rollback.
    if (modelIds.length) {
      const slots = await tx
        .selectFrom("ai_hub_slots")
        .selectAll()
        .where("hub_model_id", "in", modelIds)
        .execute();
      for (const slot of slots) {
        const changed = await tx
          .updateTable("ai_hub_slots")
          .set({
            hub_model_id: null,
            // Never let a stale legacy catalog value reappear through the
            // resolver after an explicit Hub rollback.
            model_id: null,
            revision: slot.revision + 1,
            updated_at: now,
          })
          .where("slot", "=", slot.slot)
          .where("revision", "=", slot.revision)
          .where("hub_model_id", "in", modelIds)
          .executeTakeFirst();
        if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
      }

      const search = await tx
        .selectFrom("search_settings")
        .select(["embedding_model_id", "rerank_model_id"])
        .where("id", "=", "system")
        .executeTakeFirst();
      if (search) {
        const updates = {
          ...(search.embedding_model_id &&
          modelIds.includes(search.embedding_model_id)
            ? { embedding_model_id: null }
            : {}),
          ...(search.rerank_model_id &&
          modelIds.includes(search.rerank_model_id)
            ? { rerank_model_id: null }
            : {}),
          updated_at: now,
        };
        if (Object.keys(updates).length > 1)
          await tx
            .updateTable("search_settings")
            .set(updates)
            .where("id", "=", "system")
            .execute();
      }
      await tx
        .updateTable("ai_hub_models")
        .set({ enabled: 0, archived_at: now, updated_at: now })
        .where("id", "in", modelIds)
        .execute();
    }
    if (connectionIds.length)
      await tx
        .updateTable("ai_hub_connections")
        .set({ enabled: 0, archived_at: now, updated_at: now })
        .where("id", "in", connectionIds)
        .execute();

    await tx
      .updateTable("ai_hub_imports")
      .set({ status: "rolled_back", completed_at: now })
      .where("id", "=", importId)
      .where("status", "like", "completed%")
      .executeTakeFirst();
    await securityAudit(tx, actor, null, "ai.hub_legacy_import_rolled_back", {
      importId,
      modelCount: modelIds.length,
      connectionCount: connectionIds.length,
    });
    return {
      id: importId,
      status: "rolled_back",
      idempotent: false,
      restoredLegacyFallback: true,
    };
  });
}
