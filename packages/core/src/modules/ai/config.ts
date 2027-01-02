import { createCredentialCipher } from "../../shared/credential-cipher.js";
import { hubCredentialBinding, routeModels } from "./hub.js";
import { defaultOfficialSkills } from "./skills.js";
import { z } from "zod";
import { sql } from "kysely";
import type { DB } from "../../../../db/src/index.js";
import { transact } from "../../../../db/src/transactions.js";
import { fail } from "../../shared/errors.js";
import { requireCapability } from "../access/operation-policy.js";
import { aiProviders, supportsRerank, webSearchConfigured, webServiceProviders } from "./providers.js";
import { imageProfileForModel, type ImageOperation } from "./image-model-catalog.js";

const requiredServiceUrl = z.string().max(2000).url().refine((url) => /^https?:\/\//i.test(url));
const usageRate = z
  .number()
  .min(0)
  .max(1000)
  .refine(
    (value) =>
      Math.abs(value * 1_000_000 - Math.round(value * 1_000_000)) < 0.000001,
    "Token 速率最多六位小数",
  );
export const modelSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    vendorId: z
      .string()
      .regex(/^[a-zA-Z0-9_-]{1,64}$/)
      .optional(),
    provider: z.enum(aiProviders.map((p) => p.id)).optional(),
    apiMode: z.enum(["chat", "responses"]).optional(),
    apiVersion: z.string().max(60).optional(),
    vision: z.boolean().optional(),
    pdf: z.boolean().optional(),
    reasoning: z.boolean().optional(),
    imageGeneration: z.boolean().optional(),
    imageProfile: z.string().max(160).optional(),
    embedding: z.boolean().optional(),
    rerank: z.boolean().optional(),
    embeddingApi: z.enum(["openai", "doubao-multimodal"]).optional(),
    embeddingDimensions: z.number().int().min(1).max(65536).optional(),
    imageSize: z
      .string()
      .regex(/^\d{2,4}x\d{2,4}$/)
      .optional(),
    model: z.string().trim().min(1).max(160),
    alias: z.string().trim().max(80),
    baseUrl: requiredServiceUrl,
    apiKey: z.string().max(8000).nullable(),
    enabled: z.boolean(),
    inputRate: usageRate.optional(),
    outputRate: usageRate.optional(),
    imageRate: z.number().int().min(0).max(1000000000).optional(),
    maxInput: z.number().int().min(1000).max(10000000),
    maxOutput: z.number().int().min(32).max(1000000),
    tools: z.boolean(),
  })
  .strict();
export const vendorSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    name: z.string().trim().min(1).max(80),
    provider: z.enum(aiProviders.map((p) => p.id)),
    baseUrl: requiredServiceUrl,
    apiKey: z.string().max(8000).nullable(),
    apiVersion: z.string().max(60).optional(),
    enabled: z.boolean(),
  })
  .strict();
export const officialSkillSchema = z.object({
  overrideFields: z.array(z.enum(["name", "description", "content", "formats"])).max(4).optional(),
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(500),
  content: z.string().trim().min(1).max(12000),
  formats: z.array(z.enum(["rich_text", "markdown", "spreadsheet", "canvas", "presentation"])).max(5),
  enabled: z.boolean(),
}).strict();
export type AIVendor = z.infer<typeof vendorSchema>;
type ServiceConfig<K extends keyof typeof webServiceProviders> = {
  provider: (typeof webServiceProviders)[K][number];
  apiKey?: string | null;
  baseUrl?: string;
};
export interface AIConfig {
  display: "alias" | "real";
  defaultModel: string;
  mediaModel?: string;
  imageModel?: string;
  imageToolModels?: Partial<Record<ImageOperation, string>>;
  memoryEnabled: boolean;
  historyRounds: number;
  maxSteps: number;
  chatMemberSwitchEnabled?: boolean;
  webSearch?: ServiceConfig<"web_search"> & { apiKey: string | null };
  webFetch?: ServiceConfig<"web_fetch">;
  models: AIModel[];
  vendors: AIVendor[];
}
// Transport markers are set only by the Hub resolver.
export type AIModel = z.infer<typeof modelSchema> & { gateway?: boolean; localKeyless?: boolean };

function validRanker(model: AIModel) {
  return (
    model.rerank === true && supportsRerank(model.provider) &&
    !model.embedding && !model.imageGeneration &&
    !model.tools && !model.vision && !model.pdf
  );
}
function isHubRuntimeModel(model: Pick<AIModel, "id" | "apiKey" | "vendorId">) {
  return !model.apiKey && !!model.vendorId && model.id.includes(":");
}

/** Only the search administrator's explicit selection can activate a ranker. */
export function rerankModel(config: AIConfig, id: string | null): AIModel | null {
  const model = config.models.find((m) => m.id === id);
  if (
    !model?.enabled || !validRanker(model) ||
    !config.vendors.some((v) => v.id === model.vendorId && v.enabled) ||
    (!model.apiKey?.trim() && model.provider !== "ollama" && !model.localKeyless)
  ) return null;
  return model;
}

export function modelUsageRates(
  model: Pick<AIModel, "inputRate" | "outputRate" | "imageRate">,
) {
  return {
    input: model.inputRate ?? 1,
    output: model.outputRate ?? 1,
    image: model.imageRate ?? 1,
  };
}
export const aiDefaults: AIConfig = {
  display: "alias",
  defaultModel: "",
  memoryEnabled: true,
  historyRounds: 6,
  maxSteps: 12,
  models: [],
  vendors: [],
  webFetch: { provider: "builtin", apiKey: null },
};
type ServiceBindings = { web_search_service_id: string | null; web_fetch_service_id: string | null };

async function policyServices(db: DB, policy: ServiceBindings, mode: "runtime" | "preview") {
  const serviceIds = [policy.web_search_service_id, policy.web_fetch_service_id].filter((id): id is string => !!id);
  const serviceRows = serviceIds.length
    ? await db.selectFrom("ai_hub_services").selectAll().where("id", "in", serviceIds).execute()
    : [];
  const serviceConfig = async <K extends keyof typeof webServiceProviders>(id: string | null, kind: K) => {
    if (!id) return undefined;
    const service = serviceRows.find((item) => item.id === id);
    if (!service || service.service_kind !== kind || !service.enabled || service.archived_at) return undefined;
    let apiKey: string | null = null;
    if (service.credential_ref) {
      const credential = await db.selectFrom("ai_hub_credentials").select("sealed").where("id", "=", service.credential_ref).executeTakeFirst();
      if (!credential) return undefined;
      let cipher: ReturnType<typeof createCredentialCipher> | undefined;
      try {
        cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
        const binding = hubCredentialBinding(
          service.id,
          service.base_url ?? "builtin://local",
          "",
          "service:" + kind,
          service.credential_ref,
        );
        apiKey = cipher.open(binding, JSON.parse(credential.sealed));
      } catch (error) {
        // A missing host key must still stop inference. Administrators need
        // to be able to inspect and repair the binding without that key.
        if (!cipher && mode === "runtime") throw error;
        return undefined;
      } finally {
        cipher?.dispose();
      }
    }
    const provider = webServiceProviders[kind].find((name) => name === service.provider);
    if (!provider) return undefined;
    return { provider: provider as (typeof webServiceProviders)[K][number], baseUrl: service.base_url ?? undefined, apiKey };
  };
  return {
    webSearch: await serviceConfig(policy.web_search_service_id, "web_search"),
    webFetch: await serviceConfig(policy.web_fetch_service_id, "web_fetch"),
  };
}

// A first policy uses the same product defaults as the runtime. Do not inspect
// the shared skill record to infer whether this is a new or upgraded site.
export async function hubPolicyContext(db: DB, policy?: ServiceBindings) {
  const bound = policy && await policyServices(db, policy, "preview");
  return {
    defaults: {
      display_mode: aiDefaults.display,
      history_rounds: aiDefaults.historyRounds,
      max_steps: aiDefaults.maxSteps,
      memory_enabled: aiDefaults.memoryEnabled,
    },
    webSearch: {
      fallback: null,
      unavailable: !!policy?.web_search_service_id && !webSearchConfigured(bound?.webSearch),
    },
    webFetch: {
      fallback: "builtin" as const,
      unavailable: !!policy?.web_fetch_service_id && !bound?.webFetch,
    },
  };
}

export async function aiConfig(db: DB): Promise<AIConfig & { revision: number }> {
  const policy = await db.selectFrom("ai_hub_policies").selectAll()
    .where("id", "=", "system").executeTakeFirst();
  const defaults = { ...aiDefaults, models: [], vendors: [], revision: 0 };
  if (!policy) return defaults;
  const services = await policyServices(db, policy, "runtime");
  return {
    ...defaults,
    display: policy.display_mode === "real" ? "real" : "alias",
    historyRounds: policy.history_rounds,
    maxSteps: policy.max_steps,
    memoryEnabled: !!policy.memory_enabled,
    chatMemberSwitchEnabled: !!policy.chat_member_switch_enabled,
    webSearch: services.webSearch,
    webFetch: policy.web_fetch_service_id ? services.webFetch : defaults.webFetch,
    revision: policy.revision,
  };
}
// A skill edit shares the settings revision, but never needs model or service secrets.
function skillSettings(raw: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    fail(503, "ai_hub_legacy_config_invalid");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail(503, "ai_hub_legacy_config_invalid");
  return value as Record<string, unknown>;
}

export async function readOfficialSkills(db: DB) {
  const row = await db
    .selectFrom("account_settings")
    .select(["config", "revision"])
    .where("id", "=", "ai")
    .executeTakeFirst();
  const stored = officialSkillSchema.array().max(30).optional().safeParse(
    row ? skillSettings(row.config).officialSkills : undefined,
  );
  if (!stored.success) fail(503, "ai_hub_invalid_official_skills");
  return { revision: row?.revision ?? 0, skills: refreshOfficialSkills(stored.data) };
}

export async function saveOfficialSkills(db: DB, input: unknown, revision: number) {
  const parsed = z.object({ skills: officialSkillSchema.array().max(30) }).strict().safeParse(input);
  if (!parsed.success) fail(400, "ai_hub_invalid_official_skills");
  if (new Set(parsed.data.skills.map((skill) => skill.id)).size !== parsed.data.skills.length)
    fail(400, "ai_hub_duplicate_official_skill");
  return transact(db, async (tx) => {
    const row = await tx.selectFrom("account_settings").selectAll().where("id", "=", "ai").executeTakeFirst();
    const currentRevision = row?.revision ?? 0;
    if (currentRevision !== revision) fail(409, "ai_hub_revision_conflict");
    const config: Record<string, unknown> = row ? skillSettings(row.config) : {};
    const skills = parsed.data.skills.map(refreshOfficialSkill);
    config.officialSkills = skills;
    const nextRevision = currentRevision + 1;
    if (!row) {
      const inserted = await tx.insertInto("account_settings")
        .values({ id: "ai", config: JSON.stringify(config), revision: nextRevision })
        .onConflict((oc) => oc.column("id").doNothing()).executeTakeFirst();
      if (!inserted.numInsertedOrUpdatedRows) fail(409, "ai_hub_revision_conflict");
    } else {
      const changed = await tx.updateTable("account_settings").set({ config: JSON.stringify(config), revision: nextRevision }).where("id", "=", "ai").where("revision", "=", revision).executeTakeFirst();
      if (!changed.numUpdatedRows) fail(409, "ai_hub_revision_conflict");
    }
    return { revision: nextRevision, skills };
  });
}
function refreshOfficialSkill(skill: z.infer<typeof officialSkillSchema>) {
  const builtin = defaultOfficialSkills.find((entry) => entry.id === skill.id);
  const { overrideFields, ...value } = skill;
  if (!builtin) return value;
  const fields = [...new Set(overrideFields)];
  return {
    ...builtin,
    enabled: skill.enabled,
    ...(fields.length ? { overrideFields: fields } : {}),
    ...Object.fromEntries(fields.map((field) => [field, skill[field]])),
  };
}
function refreshOfficialSkills(stored: z.infer<typeof officialSkillSchema>[] | undefined) {
  return stored?.length ? stored.map(refreshOfficialSkill) : defaultOfficialSkills;
}
export function displayModel(
  config: Pick<AIConfig, "display">,
  model: Pick<AIModel, "model" | "alias">,
) {
  return config.display === "alias" ? model.alias : model.model;
}
export async function aiUser(db: DB, userId: string) {
  await db
    .insertInto("ai_users")
    .values({
      user_id: userId,
      default_model: null,
      memory_enabled: 1,
      memory_revision: 0,
      lock_version: 0,
    })
    .onConflict((oc) => oc.column("user_id").doNothing())
    .execute();
  return db
    .selectFrom("ai_users")
    .selectAll()
    .where("user_id", "=", userId)
    .executeTakeFirstOrThrow();
}
export async function lockAIUser(db: DB, userId: string) {
  await aiUser(db, userId);
  await db
    .updateTable("ai_users")
    .set({ lock_version: sql`lock_version + 1` })
    .where("user_id", "=", userId)
    .execute();
}
export async function availableModels(db: DB, userId: string) {
  await requireCapability(db, userId, "ai.create");
  const config = await routeModels(db, await aiConfig(db), ["chat", "vision", "image_generation"]);
  const models = config.models.filter(
    (m) =>
      // A vision or image binding may also advertise tools. It does not
      // itself grant a member the right to select that model for chat.
      (m.id === config.bindings.chat?.modelId || m.id.includes(":m:")) &&
      m.enabled &&
      !m.embedding &&
      !m.rerank &&
      m.tools &&
      config.vendors.some((v) => v.id === m.vendorId && v.enabled) &&
      (!!m.apiKey || m.provider === "ollama" || isHubRuntimeModel(m)),
  );
  return { config, models };
}
export async function requireModel(db: DB, userId: string, id: string) {
  const { config, models } = await availableModels(db, userId);
  const model = models.find((m) => m.id === id);
  if (!model) fail(403, "所选模型未启用或尚未配置", { code: "model_not_enabled" });
  return { config, model };
}
/** Reading and verification do not need tool calling. Agent selection still does. */
export async function availableInferenceModels(db: DB, userId: string, target?: string) {
  await requireCapability(db, userId, "ai.create");
  const config = await routeModels(
    db,
    await aiConfig(db),
    target ? ["chat", "vision", "search_summary"] : ["chat", "search_summary"],
    target,
  );
  const models = config.models.filter((m) =>
    m.enabled && !m.embedding && !m.rerank && !m.imageGeneration &&
    config.vendors.some((v) => v.id === m.vendorId && v.enabled) &&
    (!!m.apiKey || m.provider === "ollama" || isHubRuntimeModel(m))
  );
  return { config, models };
}
export async function requireInferenceModel(db: DB, userId: string, id: string) {
  const { config, models } = await availableInferenceModels(db, userId, id);
  const model = models.find((m) => m.id === id);
  if (!model) fail(403, "所选推理模型未启用或尚未配置", { code: "model_inference_not_enabled" });
  return {config,model};
}
export async function requireImageModel(db: DB, userId: string, id: string, operation?: ImageOperation) {
  await requireCapability(db, userId, "ai.create");
  const config = await routeModels(db, await aiConfig(db), ["image_generation", "vision"]);
  const model = config.models.find((m) => m.id === id || m.id.startsWith(`${id}:i:`));
  const hubRuntimeModel = !!model && model.id.includes(":i:");
  if (
    !model?.enabled ||
    model.embedding ||
    model.rerank ||
    !model.imageGeneration ||
    (!model.apiKey && !hubRuntimeModel) ||
    !config.vendors.some((v) => v.id === model.vendorId && v.enabled)
  )
    fail(403, "图片生成模型未配置或未启用", { code: "image_model_not_enabled" });
  const profile = imageProfileForModel(model);
  if (!profile) fail(400, "所选图片模型没有已实现的适配器", { code: "image_profile_invalid" });
  if (operation && !profile.operations.includes(operation)) fail(400, "所选模型不支持这项图片操作", { code: "image_operation_unsupported" });
  return { config, model, profile };
}
