import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Selectable } from "kysely";
import type { DB, Schema } from "../../../../db/src/schema.js";
import { createCredentialCipher } from "../../shared/credential-cipher.js";
import { fail } from "../../shared/errors.js";
import { activeRebuild, lockSearchSettings } from "./embedding-rebuild.js";
import { securityAudit } from "../identity/accounts.js";
import { checkHubAdmin, hubCredentialBinding } from "./hub.js";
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
import { type AIModel, hubPolicyContext } from "./config.js";
import { supportsHubChatEffort, webServiceProviders } from "./providers.js";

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
        hubCredentialBinding(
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

// Configuration hints only. Never probe an upstream or resolve a member's
// personal preferences when rendering the administrator's slot cards.
export async function listUnifiedSlots(db: DB) {
  const rows = await db.selectFrom("ai_hub_slots").selectAll().execute();
  const policy = await db
    .selectFrom("ai_hub_policies")
    .select([
      "image_generate_model_id",
      "image_reference_model_id",
      "image_edit_model_id",
    ])
    .where("id", "=", "system")
    .executeTakeFirst();
  const chat = rows.find((row) => row.slot === "chat");
  const imageOverrides = await activeImageOverrideIds(
    db,
    Object.values(policy ?? {}),
  );
  const fallbacks: Record<UnifiedSlot, boolean> = {
    chat: false,
    search_summary: !!(chat?.hub_model_id ?? chat?.model_id),
    vision: false,
    image_generation: imageOverrides.size > 0,
    embedding: false,
    rerank: false,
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
          hubCredentialBinding(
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
        hubCredentialBinding(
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
          hubCredentialBinding(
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
          hubCredentialBinding(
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
