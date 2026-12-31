import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";
import { fail } from "../../shared/errors.js";
import type { AIModel } from "./config.js";
import ipaddr from "ipaddr.js";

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

/** Keyless eligibility only. Requests still require the normal allowlist, DNS and pin checks. */
export function isLocalHubOrigin(rawOrigin: string) {
  const origin = canonicalOrigin(rawOrigin);
  if (!origin) return false;
  const host = new URL(origin).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (["localhost", "127.0.0.1", "::1"].includes(host)) return true;
  return (
    ipaddr.IPv4.isValid(host) && ipaddr.IPv4.parse(host).range() === "private"
  );
}

export function allowedOrigin(origin: string) {
  const configured = (process.env.DOCA_AI_HUB_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return (
    configured.length === 0 ||
    configured.some((v) => canonicalOrigin(v) === origin)
  );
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

type PinnedAddress = { address: string; family: 4 | 6 };

const metadataAddresses = new Set([
  "169.254.169.254",
  "100.100.100.200",
  "100.100.100.100",
]);

function addressAllowed(address: string, host: string, allowPrivate: boolean) {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return false;
  }
  // Mapped IPv6 addresses must not bypass the IPv4 policy.
  if (parsed.kind() === "ipv6" && (parsed as ipaddr.IPv6).isIPv4MappedAddress())
    return false;
  const normalized = parsed.toNormalizedString().toLowerCase();
  if (metadataAddresses.has(normalized)) return false;
  const range = parsed.range();
  if (
    ["linkLocal", "carrierGradeNat", "unspecified", "broadcast"].includes(range)
  )
    return false;
  if (host === "localhost" && range !== "loopback") return false;
  if (range === "loopback")
    return (
      allowPrivate &&
      (host === "localhost" || host === "127.0.0.1" || host === "::1")
    );
  if (["private", "uniqueLocal"].includes(range)) return allowPrivate;
  return range === "unicast";
}

/** Resolve every address and return the exact addresses used for the request. */
export async function resolveGatewayTarget(
  rawOrigin: string,
): Promise<readonly PinnedAddress[]> {
  const origin = canonicalOrigin(rawOrigin);
  if (!origin) fail(400, "ai_hub_invalid_model");
  const url = new URL(origin);
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const literal = ipaddr.isValid(host);
  // Private targets are accepted only when the administrator entered a
  // literal LAN/loopback address (or localhost). A public hostname resolving
  // to a private address is rejected even when its origin is allowlisted, so
  // a later DNS rebinding cannot turn a public gateway into an internal hop.
  const allowPrivate = literal || host === "localhost";
  const addresses: PinnedAddress[] = literal
    ? [{ address: host, family: ipaddr.parse(host).kind() === "ipv4" ? 4 : 6 }]
    : (await lookup(host, { all: true, verbatim: true })).map((item) => ({
        address: item.address,
        family: item.family === 4 ? 4 : 6,
      }));
  if (
    !addresses.length ||
    addresses.some((item) => !addressAllowed(item.address, host, allowPrivate))
  )
    fail(400, "ai_hub_invalid_model");
  // A hostname must resolve consistently. Do not silently pick a public address
  // while another answer points at a private or metadata destination.
  return addresses;
}

async function pinnedFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  addresses: readonly PinnedAddress[],
) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body = request.body
    ? Buffer.from(await request.arrayBuffer())
    : undefined;
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });
  const address = addresses[0]!;
  return await new Promise<Response>((resolve, reject) => {
    const sender = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = sender(
      url,
      {
        method: request.method,
        headers,
        agent: false,
        signal: request.signal,
        lookup: (_host, options, callback) =>
          options.all
            ? callback(
                null,
                addresses.map((item) => ({
                  address: item.address,
                  family: item.family,
                })),
              )
            : callback(null, address.address, address.family),
      },
      (res) => {
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (value !== undefined)
            responseHeaders.set(
              key,
              Array.isArray(value) ? value.join(", ") : value,
            );
        }
        resolve(
          new Response(Readable.toWeb(res) as ReadableStream, {
            status: res.statusCode ?? 502,
            headers: responseHeaders,
          }),
        );
      },
    );
    req.once("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

/** Fetch a standard gateway URL while pinning its validated DNS answers. */
export async function gatewayPinnedFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const addresses = await resolveGatewayTarget(url.origin);
  return pinnedFetch(input, { ...init, redirect: "error" }, addresses);
}

// Probe wrappers impose a timeout, a response size cap and a single request.
// Keep production requests pinned when those wrappers are passed to an SDK.
const pinnedWrappers = new WeakSet<typeof fetch>();

export function wrapGatewayProbe(
  transport: typeof fetch,
  wrap: (send: typeof fetch) => typeof fetch,
) {
  if (transport !== globalThis.fetch) return wrap(transport);
  const wrapped = wrap(gatewayPinnedFetch);
  pinnedWrappers.add(wrapped);
  return wrapped;
}

/** Keep SDK-generated URLs and methods inside the resolved inference operation. */
export function gatewayTransport(
  model: AIModel,
  transport: typeof fetch,
): typeof fetch {
  if (!model.gateway && !model.localKeyless) return transport;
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
    // Gemini is the sole protocol whose operation path embeds the model ID.
    // Keep it a single literal segment even when the upstream name is untrusted.
    if (
      model.provider === "google" &&
      !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(model.model)
    )
      fail(400, "ai_hub_invalid_operation");
    const paths = model.imageGeneration
      ? ["/images/generations", "/images/edits"]
      : model.provider === "anthropic"
        ? ["/messages"]
        : model.provider === "google"
          ? [
              "/models/" + model.model + ":generateContent",
              "/models/" + model.model + ":streamGenerateContent?alt=sse",
            ]
          : [suffix];
    if (
      init?.method !== "POST" ||
      !paths.some((path) => url === origin + basePath + path)
    )
      fail(400, "ai_hub_invalid_operation");
    const options = { ...init, redirect: "error" as const };
    if (model.localKeyless) {
      if (!isLocalHubOrigin(origin)) fail(400, "ai_hub_invalid_model");
      const headers = new Headers(options.headers);
      for (const name of ["authorization", "x-api-key", "x-goog-api-key"])
        headers.delete(name);
      options.headers = headers;
    }
    // Unit transports are intentionally not resolved. Production fetches use
    // a pinned DNS answer and preserve the original TLS hostname.
    if (transport !== globalThis.fetch) {
      if (
        !pinnedWrappers.has(transport) &&
        !(process.env.DOCA_AI_HUB_ALLOWED_ORIGINS ?? "").trim()
      )
        fail(400, "ai_hub_invalid_model");
      return transport(input, options);
    }
    const addresses = await resolveGatewayTarget(origin);
    return pinnedFetch(input, options, addresses);
  }) as typeof fetch;
}
