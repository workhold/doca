import { createHash, createPublicKey, verify } from "node:crypto";
import ipaddr from "ipaddr.js";
import type { AssistantPackageManifest } from "@doca/ai-runtime";

export const EXTERNAL_ASSISTANT_DESCRIPTOR_VERSION = 1 as const;
export const EXTERNAL_ASSISTANT_PROTOCOL_VERSION = "1" as const;
export const EXTERNAL_ASSISTANT_SDK_VERSION = "0.2.0" as const;

export const EXTERNAL_ASSISTANT_TOOL_NAMES = Object.freeze([
  "knowledge_search",
  "file_search",
  "rag_retrieve",
  "document_outline",
  "document_read",
] as const);
export type ExternalAssistantToolName =
  (typeof EXTERNAL_ASSISTANT_TOOL_NAMES)[number];
export const EXTERNAL_ASSISTANT_CAPABILITIES = Object.freeze([
  "job-execute",
] as const);
export const EXTERNAL_ASSISTANT_MODEL_SLOTS = Object.freeze([
  "chat",
  "search_summary",
  "vision",
] as const);
export const EXTERNAL_ASSISTANT_PERMISSIONS = Object.freeze([
  "ai.rag",
  "document.read",
  "document.search",
  "document.outline",
  "file.read",
  "file.search",
  "rag.read",
] as const);
const RESERVED_ENDPOINT_SEGMENTS = new Set([
  "admin",
  "admins",
  "administrator",
  "administration",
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
  "config",
  "settings",
  "audit",
  "secret",
  "secrets",
  "credentials",
  "metrics",
  "logs",
]);
const DESCRIPTOR_MAX_BYTES = 256 * 1024;

export interface ExternalAssistantDescriptor extends AssistantPackageManifest {
  readonly runtimeType: "external";
  readonly deploymentMode: "external-process";
  readonly descriptorVersion: typeof EXTERNAL_ASSISTANT_DESCRIPTOR_VERSION;
  readonly protocolVersion: typeof EXTERNAL_ASSISTANT_PROTOCOL_VERSION;
  readonly endpoint: string;
  readonly dataDestination: string;
  readonly readinessRequirements: readonly string[];
}

export interface SignedExternalAssistantDescriptor {
  readonly descriptorVersion: typeof EXTERNAL_ASSISTANT_DESCRIPTOR_VERSION;
  readonly signerId: string;
  /** Exact UTF-8 bytes that were signed, with no canonicalization. */
  readonly payload: string;
  readonly signature: string;
  readonly payloadSha256: string;
}

export interface ExternalEndpointRule {
  readonly origin: string;
  readonly path: string;
}
export interface ExternalAssistantTrust {
  readonly signerKeys: Readonly<Record<string, string>>;
  readonly endpoints: readonly ExternalEndpointRule[];
  readonly trustedDescriptors: readonly {
    readonly assistantId: string;
    readonly packageVersion: string;
    readonly payloadSha256: string;
  }[];
  readonly docaSdkVersion?: string;
  readonly existingAssistantIds?: ReadonlySet<string>;
}
export interface ExternalAssistantAdmission {
  readonly descriptor: ExternalAssistantDescriptor;
  readonly signerId: string;
  readonly payloadSha256: string;
  readonly endpoint: string;
}
export interface ExternalAssistantReadinessInput {
  readonly availableModelSlots: ReadonlySet<string> | readonly string[];
  readonly availableTools?: ReadonlySet<string> | readonly string[];
  readonly availablePermissions?: ReadonlySet<string> | readonly string[];
}
export interface ExternalAssistantReadiness {
  readonly ok: boolean;
  readonly reasonCodes: readonly string[];
  readonly protocolVersion: typeof EXTERNAL_ASSISTANT_PROTOCOL_VERSION;
}

export class ExternalAssistantAdmissionError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "ExternalAssistantAdmissionError";
    this.code = code;
  }
}
function reject(code: string): never {
  throw new ExternalAssistantAdmissionError(code);
}

function decodeSignature(value: string): Buffer {
  if (!/^[A-Za-z0-9+/=_-]+$/.test(value)) reject("invalid_signature_encoding");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const bytes = Buffer.from(padded, "base64");
  if (bytes.length !== 64) reject("invalid_signature_length");
  return bytes;
}
function parseVersion(value: string): [number, number, number] | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value.trim());
  if (!match) return;
  const parts = match.slice(1).map(Number);
  if (parts.some((part) => !Number.isSafeInteger(part) || part < 0)) return;
  return [parts[0]!, parts[1]!, parts[2]!];
}
function compareVersion(a: readonly number[], b: readonly number[]) {
  for (let index = 0; index < 3; index++) {
    if ((a[index] ?? 0) !== (b[index] ?? 0))
      return (a[index] ?? 0) > (b[index] ?? 0) ? 1 : -1;
  }
  return 0;
}
function sdkRangeSupports(range: string, version: string): boolean {
  const value = range.trim();
  const actual = parseVersion(version);
  if (!value || !actual) return false;
  const exact = parseVersion(value);
  if (exact) return compareVersion(actual, exact) === 0;
  const caret = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (caret) {
    const lower = parseVersion(caret.slice(1).join("."))!;
    const upper: [number, number, number] =
      lower[0] > 0
        ? [lower[0] + 1, 0, 0]
        : lower[1] > 0
          ? [0, lower[1] + 1, 0]
          : [0, 0, lower[2] + 1];
    return (
      compareVersion(actual, lower) >= 0 && compareVersion(actual, upper) < 0
    );
  }
  const tilde = /^~(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (tilde) {
    const lower = parseVersion(tilde.slice(1).join("."))!;
    const upper: [number, number, number] = [lower[0], lower[1] + 1, 0];
    return (
      compareVersion(actual, lower) >= 0 && compareVersion(actual, upper) < 0
    );
  }
  const match =
    /^>=([0-9]+)\.([0-9]+)\.([0-9]+)\s+<([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(
      value,
    );
  if (!match) return false;
  const lower = match.slice(1, 4).map(Number);
  const upper = match.slice(4, 7).map(Number);
  return (
    compareVersion(actual, lower) >= 0 && compareVersion(actual, upper) < 0
  );
}
function isNonPublicLiteral(host: string): boolean {
  const normalized = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "metadata.google.internal"
  )
    return true;
  if (ipaddr.IPv4.isValid(normalized))
    return ipaddr.IPv4.parse(normalized).range() !== "unicast";
  if (ipaddr.IPv6.isValid(normalized))
    return ipaddr.IPv6.parse(normalized).range() !== "unicast";
  return false;
}
export function canonicalExternalEndpoint(raw: string): string | undefined {
  if (typeof raw !== "string" || !/^https:\/\//i.test(raw)) return;
  // Inspect the raw spelling before URL normalization. URL would otherwise
  // erase a literal dot segment such as /a/../turn.
  if (/[\\?#]|%2e|%2f|%3f|%23|%5c|(^|\/)\.{1,2}(?:\/|$)/i.test(raw)) return;
  if (/^https:\/\/[^/]*@/i.test(raw)) return;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.search ||
    parsed.hash ||
    isNonPublicLiteral(parsed.hostname)
  )
    return;
  if (
    !parsed.pathname.startsWith("/") ||
    parsed.pathname.includes("//") ||
    parsed.pathname.split("/").some((part) => part === "." || part === "..")
  )
    return;
  if (
    parsed.pathname
      .split("/")
      .filter(Boolean)
      .some((part) => RESERVED_ENDPOINT_SEGMENTS.has(part.toLowerCase()))
  )
    return;
  parsed.pathname = parsed.pathname.replace(/\/$/, "") || "/";
  return parsed.toString();
}
function endpointMatches(
  endpoint: string,
  rules: readonly ExternalEndpointRule[],
): boolean {
  const parsed = new URL(endpoint);
  return rules.some((rule) => {
    let origin: string;
    try {
      origin = new URL(rule.origin).origin;
    } catch {
      return false;
    }
    const path = rule.path.replace(/\/$/, "") || "/";
    return origin === parsed.origin && path === parsed.pathname;
  });
}
function hasDuplicateJsonKeys(payload: string): boolean {
  let offset = 0;
  const whitespace = () => {
    while (/\s/.test(payload[offset] ?? "")) offset++;
  };
  const string = () => {
    const start = offset++;
    while (offset < payload.length) {
      const char = payload[offset++];
      if (char === "\\") offset++;
      else if (char === '"')
        return JSON.parse(payload.slice(start, offset)) as string;
    }
    throw new Error("unterminated string");
  };
  const value = (): void => {
    whitespace();
    const char = payload[offset];
    if (char === '"') {
      string();
      return;
    }
    if (char === "{") {
      offset++;
      const keys = new Set<string>();
      whitespace();
      if (payload[offset] === "}") {
        offset++;
        return;
      }
      for (;;) {
        whitespace();
        if (payload[offset] !== '"') throw new Error("invalid object key");
        const key = string();
        if (keys.has(key)) throw new Error("duplicate object key");
        keys.add(key);
        whitespace();
        if (payload[offset++] !== ":") throw new Error("invalid object colon");
        value();
        whitespace();
        const next = payload[offset++];
        if (next === "}") return;
        if (next !== ",") throw new Error("invalid object separator");
      }
    }
    if (char === "[") {
      offset++;
      whitespace();
      if (payload[offset] === "]") {
        offset++;
        return;
      }
      for (;;) {
        value();
        whitespace();
        const next = payload[offset++];
        if (next === "]") return;
        if (next !== ",") throw new Error("invalid array separator");
      }
    }
    const rest = payload.slice(offset);
    const match =
      /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
        rest,
      );
    if (!match) throw new Error("invalid json value");
    offset += match[0].length;
  };
  try {
    value();
    whitespace();
    return offset !== payload.length;
  } catch (error) {
    return error instanceof Error && error.message === "duplicate object key";
  }
}
function parseDescriptor(payload: string): ExternalAssistantDescriptor {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    reject("invalid_descriptor_json");
  }
  if (!value || typeof value !== "object") reject("invalid_descriptor");
  if (hasDuplicateJsonKeys(payload)) reject("duplicate_descriptor_key");
  const descriptor = value as Partial<ExternalAssistantDescriptor>;
  const allowedFields = new Set([
    "assistantId",
    "packageVersion",
    "runtimeType",
    "supportedDocaSdkRange",
    "capabilities",
    "modelRequirements",
    "toolNamespaces",
    "requiredPermissions",
    "memoryScope",
    "approvalPolicy",
    "uiEntryPoints",
    "deploymentMode",
    "descriptorVersion",
    "protocolVersion",
    "endpoint",
    "dataDestination",
    "readinessRequirements",
  ]);
  if (Object.keys(value).some((key) => !allowedFields.has(key)))
    reject("unknown_descriptor_field");
  const required = [
    descriptor.assistantId,
    descriptor.packageVersion,
    descriptor.supportedDocaSdkRange,
    descriptor.endpoint,
    descriptor.dataDestination,
  ];
  if (required.some((item) => typeof item !== "string" || !item.trim()))
    reject("invalid_descriptor");
  if (
    descriptor.dataDestination !== "host-mediated" ||
    descriptor.assistantId!.length > 128 ||
    descriptor.packageVersion!.length > 64 ||
    descriptor.supportedDocaSdkRange!.length > 128 ||
    descriptor.endpoint!.length > 2048
  )
    reject("invalid_descriptor");
  if (
    descriptor.descriptorVersion !== EXTERNAL_ASSISTANT_DESCRIPTOR_VERSION ||
    descriptor.protocolVersion !== EXTERNAL_ASSISTANT_PROTOCOL_VERSION ||
    descriptor.runtimeType !== "external" ||
    descriptor.deploymentMode !== "external-process" ||
    descriptor.memoryScope !== "none" ||
    descriptor.approvalPolicy !== "host" ||
    !Array.isArray(descriptor.uiEntryPoints) ||
    descriptor.uiEntryPoints.length !== 0 ||
    descriptor.assistantId === "default.doca-assistant"
  )
    reject("unsupported_descriptor");
  if (
    !Array.isArray(descriptor.capabilities) ||
    !descriptor.capabilities.includes("job-execute") ||
    new Set(descriptor.capabilities).size !== descriptor.capabilities.length ||
    !descriptor.capabilities.every((item) =>
      EXTERNAL_ASSISTANT_CAPABILITIES.includes(
        item as (typeof EXTERNAL_ASSISTANT_CAPABILITIES)[number],
      ),
    )
  )
    reject("invalid_capabilities");
  if (
    !Array.isArray(descriptor.modelRequirements) ||
    descriptor.modelRequirements.length === 0 ||
    descriptor.modelRequirements.some(
      (item) =>
        typeof item !== "string" ||
        !item.trim() ||
        !EXTERNAL_ASSISTANT_MODEL_SLOTS.includes(
          item as (typeof EXTERNAL_ASSISTANT_MODEL_SLOTS)[number],
        ),
    ) ||
    new Set(descriptor.modelRequirements).size !==
      descriptor.modelRequirements.length
  )
    reject("invalid_model_requirements");
  if (
    !Array.isArray(descriptor.toolNamespaces) ||
    descriptor.toolNamespaces.length === 0 ||
    descriptor.toolNamespaces.some(
      (item) =>
        !EXTERNAL_ASSISTANT_TOOL_NAMES.includes(
          item as ExternalAssistantToolName,
        ),
    ) ||
    new Set(descriptor.toolNamespaces).size !== descriptor.toolNamespaces.length
  )
    reject("invalid_tools");
  if (
    !Array.isArray(descriptor.requiredPermissions) ||
    descriptor.requiredPermissions.some(
      (item) =>
        typeof item !== "string" ||
        !item.trim() ||
        !EXTERNAL_ASSISTANT_PERMISSIONS.includes(
          item as (typeof EXTERNAL_ASSISTANT_PERMISSIONS)[number],
        ),
    ) ||
    new Set(descriptor.requiredPermissions).size !==
      descriptor.requiredPermissions.length
  )
    reject("invalid_permissions");
  if (
    !Array.isArray(descriptor.readinessRequirements) ||
    descriptor.readinessRequirements.some(
      (item) => typeof item !== "string" || !item.trim() || item.length > 128,
    ) ||
    new Set(descriptor.readinessRequirements).size !==
      descriptor.readinessRequirements.length
  )
    reject("invalid_readiness");
  return Object.freeze({
    ...descriptor,
    capabilities: Object.freeze([...descriptor.capabilities]),
    modelRequirements: Object.freeze([...descriptor.modelRequirements]),
    toolNamespaces: Object.freeze([...descriptor.toolNamespaces]),
    requiredPermissions: Object.freeze([...descriptor.requiredPermissions]),
    readinessRequirements: Object.freeze([...descriptor.readinessRequirements]),
    uiEntryPoints: Object.freeze([]),
  }) as ExternalAssistantDescriptor;
}
export function admitExternalAssistant(
  signed: SignedExternalAssistantDescriptor,
  trust: ExternalAssistantTrust,
): ExternalAssistantAdmission {
  if (
    signed.descriptorVersion !== EXTERNAL_ASSISTANT_DESCRIPTOR_VERSION ||
    !signed.signerId ||
    !signed.payloadSha256
  )
    reject("invalid_envelope");
  const payloadBytes = Buffer.from(signed.payload, "utf8");
  if (payloadBytes.byteLength > DESCRIPTOR_MAX_BYTES)
    reject("descriptor_too_large");
  const payloadSha256 = createHash("sha256").update(payloadBytes).digest("hex");
  if (payloadSha256 !== signed.payloadSha256.toLowerCase())
    reject("descriptor_digest_mismatch");
  const key = trust.signerKeys[signed.signerId];
  if (!key) reject("untrusted_signer");
  let publicKey: ReturnType<typeof createPublicKey>;
  try {
    publicKey = createPublicKey(key);
  } catch {
    reject("invalid_signer_key");
  }
  if (
    !verify(
      null,
      Buffer.from(signed.payload, "utf8"),
      publicKey,
      decodeSignature(signed.signature),
    )
  )
    reject("invalid_signature");
  const descriptor = parseDescriptor(signed.payload);
  if (trust.existingAssistantIds?.has(descriptor.assistantId))
    reject("duplicate_assistant_id");
  const endpoint = canonicalExternalEndpoint(descriptor.endpoint);
  if (!endpoint || !endpointMatches(endpoint, trust.endpoints))
    reject("endpoint_not_allowed");
  if (
    !sdkRangeSupports(
      descriptor.supportedDocaSdkRange,
      trust.docaSdkVersion ?? EXTERNAL_ASSISTANT_SDK_VERSION,
    )
  )
    reject("sdk_range_not_supported");
  const trusted = trust.trustedDescriptors.find(
    (entry) =>
      entry.assistantId === descriptor.assistantId &&
      entry.packageVersion === descriptor.packageVersion &&
      entry.payloadSha256.toLowerCase() === payloadSha256,
  );
  if (!trusted) reject("untrusted_descriptor");
  return Object.freeze({
    descriptor: Object.freeze({
      ...descriptor,
      endpoint,
    }) as ExternalAssistantDescriptor,
    signerId: signed.signerId,
    payloadSha256,
    endpoint,
  });
}
export function checkExternalAssistantReadiness(
  admission: ExternalAssistantAdmission,
  input: ExternalAssistantReadinessInput,
): ExternalAssistantReadiness {
  const models = new Set(input.availableModelSlots);
  const tools = new Set(input.availableTools ?? []);
  const permissions = new Set(input.availablePermissions ?? []);
  const reasons: string[] = [];
  for (const required of admission.descriptor.modelRequirements)
    if (!models.has(required)) reasons.push("model_slot_unavailable");
  for (const tool of admission.descriptor.toolNamespaces)
    if (!tools.has(tool)) reasons.push("tool_unavailable");
  for (const permission of admission.descriptor.requiredPermissions)
    if (!permissions.has(permission)) reasons.push("permission_unavailable");
  return {
    ok: reasons.length === 0,
    reasonCodes: Object.freeze([...new Set(reasons)]),
    protocolVersion: EXTERNAL_ASSISTANT_PROTOCOL_VERSION,
  };
}
