import type { MessageKey } from "@doca/i18n";
import type {
  gateways,
  HubSlot,
  HubCatalogModel,
  HubBinding,
} from "@core/modules/ai/hub.js";
import type { aiProviders } from "@core/modules/ai/providers.js";
import { api } from "@web/shared/api.js";

export type Gateway = (typeof gateways)[number];
export const gatewayNames: Record<Gateway, string> = {
  magpie: "Magpie",
  "new-api": "New API",
  bifrost: "Bifrost",
  litellm: "LiteLLM",
  "openai-compatible": "OpenAI-compatible",
};
export const slots = [
  "chat",
  "embedding",
  "rerank",
  "vision",
  "search_summary",
] as const satisfies readonly HubSlot[];
export type HubCatalog = {
  providers: typeof aiProviders;
  gateways: readonly Gateway[];
  models: HubCatalogModel[];
  slots: Record<HubSlot, HubBinding>;
  metadata: {
    revision: number;
    status: "verified" | "stale";
    provenance: "bundled" | "refresh";
    fetchedAt: string;
    models: {
      provider: HubCatalogModel["provider"];
      model: string;
      capabilities: HubSlot[];
    }[];
  };
};
export type Operation = {
  operationId: string;
  targetModelId: string;
  updatedAt: string;
  dimensions: number;
  retained: boolean;
  swapConfirmed: boolean;
  status:
    | "queued"
    | "building"
    | "draining"
    | "swapping"
    | "verifying"
    | "cancelling"
    | "ambiguous"
    | "completed"
    | "cancelled"
    | "failed";
};
export type Diagnostics = {
  slots: Record<
    HubSlot,
    {
      revision: number;
      source: "hub" | "chat" | "legacy";
      status: "unavailable" | "configured" | "unbound";
    }
  >;
};
export const operationsPath = "/embedding-rebuilds";
export const running = (op: Operation) =>
  !["completed", "cancelled", "failed"].includes(op.status);
export function hubApi<T>(
  suffix: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
) {
  return api<T>("/admin/ai/hub" + suffix, method, body, signal);
}

export function hubErrorCode(error: unknown) {
  return (error as { payload?: { message?: string } } | null)?.payload?.message;
}

// Only present our own catalog keys. Never include an upstream response,
// a credential reference, the input object or an exception message.
export function hubError(error: unknown): MessageKey {
  switch (hubErrorCode(error)) {
    case "ai_hub_probe_failed":
      return "aiHub.probeFailed";
    case "ai_hub_discovery_failed":
      return "aiHub.discoverFailed";
    case "ai_hub_index_unconfirmed":
      return "aiHub.blocked";
    case "ai_hub_rebuild_unavailable":
      return "aiHub.notReady";
    case "ai_hub_rebuild_in_progress":
      return "aiHub.busy";
    case "ai_hub_credential_unavailable":
      return "aiHub.unavailable";
  }
  const status = (error as { status?: number } | null)?.status;
  return status === 409
    ? "aiHub.conflict"
    : status === 400
      ? "aiHub.invalid"
      : "aiHub.failed";
}
