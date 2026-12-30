import type { DB } from "@db/index.js";
import {
  checkHubAdmin,
  hubUpstreamId,
  resolveGatewayAccess,
} from "@core/modules/ai/hub.js";
import { gatewayPinnedFetch } from "@core/modules/ai/gateway.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import { fail } from "@core/shared/errors.js";
import { readBounded } from "../../plugins/store.js";

type Access = Awaited<ReturnType<typeof resolveGatewayAccess>>;
type Directory = { models: { id: string }[]; truncated: boolean };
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
function project(bytes: Buffer, apiKey: string): Directory {
  const data = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  )?.data;
  if (!Array.isArray(data)) throw new Error();
  const ids = new Set<string>();
  for (const item of data) {
    const id = item?.id;
    if (
      typeof id === "string" &&
      !id.includes(apiKey) &&
      hubUpstreamId.safeParse(id).success
    )
      ids.add(id);
  }
  if (data.length && !ids.size) throw new Error();
  return {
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
    const response = await sender(access.baseUrl + "/models", {
      method: "GET",
      redirect: "error",
      signal,
      headers: { Authorization: "Bearer " + access.apiKey },
    });
    if (response.status !== 200) {
      // A socket error while discarding a refusal must not turn a 4xx into a retry.
      void response.body?.cancel().catch(() => {});
      if ([502, 503, 504].includes(response.status)) return null;
      throw new Error();
    }
    return project(await readBounded(response, 1024 * 1024), access.apiKey);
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
    const current = await resolveGatewayAccess(db, body);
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
