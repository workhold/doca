import { z } from "zod";
import {
  unifiedProtocol,
  unifiedGatewayKind,
} from "@core/modules/ai/hub-unification.js";
import type { DB } from "@db/index.js";
import {
  checkHubAdmin,
  createHubEntry,
  hubUpstreamId,
  resolveGatewayAccess,
} from "@core/modules/ai/hub.js";
import {
  gatewayBase,
  gatewayPinnedFetch,
  isLocalHubOrigin,
} from "@core/modules/ai/gateway.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import { fail } from "@core/shared/errors.js";
import { readBounded } from "../../plugins/store.js";

type Protocol = z.infer<typeof unifiedProtocol>;
type Access = { baseUrl: string; apiKey?: string; protocol?: Protocol };
const target = z
  .object({
    origin: z.string().max(512),
    basePath: z.string().max(200).optional(),
    gateway: unifiedGatewayKind,
    protocol: unifiedProtocol,
    providerFamily: z.string().min(1).max(80),
    apiKey: createHubEntry.shape.apiKey,
  })
  .strict();

async function accessFor(db: DB, body: unknown): Promise<Access> {
  if (!body || typeof body !== "object" || !("protocol" in body))
    return resolveGatewayAccess(db, body);
  const input = target.safeParse(body);
  if (!input.success) fail(400, "ai_hub_invalid_model");
  const { apiKey, protocol, providerFamily } = input.data;
  const { origin, basePath } = gatewayBase(
    input.data.origin,
    input.data.basePath,
  );
  if (
    !apiKey &&
    (!isLocalHubOrigin(origin) ||
      !["ollama", "compatible"].includes(providerFamily))
  )
    fail(400, "ai_hub_invalid_model");
  return { baseUrl: origin + basePath, apiKey, protocol };
}
type Directory = {
  models: { id: string }[];
  truncated: boolean;
  protocols?: Protocol[];
};
const maxModels = 500;
const transientCodes = new Set([
  "EAI_AGAIN",
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function temporary(error: unknown) {
  for (let depth = 0; depth < 3 && error instanceof Error; depth++) {
    if (transientCodes.has((error as NodeJS.ErrnoException).code ?? ""))
      return true;
    error = error.cause;
  }
  return false;
}

// Discovery is advisory. Never accept destinations, pricing, capabilities or
// other provider-controlled metadata, even for a previously enrolled gateway.
function project(bytes: Buffer, { apiKey, protocol }: Access): Directory {
  const raw = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  // A model directory is only a hint. OpenAI Chat and Responses share
  // a directory. Never submit an inference request to guess the protocol.
  const gemini = Array.isArray(raw?.models);
  const data = gemini ? raw.models : raw?.data;
  if (!Array.isArray(data)) throw new Error();
  const ids = new Set<string>();
  for (const item of data) {
    const id = gemini
      ? typeof item?.name === "string"
        ? item.name.replace(/^models\//, "")
        : undefined
      : item?.id;
    if (
      typeof id === "string" &&
      (!apiKey || !id.includes(apiKey)) &&
      hubUpstreamId.safeParse(id).success
    )
      ids.add(id);
  }
  if (data.length && !ids.size) throw new Error();
  const protocols: Protocol[] = gemini
    ? ["gemini"]
    : (raw?.has_more !== undefined &&
          ("first_id" in raw || "last_id" in raw)) ||
        data.some(
          (m: unknown) =>
            !!m &&
            typeof m === "object" &&
            "type" in m &&
            m.type === "model" &&
            "display_name" in m,
        )
      ? ["anthropic"]
      : ["openai_compatible", "openai_responses"];
  return {
    ...(protocol ? { protocols } : {}),
    models: [...ids]
      .sort()
      .slice(0, maxModels)
      .map((id) => ({ id })),
    truncated: ids.size > maxModels,
  };
}

// Only a transient failure of this read-only operation is retryable. Keep
// network exceptions, upstream error bodies and raw abort reasons private.
async function request(
  access: Access,
  fetcher: typeof fetch,
  signal: AbortSignal,
) {
  try {
    const sender = fetcher === globalThis.fetch ? gatewayPinnedFetch : fetcher;
    const headers: Record<string, string> = {};
    if (access.apiKey) {
      if (access.protocol === "gemini")
        headers["x-goog-api-key"] = access.apiKey;
      else if (access.protocol === "anthropic") {
        headers["x-api-key"] = access.apiKey;
        headers["anthropic-version"] = "2023-06-01";
      } else headers.Authorization = "Bearer " + access.apiKey;
    }
    const response = await sender(access.baseUrl + "/models", {
      method: "GET",
      redirect: "error",
      signal,
      headers,
    });
    if (response.status !== 200) {
      // A socket error while discarding a refusal must not turn a 4xx into a retry.
      void response.body?.cancel().catch(() => {});
      if ([502, 503, 504].includes(response.status)) return null;
      throw new Error();
    }
    return project(await readBounded(response, 1024 * 1024), access);
  } catch (error) {
    if (temporary(error)) return null;
    return fail(502, "ai_hub_discovery_failed");
  }
}

export async function discoverHubModels(
  db: DB,
  actor: string,
  body: unknown,
  fetcher: typeof fetch = fetch,
  signal: AbortSignal,
): Promise<Directory> {
  const timeout = AbortSignal.timeout(15000);
  const bounded = AbortSignal.any([signal, timeout]);
  let attempts = 0,
    result: Directory | undefined;
  let target: Access | undefined;
  const check = async () => {
    bounded.throwIfAborted();
    await checkHubAdmin(db, actor);
    const current = await accessFor(db, body);
    if (
      target &&
      (target.baseUrl !== current.baseUrl || target.apiKey !== current.apiKey)
    )
      fail(409, "ai_hub_revision_conflict");
    bounded.throwIfAborted();
    target = current;
    return current;
  };
  const cleanup = new AbortController();
  try {
    bounded.throwIfAborted();
    const stopped = new Promise<never>((_, reject) => {
      bounded.addEventListener("abort", () => reject(bounded.reason), {
        once: true,
        signal: cleanup.signal,
      });
    });
    while (attempts < 2) {
      const access = await Promise.race([check(), stopped]);
      bounded.throwIfAborted();
      attempts++;
      const data = await Promise.race([
        request(access, fetcher, bounded),
        stopped,
      ]);
      if (!data) continue;
      await Promise.race([check(), stopped]);
      result = data;
      return result;
    }
    return fail(502, "ai_hub_discovery_failed");
  } catch (error) {
    if (signal.aborted) fail(499, "ai_hub_discovery_cancelled");
    if (timeout.aborted) fail(504, "ai_hub_discovery_timeout");
    throw error;
  } finally {
    cleanup.abort();
    await securityAudit(db, actor, null, "ai.hub_discover", {
      ok: !!result,
      attempts,
      count: result?.models.length,
      truncated: result?.truncated,
    });
  }
}
