import type { MessageKey, MessageValues } from "@doca/i18n";

export type Slot =
  | "chat"
  | "search_summary"
  | "vision"
  | "image_generation"
  | "embedding"
  | "rerank";
export type Capability = Slot;
export type Connection = {
  id: string;
  source: "direct" | "gateway";
  providerFamily: string;
  gatewayKind: string | null;
  protocol: string;
  origin: string;
  basePath: string;
  name: string;
  enabled: boolean;
  revision: number;
  hasCredential: boolean;
  archivedAt?: string | null;
};
export type Model = {
  id: string;
  connectionId: string;
  upstreamModel: string;
  alias: string;
  capabilities: Capability[];
  verifiedCapabilities: Capability[];
  dimensions: number | null;
  contextLimit: number;
  maxOutput: number;
  inputRate: number;
  outputRate: number;
  imageRate: number;
  pdfEnabled: boolean;
  reasoning?: boolean;
  memberSelectable: boolean;
  enabled: boolean;
  revision: number;
  archivedAt?: string | null;
};
export type Service = {
  id: string;
  kind: "web_search" | "web_fetch";
  provider: string;
  baseUrl: string | null;
  enabled: boolean;
  revision: number;
  hasCredential: boolean;
};
export type Policy = {
  id?: string;
  chat_member_switch_enabled?: boolean;
  display_mode?: "alias" | "real";
  history_rounds?: number;
  max_steps?: number;
  memory_enabled?: boolean;
  image_generate_model_id?: string | null;
  image_reference_model_id?: string | null;
  image_edit_model_id?: string | null;
  web_search_service_id?: string | null;
  web_fetch_service_id?: string | null;
  revision?: number;
};
export type SlotBinding = {
  slot: Slot;
  modelId: string | null;
  legacyModelId: string | null;
  fallbackConfigured: boolean;
  revision: number;
};
export type HubData = {
  connections: Connection[];
  models: Model[];
  services: Service[];
  policy: Policy | null;
  policyContext: Awaited<
    ReturnType<typeof import("@core/modules/ai/config.js").hubPolicyContext>
  >;
};
export type RebuildOperation = {
  operationId: string;
  status: string;
  targetModelId: string;
  dimensions: number | null;
  retained: boolean;
  swapConfirmed: boolean;
  error?: string | null;
  createdAt: string;
  updatedAt: string;
};
export type LegacyPreview = {
  noticeScope: string;
  hasLegacy: boolean;
  activeImportId: string | null;
  available: boolean;
  digest: string | null;
  revision: number;
  vendors: {
    id: string;
    provider: string;
    baseUrl?: string;
    hasKey: boolean;
  }[];
  models: {
    id: string;
    vendorId: string;
    model: string;
    alias: string;
    capabilities: Record<string, boolean>;
  }[];
  policy?: { display: string; historyRounds: number; maxSteps: number };
  warnings: string[];
};
export type ConnectionDraft = {
  source: "direct" | "gateway";
  providerFamily: string;
  gatewayKind: string | null;
  protocol: string;
  origin: string;
  basePath: string;
  name: string;
  credential: string;
};

export const slots: Slot[] = [
  "chat",
  "search_summary",
  "vision",
  "image_generation",
  "embedding",
  "rerank",
];
export const protocols = [
  "openai_compatible",
  "openai_responses",
  "anthropic",
  "gemini",
] as const;
export const gatewayKinds = [
  "new-api",
  "magpie",
  "bifrost",
  "litellm",
  "openai-compatible",
] as const;
export const directProviders = [
  "deepseek",
  "openai",
  "anthropic",
  "google",
  "azure",
  "qwen",
  "siliconflow",
  "ollama",
];
export const capabilityList = slots;

export function text(
  t: (key: MessageKey, values?: MessageValues) => string,
  key: string,
  values?: MessageValues,
) {
  return t(key as MessageKey, values);
}
export function errorCode(error: unknown) {
  const value = error as { payload?: { message?: unknown }; message?: unknown };
  const message = value?.payload?.message ?? value?.message;
  return typeof message === "string" ? message : "ai_hub_request_failed";
}
export function safeError(
  t: (key: MessageKey, values?: MessageValues) => string,
  error: unknown,
) {
  const code = errorCode(error);
  const known: Record<string, string> = {
    ai_hub_revision_conflict: "aiHub.conflict",
    ai_hub_legacy_revision_conflict: "aiHub.conflict",
    ai_hub_legacy_digest_conflict: "aiHub.conflict",
    ai_hub_rebuild_required: "aiHub.rebuildRequired",
    ai_hub_probe_failed: "aiHub.probeFailed",
    ai_hub_origin_not_allowed: "aiHub.originPolicy",
    ai_hub_connection_unavailable: "aiHub.connectionUnavailable",
    ai_hub_model_unavailable: "aiHub.unavailable",
    ai_hub_index_unconfirmed: "aiHub.blocked",
    ai_hub_reference_exists: "aiHub.referenceExists",
    ai_hub_credential_required_for_endpoint_change:
      "aiHub.credentialEndpointChange",
  };
  return text(t, known[code] ?? "aiHub.requestFailed");
}
export function path(suffix: string) {
  return `/admin/ai/hub/unified${suffix}`;
}
export function rebuildPath(suffix = "") {
  return `/admin/ai/hub/embedding-rebuilds${suffix}`;
}

export type PolicyDraft = ReturnType<typeof policyDraft>;
export function policyDraft(policy: Policy | null) {
  return {
    revision: policy?.revision ?? 0,
    chatMemberSwitchEnabled: !!policy?.chat_member_switch_enabled,
    displayMode: policy?.display_mode ?? "alias",
    historyRounds: policy?.history_rounds ?? 6,
    maxSteps: policy?.max_steps ?? 12,
    memoryEnabled: policy?.memory_enabled !== false,
    imageGenerateModelId: policy?.image_generate_model_id ?? null,
    imageReferenceModelId: policy?.image_reference_model_id ?? null,
    imageEditModelId: policy?.image_edit_model_id ?? null,
    webSearchServiceId: policy?.web_search_service_id ?? null,
    webFetchServiceId: policy?.web_fetch_service_id ?? null,
  };
}
export function verified(model: Model, slot: Slot) {
  return (
    model.enabled &&
    !model.archivedAt &&
    model.capabilities.includes(slot) &&
    model.verifiedCapabilities.includes(slot)
  );
}
export function invalidImageOverride(
  draft: ReturnType<typeof policyDraft>,
  models: Model[],
) {
  return [
    draft.imageGenerateModelId,
    draft.imageReferenceModelId,
    draft.imageEditModelId,
  ].some(
    (id) =>
      id != null &&
      !models.some((m) => m.id === id && verified(m, "image_generation")),
  );
}
