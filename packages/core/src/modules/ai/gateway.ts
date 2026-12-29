import { fail } from "../../shared/errors.js";
import type { AIModel } from "./config.js";

// Inspect raw syntax before URL can erase userinfo, dot segments or empty ?/#.
export function canonicalOrigin(raw: string) {
  if (!/^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::\d+)?\/?$/i.test(raw))
    return;
  try {
    return new URL(raw).origin;
  } catch {
    return;
  }
}

export function allowedOrigin(origin: string) {
  return (process.env.DOCA_AI_HUB_ALLOWED_ORIGINS ?? "")
    .split(",")
    .some((v) => canonicalOrigin(v.trim()) === origin);
}

export const standardBase = /^\/(?:api\/)?v[1-9]\d*(?:beta)?$/;

// Custom routes need two independent grants. A trusted host may also serve
// administrative APIs. Keep custom prefixes to one literal, non-reserved segment.
const reserved = new Set([
  "admin",
  "admins",
  "administrator",
  "administration",
  "management",
  "manage",
  "manager",
  "internal",
  "private",
  "control",
  "console",
  "dashboard",
  "key",
  "keys",
  "apikey",
  "apikeys",
  "channel",
  "channels",
  "auth",
  "token",
  "tokens",
  "billing",
  "user",
  "users",
  "team",
  "teams",
  "organization",
  "organizations",
  "config",
  "settings",
  "audit",
  "account",
  "accounts",
  "secret",
  "secrets",
  "credentials",
  "metrics",
  "logs",
]);

function customBaseAllowed(origin: string, path: string) {
  const prefix = /^\/([A-Za-z][A-Za-z0-9_-]{0,62})\/v1$/.exec(path)?.[1];
  if (
    !prefix ||
    prefix
      .toLowerCase()
      .split(/[-_]/)
      .some((word) => reserved.has(word))
  )
    return false;
  return (process.env.DOCA_AI_HUB_GATEWAY_BASES ?? "")
    .split(",")
    .some((value) => {
      const parts = /^(https?:\/\/[^/]+)(\/.*)$/i.exec(value.trim());
      return (
        !!parts &&
        canonicalOrigin(parts[1]!) === origin &&
        parts[2]!.replace(/\/$/, "") === path
      );
    });
}

export function gatewayBase(rawOrigin: string, path = "/v1") {
  const origin = canonicalOrigin(rawOrigin);
  const basePath = path.replace(/\/$/, "");
  if (
    !origin ||
    !allowedOrigin(origin) ||
    (basePath !== "" &&
      !standardBase.test(basePath) &&
      !customBaseAllowed(origin, basePath))
  )
    fail(400, "ai_hub_invalid_model");
  return { origin, basePath };
}

/** Keep SDK-generated URLs and methods inside the resolved inference operation. */
export function gatewayTransport(
  model: AIModel,
  transport: typeof fetch,
): typeof fetch {
  if (!model.gateway) return transport;
  const suffix = model.embedding
    ? "/embeddings"
    : model.rerank
      ? "/rerank"
      : model.apiMode === "responses"
        ? "/responses"
        : "/chat/completions";
  return (async (input, init) => {
    const origin = new URL(model.baseUrl).origin;
    const { basePath } = gatewayBase(
      origin,
      model.baseUrl.slice(origin.length),
    );
    const url = input instanceof Request ? input.url : String(input);
    if (init?.method !== "POST" || url !== origin + basePath + suffix)
      fail(400, "ai_hub_invalid_operation");
    return transport(input, { ...init, redirect: "error" });
  }) as typeof fetch;
}
