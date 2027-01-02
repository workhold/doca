import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Selectable } from "kysely";
import type { DB, Schema } from "../../../../db/src/schema.js";
import { createCredentialCipher } from "../../shared/credential-cipher.js";
import { AppError, fail } from "../../shared/errors.js";
import { activeRebuild, lockSearchSettings } from "./embedding-rebuild.js";
import { securityAudit } from "../identity/accounts.js";
import {
  duplicateLegacyIds,
  legacyImportDigest,
  legacyImportReceipt,
} from "./legacy-import-identity.js";
import { checkHubAdmin } from "./hub.js";
import {
  allowedOrigin,
  canonicalOrigin,
  gatewayBase,
  isLocalHubOrigin,
  gatewayPinnedFetch,
  resolveGatewayTarget,
} from "./gateway.js";
import { defaultImageProfile } from "./image-model-catalog.js";
import { transact } from "../../../../db/src/transactions.js";
import { type AIModel, aiConfigSchema, hubPolicyContext, vendorSchema } from "./config.js";
import { aiProviders, supportsHubChatEffort, webServiceProviders } from "./providers.js";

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
    reasoning: z.boolean().optional(),
    memberSelectable: z.boolean().default(false),
  })
  .strict();
export type ModelInput = z.infer<typeof modelInput>;

export const modelPatch = z
  .object({
    capabilities: modelInput.shape.capabilities.optional(),
    dimensions: modelInput.shape.dimensions,
    revision: z.number().int().min(1).max(2147483646),
    alias: z.string().trim().min(1).max(120).optional(),
    contextLimit: z.number().int().min(1000).max(10000000).optional(),
    maxOutput: z.number().int().min(32).max(1000000).optional(),
    inputRate: rate.optional(),
    outputRate: rate.optional(),
    imageRate: rate.optional(),
    pdfEnabled: z.boolean().optional(),
    reasoning: modelInput.shape.reasoning,
    memberSelectable: z.boolean().optional(),
  })
  .strict()
  .refine(({ revision: _, ...values }) => Object.keys(values).length > 0, {
    message: "ai_hub_empty_model_patch",
  });

const serviceProvider = z.enum([
  ...webServiceProviders.web_search,
  ...webServiceProviders.web_fetch,
]);
function allowsServiceProvider(
  kind: keyof typeof webServiceProviders,
  provider: string,
) {
  return webServiceProviders[kind]?.some((name) => name === provider);
}

export const serviceInput = z
  .object({
    kind: z.enum(["web_search", "web_fetch"]),
    provider: serviceProvider,
    baseUrl: z.string().max(512).nullable().optional(),
    credential: secret.optional(),
  })
  .strict()
  .refine(({ kind, provider }) => allowsServiceProvider(kind, provider));

export const servicePatch = z
  .object({
    revision: z.number().int().min(1).max(2147483646),
    provider: serviceProvider.optional(),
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

type ModelRow = Selectable<Schema["ai_hub_models"]>;
type VerificationState = Pick<
  ModelRow,
  "enabled" | "archived_at" | "capabilities_json" | "verified_capabilities_json"
>;

function capabilitiesFrom(raw: string): UnifiedSlot[] {
  try {
    return unifiedSlot.array().safeParse(JSON.parse(raw)).data ?? [];
  } catch {
    return [];
  }
}

/** NULL denotes the historical whole-model probe. An explicit empty set
 * or a malformed receipt never inherits permissions from the declaration. */
export function verifiedCapabilities(
  row: VerificationState,
  declared = capabilitiesFrom(row.capabilities_json),
) {
  if (row.enabled !== 1 || row.archived_at) return [];
  if (row.verified_capabilities_json === null) return declared;
  const verified = new Set(capabilitiesFrom(row.verified_capabilities_json));
  return declared.filter((capability) => verified.has(capability));
}

export function requireVerifiedCapability(
  row: VerificationState,
  slot: UnifiedSlot,
) {
  const declared = capabilitiesFrom(row.capabilities_json);
  if (!declared.includes(slot)) fail(400, "ai_hub_capability_not_allowed");
  const verified = verifiedCapabilities(row, declared);
  if (!verified.includes(slot)) fail(409, "ai_hub_model_unavailable");
  return verified;
}

/** Only read routing metadata. Policy validation must never decrypt or probe a key. */
export async function activeImageOverrideIds(
  db: DB,
  ids: readonly (string | null | undefined)[],
) {
  const targets = [...new Set(ids.filter((id): id is string => !!id))];
  const active = new Set<string>();
  if (!targets.length) return active;
  const rows = await db
    .selectFrom("ai_hub_models as m")
    .innerJoin("ai_hub_connections as c", "c.id", "m.connection_id")
    .select([
      "m.id",
      "m.capabilities_json",
      "m.verified_capabilities_json",
      "m.enabled",
      "m.archived_at",
    ])
    .where("m.id", "in", targets)
    .where("m.archived_at", "is", null)
    .where("m.enabled", "=", 1)
    .where("c.archived_at", "is", null)
    .where("c.enabled", "=", 1)
    .execute();
  for (const row of rows) {
    if (verifiedCapabilities(row).includes("image_generation"))
      active.add(row.id);
  }
  return active;
}

export async function assertHubPolicyTargets(
  tx: DB,
  input: z.infer<typeof policyInput>,
) {
  const images = [
    input.imageGenerateModelId,
    input.imageReferenceModelId,
    input.imageEditModelId,
  ];
  const active = await activeImageOverrideIds(tx, images);
  if (images.some((id) => id && !active.has(id)))
    fail(409, "ai_hub_model_unavailable");
  for (const [kind, id] of [
    ["web_search", input.webSearchServiceId],
    ["web_fetch", input.webFetchServiceId],
  ] as const) {
    if (!id) continue;
    const service = await tx
      .selectFrom("ai_hub_services")
      .select("provider")
      .where("id", "=", id)
      .where("service_kind", "=", kind)
      .where("enabled", "=", 1)
      .where("archived_at", "is", null)
      .executeTakeFirst();
    if (!service || !allowsServiceProvider(kind, service.provider))
      fail(409, "ai_hub_service_unavailable");
  }
}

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
  connection: {
    protocol: z.infer<typeof unifiedProtocol>;
    source: "direct" | "gateway";
    provider_family: string;
  },
  capabilities: readonly UnifiedSlot[],
  reasoning = false,
) {
  const { protocol, source, provider_family } = connection;
  if (
    (reasoning && (!capabilities.includes("chat") ||
      !supportsHubChatEffort(source, provider_family, protocol))) ||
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
function redactModel(row: ModelRow) {
  const capabilities = capabilitiesFrom(row.capabilities_json);
  return {
    id: row.id,
    connectionId: row.connection_id,
    upstreamModel: row.upstream_model,
    alias: row.alias,
    capabilities,
    verifiedCapabilities: verifiedCapabilities(row, capabilities),
    dimensions: row.dimensions,
    contextLimit: row.context_limit,
    maxOutput: row.max_output,
    inputRate: row.input_rate,
    outputRate: row.output_rate,
    imageRate: row.image_rate,
    pdfEnabled: !!row.pdf_enabled,
    reasoning: capabilities.includes("chat") && row.reasoning_enabled === 1,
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

// Member grants are independent of the six slot bindings. Include the model
// and policy revisions so re-enabling either cannot revive a revoked grant.
export async function selectableChatModels(
  db: DB,
  primary: string | null | undefined,
  onlyId?: string,
): Promise<AIModel[]> {
  const target = onlyId?.match(/^hub:([a-f0-9-]{36}):m:\d+:\d+$/)?.[1];
  if (onlyId && !target) return [];
  let query = db
    .selectFrom("ai_hub_models as m")
    .innerJoin("ai_hub_connections as c", "c.id", "m.connection_id")
    .innerJoin("ai_hub_policies as p", (join) => join.on("p.id", "=", "system"))
    .selectAll("m")
    .select([
      "c.source",
      "c.provider_family",
      "c.protocol",
      "c.origin",
      "c.base_path",
      "c.credential_ref",
      "p.revision as policy_revision",
    ])
    .where("p.chat_member_switch_enabled", "=", 1)
    .where("m.enabled", "=", 1)
    .where("m.member_selectable", "=", 1)
    .where("m.archived_at", "is", null)
    .where("c.enabled", "=", 1)
    .where("c.archived_at", "is", null)
    .orderBy("m.created_at")
    .orderBy("m.id");
  if (primary) query = query.where("m.id", "!=", primary);
  if (target) query = query.where("m.id", "=", target);
  const models: AIModel[] = [];
  for (const row of await query.execute()) {
    // UUID plus two decimal int32 revisions fits the 64-character preference.
    const id = `hub:${row.id}:m:${row.revision}:${row.policy_revision}`;
    if (onlyId && onlyId !== id) continue;
    const verified = verifiedCapabilities(row);
    if (!verified.includes("chat")) continue;
    const model = await projectRuntimeModel(
      db,
      row,
      row,
      chatGrants(verified),
      !onlyId,
    );
    models.push({ ...model, id, vendorId: id });
  }
  return models;
}

function chatGrants(verified: readonly UnifiedSlot[]): UnifiedSlot[] {
  return verified.includes("vision") ? ["chat", "vision"] : ["chat"];
}

export async function unifiedRuntimeModel(
  db: DB,
  id: string,
  slot: UnifiedSlot,
): Promise<AIModel> {
  const row = await readModel(db, id);
  const connection = await readConnection(db, row.connection_id);
  if (!connection.enabled || connection.archived_at)
    fail(409, "ai_hub_connection_unavailable");
  const verified = requireVerifiedCapability(row, slot);
  return projectRuntimeModel(
    db,
    row,
    connection,
    slot === "chat" ? chatGrants(verified) : [slot],
    false,
  );
}

/** Only this administrator probe may project a pending capability. Capture
 * both revisions before I/O so a stale result cannot endorse a new key. */
export async function prepareUnifiedProbe(
  db: DB,
  id: string,
  request: { slot?: UnifiedSlot; revision?: number },
) {
  const row = await readModel(db, id);
  const connection = await readConnection(db, row.connection_id);
  if (row.archived_at || connection.archived_at || !connection.enabled)
    fail(409, "ai_hub_model_unavailable");
  if (request.revision !== undefined && request.revision !== row.revision)
    fail(409, "ai_hub_revision_conflict");
  const declared = capabilitiesFrom(row.capabilities_json);
  const slot =
    request.slot ?? (declared.length === 1 ? declared[0] : undefined);
  if (!slot || !declared.includes(slot))
    fail(400, "ai_hub_capability_not_allowed");
  validateCapabilities(connection, [slot]);
  return {
    model: await projectRuntimeModel(db, row, connection, [slot], false),
    slot,
    revision: row.revision as number,
    connectionRevision: connection.revision as number,
  };
}

// Member discovery projects only model metadata. Only an exact, current grant
// may resolve its connection credential for an inference request.
async function projectRuntimeModel(
  db: DB,
  row: ModelRow,
  connection: Pick<
    Schema["ai_hub_connections"],
    | "source"
    | "provider_family"
    | "protocol"
    | "origin"
    | "base_path"
    | "credential_ref"
  >,
  capabilities: readonly string[],
  metadataOnly: boolean,
): Promise<AIModel> {
  const credential =
    !metadataOnly && connection.credential_ref
      ? await (db as any)
          .selectFrom("ai_hub_credentials")
          .selectAll()
          .where("id", "=", connection.credential_ref)
          .executeTakeFirst()
      : null;
  if (!metadataOnly && connection.credential_ref && !credential)
    fail(503, "ai_hub_credential_unavailable");
  let apiKey: string | null = null;
  if (credential) {
    const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
    try {
      apiKey = cipher.open(
        immutableBinding(
          row.connection_id,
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
  const localKeyless =
    !connection.credential_ref &&
    (connection.source === "gateway" ||
      ["ollama", "compatible"].includes(connection.provider_family)) &&
    isLocalHubOrigin(connection.origin);
  const imageProfile = capabilities.includes("image_generation")
    ? defaultImageProfile(provider as string, row.upstream_model)
    : undefined;
  return {
    id: row.id,
    vendorId: row.connection_id,
    provider: provider as any,
    baseUrl: connection.origin + connection.base_path,
    apiKey,
    model: row.upstream_model,
    alias: row.alias,
    apiMode: connection.protocol === "openai_responses" ? "responses" : "chat",
    gateway: connection.source === "gateway",
    localKeyless,
    embeddingApi: connection.source === "gateway" ? "openai" : undefined,
    enabled: true,
    tools: capabilities.includes("chat"),
    reasoning:
      row.reasoning_enabled === 1 &&
      supportsHubChatEffort(connection.source, connection.provider_family, connection.protocol) &&
      capabilities.includes("chat"),
    vision: capabilities.includes("vision"),
    embedding: capabilities.includes("embedding"),
    rerank: capabilities.includes("rerank"),
    imageGeneration: capabilities.includes("image_generation"),
    imageProfile: imageProfile?.id,
    imageSize: imageProfile?.defaultSize,
    embeddingDimensions: capabilities.includes("embedding")
      ? (row.dimensions ?? undefined)
      : undefined,
    maxInput: row.context_limit ?? 8192,
    maxOutput: row.max_output ?? 1024,
    inputRate: row.input_rate ?? 1,
    outputRate: row.output_rate ?? 1,
    imageRate: row.image_rate ?? 1,
    pdf:
      !!row.pdf_enabled &&
      (capabilities.includes("chat") || capabilities.includes("vision")),
  } as AIModel;
}

export async function markUnifiedModelVerified(
  db: DB,
  actor: string,
  id: string,
  expectedRevision: number,
  slot: UnifiedSlot,
  connectionRevision: number,
) {
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const row = await readModel(tx, id);
    const parent = await readConnection(tx, row.connection_id);
    if (row.archived_at || !parent.enabled || parent.archived_at)
      fail(409, "ai_hub_model_unavailable");
    if (
      row.revision !== expectedRevision ||
      parent.revision !== connectionRevision
    )
      fail(409, "ai_hub_revision_conflict");
    const declared = capabilitiesFrom(row.capabilities_json);
    if (!declared.includes(slot)) fail(400, "ai_hub_capability_not_allowed");
    const previous = verifiedCapabilities(row, declared);
    const verified = declared.filter(
      (cap) => cap === slot || previous.includes(cap),
    );
    const next = row.revision + 1;
    const result = await tx
      .updateTable("ai_hub_models")
      .set({
        enabled: 1,
        verified_capabilities_json: JSON.stringify(verified),
        revision: next,
        updated_at: new Date().toISOString(),
      })
      .where("id", "=", id)
      .where("revision", "=", row.revision)
      .executeTakeFirst();
    if (!result.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    await securityAudit(tx, actor, null, "ai.hub_model_verified", {
      id,
      slot,
      revision: next,
    });
    return {
      id,
      enabled: true,
      revision: next,
      verifiedCapabilities: verified,
    };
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
  const ambiguousVendors = duplicateLegacyIds(rawVendors);
  const vendors = rawVendors.flatMap((item) => {
    const parsed = legacyVendor.safeParse(item);
    if (!parsed.success || ambiguousVendors.has(parsed.data.id)) return [];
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
  const imageOverrides = await activeImageOverrideIds(
    db,
    Object.values(policy ?? {}),
  );
  const fallbacks: Record<UnifiedSlot, boolean> = {
    chat: legacy.some((model) => model.tools),
    search_summary:
      !!(chat?.hub_model_id ?? chat?.model_id) ||
      legacy.some((model) => !model.imageGeneration),
    vision: legacy.some(
      (model) => model.id === config?.mediaModel && model.vision,
    ),
    image_generation:
      imageOverrides.size > 0 ||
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
    policyContext: await hubPolicyContext(db, policies),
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
  if (
    !input.credential &&
    (!isLocalHubOrigin(address.origin) ||
      (input.source !== "gateway" &&
        !["ollama", "compatible"].includes(input.providerFamily)))
  )
    fail(400, "ai_hub_credential_required");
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
  if (input.capabilities.includes("embedding") !== !!input.dimensions)
    fail(400, "ai_hub_dimensions_required");
  const now = new Date().toISOString();
  return transact(db, async (tx: any) => {
    await checkHubAdmin(tx, actor);
    const connection = await readConnection(tx, input.connectionId);
    if (!connection.enabled || connection.archived_at)
      fail(409, "ai_hub_connection_unavailable");
    validateCapabilities(connection, input.capabilities, input.reasoning);
    const existing = await tx
      .selectFrom("ai_hub_models")
      .selectAll()
      .where("connection_id", "=", input.connectionId)
      .where("upstream_model", "=", input.upstreamModel)
      .executeTakeFirst();
    if (existing && !existing.archived_at) fail(409, "ai_hub_model_exists");
    const id = existing?.id ?? randomUUID();
    const row = {
      id,
      connection_id: input.connectionId,
      upstream_model: input.upstreamModel,
      alias: input.alias,
      capabilities_json: JSON.stringify(input.capabilities),
      verified_capabilities_json: "[]",
      dimensions: input.dimensions ?? null,
      context_limit: input.contextLimit,
      max_output: input.maxOutput,
      input_rate: input.inputRate,
      output_rate: input.outputRate,
      image_rate: input.imageRate,
      pdf_enabled: input.pdfEnabled ? 1 : 0,
      reasoning_enabled: input.reasoning ? 1 : 0,
      member_selectable: input.memberSelectable ? 1 : 0,
      enabled: 0,
      archived_at: null,
      revision: (existing?.revision ?? 0) + 1,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    if (existing) {
      const restored = await tx
        .updateTable("ai_hub_models")
        .set(row)
        .where("id", "=", id)
        .where("revision", "=", existing.revision)
        .where("archived_at", "is not", null)
        .executeTakeFirst();
      if (!restored.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    } else {
      const inserted = await tx
        .insertInto("ai_hub_models")
        .values(row)
        .onConflict((c: any) =>
          c.columns(["connection_id", "upstream_model"]).doNothing(),
        )
        .executeTakeFirst();
      if (!inserted.numInsertedOrUpdatedRows) fail(409, "ai_hub_model_exists");
    }
    await securityAudit(
      tx,
      actor,
      null,
      existing ? "ai.hub_model_restored" : "ai.hub_model_created",
      {
        id,
        connectionId: input.connectionId,
        capabilities: input.capabilities,
      },
    );
    return redactModel(row);
  });
}

async function protectCapabilityReferences(
  tx: DB,
  id: string,
  removed: UnifiedSlot[],
) {
  if (!removed.length) return;
  if (removed.includes("embedding") || removed.includes("rerank")) {
    const search = await lockSearchSettings(tx);
    if (
      (removed.includes("embedding") && search.embedding_model_id === id) ||
      (removed.includes("rerank") && search.rerank_model_id === id)
    )
      fail(409, "ai_hub_reference_exists");
    if (removed.includes("embedding")) {
      const operation = await activeRebuild(tx);
      if (
        operation &&
        [operation.old_model_id, operation.target_model_id].includes(id)
      )
        fail(409, "ai_hub_reference_exists");
    }
  }
  const slot = await tx
    .selectFrom("ai_hub_slots")
    .select("slot")
    .where("hub_model_id", "=", id)
    .where("slot", "in", removed)
    .executeTakeFirst();
  if (slot) fail(409, "ai_hub_reference_exists");
  if (removed.includes("image_generation")) {
    const policy = await tx
      .selectFrom("ai_hub_policies")
      .select([
        "image_generate_model_id",
        "image_reference_model_id",
        "image_edit_model_id",
      ])
      .where("id", "=", "system")
      .executeTakeFirst();
    if (policy && Object.values(policy).includes(id))
      fail(409, "ai_hub_reference_exists");
  }
}

async function capabilityChanges(
  tx: DB,
  row: ModelRow,
  input: z.infer<typeof modelPatch>,
) {
  const changingGrants = input.capabilities !== undefined || input.dimensions !== undefined;
  if (!changingGrants && !input.reasoning) return {};
  const previous = capabilitiesFrom(row.capabilities_json);
  const next = input.capabilities ?? previous;
  const parent = await readConnection(tx, row.connection_id);
  if (!parent.enabled || parent.archived_at)
    fail(409, "ai_hub_connection_unavailable");
  validateCapabilities(parent, next, input.reasoning);
  if (!changingGrants) return {};
  const embedding = next.includes("embedding");
  const dimensions =
    input.dimensions === undefined
      ? embedding
        ? row.dimensions
        : null
      : input.dimensions;
  if (embedding !== !!dimensions) fail(400, "ai_hub_dimensions_required");
  const revoked = previous.filter(
    (slot) =>
      !next.includes(slot) ||
      (slot === "embedding" && dimensions !== row.dimensions),
  );
  await protectCapabilityReferences(tx, row.id, revoked);
  // Freeze inherited NULL grants before adding labels. A changed vector
  // dimension is a new capability and cannot keep an old verification.
  const verified = verifiedCapabilities(row, previous).filter(
    (slot) => !revoked.includes(slot),
  );
  return {
    capabilities_json: JSON.stringify(next),
    verified_capabilities_json: JSON.stringify(verified),
    enabled: verified.length ? 1 : 0,
    dimensions,
  };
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
    const grants = await capabilityChanges(tx, row, input);
    const nextRevision = row.revision + 1;
    const now = new Date().toISOString();
    const changed = await tx
      .updateTable("ai_hub_models")
      .set({
        ...grants,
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
        ...(input.reasoning === undefined
          ? {}
          : { reasoning_enabled: input.reasoning ? 1 : 0 }),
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
  if (!current.enabled || current.archived_at)
    fail(409, "ai_hub_connection_unavailable");
  const active = (store: DB) =>
    store
      .selectFrom("ai_hub_models")
      .selectAll()
      .where("connection_id", "=", id)
      .where("archived_at", "is", null)
      .where("enabled", "=", 1)
      .orderBy("id")
      .execute();
  const models = await active(db);
  if (models.length) {
    // A connection with models is validated through the same capability probes
    // used by the admin diagnostics. This avoids requiring /models, which is
    // absent on several Anthropic and Gemini-compatible services.
    if (!probe) fail(502, "ai_hub_credential_probe_failed");
    for (const row of models) {
      // Never send pending capabilities to a provider during rotation.
      const slots = verifiedCapabilities(row);
      if (!slots.length) fail(502, "ai_hub_credential_probe_failed");
      for (const slot of slots) {
        const model = await projectRuntimeModel(db, row, current, [slot], true);
        if (
          !(await probe(
            { ...model, apiKey: credential, localKeyless: false },
            slot,
          ))
        )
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
    const latest = await active(tx);
    if (
      latest.length !== models.length ||
      latest.some(
        (m, i) => m.id !== models[i]?.id || m.revision !== models[i]?.revision,
      )
    )
      fail(409, "ai_hub_revision_conflict");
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
  const policy = await tx
    .selectFrom("ai_hub_policies")
    .select([
      "image_generate_model_id",
      "image_reference_model_id",
      "image_edit_model_id",
    ])
    .where("id", "=", "system")
    .executeTakeFirst();
  if (policy && Object.values(policy).includes(modelId))
    fail(409, "ai_hub_reference_exists");
  const checks: Array<[string, string, boolean?]> = [
    ["ai_hub_slots", "hub_model_id"],
    ["ai_hub_slots", "model_id"],
    ["ai_users", "default_model", true],
    ["ai_hub_embedding_rebuilds", "target_model_id"],
    ["ai_hub_embedding_rebuilds", "old_model_id"],
    ["ai_sessions", "model_id", true],
    ["ai_jobs", "model_id", true],
    ["ai_calls", "model_id", true],
  ];
  for (const [table, column, scoped] of checks) {
    // Inference IDs include the granting revision. Match the UUID boundary.
    const row = await tx
      .selectFrom(table)
      .select(column)
      .where((eb: any) => {
        const exact = eb(column, "=", modelId);
        return scoped
          ? eb.or([exact, eb(column, "like", `hub:${modelId}:%`)])
          : exact;
      })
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
    let value;
    try {
      value = JSON.parse(legacy.config);
    } catch {
      fail(503, "ai_hub_legacy_config_invalid");
    }
    if (!value || typeof value !== "object" || Array.isArray(value))
      fail(503, "ai_hub_legacy_config_invalid");
    const refs = [
      value.defaultModel,
      value.imageModel,
      value.mediaModel,
      value.imageToolModels?.generate,
      value.imageToolModels?.reference,
      value.imageToolModels?.edit,
    ];
    if (refs.includes(modelId)) fail(409, "ai_hub_reference_exists");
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
  if (!allowsServiceProvider(input.kind, input.provider))
    fail(400, "ai_hub_invalid_request");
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
    if (
      !allowsServiceProvider(row.service_kind, input.provider ?? row.provider)
    )
      fail(400, "ai_hub_invalid_request");
    const destinationChanged =
      (nextBaseUrl !== undefined && nextBaseUrl !== row.base_url) ||
      (input.provider !== undefined && input.provider !== row.provider);
    if (destinationChanged && row.credential_ref && !input.credential)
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
      hasLegacy: !!source,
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
  const {
    digest: sourceDigest,
    receipt,
    ambiguous,
  } = await legacyImportReceipt(db, value, vendors);
  const active =
    receipt?.status === "completed" ||
    receipt?.status === "completed_with_warnings"
      ? receipt
      : null;
  return {
    // Saving only site skills also creates the settings row. Empty model
    // lists and the built-in fetch default do not require migration.
    hasLegacy: !!(
      receipt ||
      source.skipped ||
      vendors.length ||
      models.length ||
      value.defaultModel ||
      value.imageModel ||
      value.mediaModel ||
      value.webSearch ||
      (value.webFetch &&
        (value.webFetch.provider !== "builtin" ||
          value.webFetch.apiKey ||
          value.webFetch.baseUrl)) ||
      Object.values(value.imageToolModels ?? {}).some(Boolean)
    ),
    available: !ambiguous && (!!active || vendors.length > 0),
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
      ...(ambiguous ||
      source.skipped ||
      active?.status === "completed_with_warnings"
        ? ["legacy_items_skipped"]
        : []),
    ],
  };
}

const receiptEntries = z.array(z.object({ id: z.string().uuid() }));
const receiptMapping = z.object({
  connections: receiptEntries.min(1),
  models: receiptEntries,
});

async function importBatch(tx: DB, raw: string) {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    fail(503, "ai_hub_import_mapping_invalid");
  }
  const parsed = receiptMapping.safeParse(value);
  if (!parsed.success) fail(503, "ai_hub_import_mapping_invalid");
  const connectionIds = parsed.data.connections.map((v) => v.id);
  const modelIds = parsed.data.models.map((v) => v.id);
  const connections = await tx
    .selectFrom("ai_hub_connections")
    .select(["id", "revision", "origin", "base_path", "archived_at", "enabled"])
    .where("id", "in", connectionIds)
    .execute();
  const models = modelIds.length
    ? await tx
        .selectFrom("ai_hub_models")
        .select(["id", "connection_id", "revision"])
        .where("id", "in", modelIds)
        .execute()
    : [];
  if (
    connections.length !== connectionIds.length ||
    models.length !== modelIds.length
  )
    fail(409, "ai_hub_import_records_missing");
  if (models.some((m) => !connectionIds.includes(m.connection_id)))
    fail(503, "ai_hub_import_mapping_invalid");
  return { connections, models, modelIds };
}

// Revoke this batch's own grants, never another model's. A policy override
// or a rebuild in flight must be dealt with explicitly before revocation.
async function guardRollback(tx: DB, ids: string[]) {
  const policy = await tx
    .selectFrom("ai_hub_policies")
    .select([
      "image_generate_model_id",
      "image_reference_model_id",
      "image_edit_model_id",
    ])
    .where("id", "=", "system")
    .executeTakeFirst();
  if (policy && Object.values(policy).some((id) => id && ids.includes(id)))
    fail(409, "ai_hub_reference_exists");
  const operation = await activeRebuild(tx);
  if (
    operation &&
    (ids.includes(operation.target_model_id) ||
      (operation.old_model_id && ids.includes(operation.old_model_id)))
  )
    fail(409, "ai_hub_reference_exists");
  const job = await tx
    .selectFrom("ai_jobs")
    .select("id")
    .where("status", "in", ["queued", "running", "awaiting_approval"])
    .where((eb) =>
      eb.or([
        eb("model_id", "in", ids),
        ...ids.map((id) => eb("model_id", "like", `hub:${id}:%`)),
      ]),
    )
    .executeTakeFirst();
  if (job) fail(409, "ai_hub_reference_exists");
}

async function retireUnusedParent(
  tx: DB,
  id: string,
  revision: number,
  now: string,
) {
  const child = await tx
    .selectFrom("ai_hub_models")
    .select("id")
    .where("connection_id", "=", id)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (child) return false;
  try {
    await assertNoReferences(tx, id);
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.message === "ai_hub_reference_exists" ||
        error.message === "ai_hub_legacy_config_invalid")
    )
      return false;
    throw error;
  }
  const changed = await tx
    .updateTable("ai_hub_connections")
    .set({
      enabled: 0,
      archived_at: now,
      updated_at: now,
      revision: revision + 1,
    })
    .where("id", "=", id)
    .where("revision", "=", revision)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  return !!changed.numUpdatedRows;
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
  if (legacyImportDigest(source.value) !== sourceDigest)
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
    const {
      digest: currentDigest,
      receipt: existing,
      ambiguous,
    } = await legacyImportReceipt(tx, value, source.vendors);
    if (ambiguous || currentDigest !== sourceDigest)
      fail(409, "ai_hub_legacy_digest_conflict");
    if (existing) {
      if (
        existing.status === "completed" ||
        existing.status === "completed_with_warnings"
      )
        return { id: existing.id, status: existing.status, idempotent: true };
      if (existing.status !== "rolled_back")
        fail(409, "ai_hub_import_not_reimportable");

      const { connections, models } = await importBatch(
        tx,
        existing.mapping_json,
      );
      let importWarnings: unknown;
      try {
        importWarnings = JSON.parse(existing.warnings_json);
      } catch {
        fail(503, "ai_hub_import_mapping_invalid");
      }
      if (!Array.isArray(importWarnings))
        fail(503, "ai_hub_import_mapping_invalid");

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
        // Retained parents may already serve manually added models.
        if (connection.enabled && !connection.archived_at) continue;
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
            verified_capabilities_json: "[]",
            reasoning_enabled: 0,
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
        verified_capabilities_json: "[]",
        dimensions: model.embeddingDimensions ?? null,
        context_limit: model.maxInput ?? 8192,
        max_output: model.maxOutput ?? 1024,
        input_rate: model.inputRate ?? 1,
        output_rate: model.outputRate ?? 1,
        image_rate: model.imageRate ?? 1,
        pdf_enabled: model.pdf ? 1 : 0,
        reasoning_enabled: 0,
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

    const { connections, modelIds } = await importBatch(
      tx,
      receipt.mapping_json,
    );
    const now = new Date().toISOString();

    // Only clear bindings that still point at this batch. Legacy catalog
    // references remain intact, and no usage, audit, session, or index rows
    // are deleted by rollback.
    if (modelIds.length) {
      await guardRollback(tx, modelIds);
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
        .set((eb: any) => ({
          enabled: 0,
          archived_at: now,
          updated_at: now,
          revision: eb("revision", "+", 1),
        }))
        .where("id", "in", modelIds)
        .where("archived_at", "is", null)
        .execute();
    }
    let retired = 0;
    for (const parent of connections) {
      if (await retireUnusedParent(tx, parent.id, parent.revision, now))
        retired++;
    }

    const changed = await tx
      .updateTable("ai_hub_imports")
      .set({ status: "rolled_back", completed_at: now })
      .where("id", "=", importId)
      .where("status", "like", "completed%")
      .executeTakeFirst();
    if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    await securityAudit(tx, actor, null, "ai.hub_legacy_import_rolled_back", {
      importId,
      modelCount: modelIds.length,
      connectionCount: retired,
      preservedConnections: connections.length - retired,
    });
    return {
      id: importId,
      status: "rolled_back",
      idempotent: false,
      restoredLegacyFallback: true,
    };
  });
}
