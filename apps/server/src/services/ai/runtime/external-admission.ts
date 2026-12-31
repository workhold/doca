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
function sdkRangeSupports(range: string, version: string): boolean {
  const value = range.trim();
  if (!value) return false;
  if (value === version || value === `^${version}` || value === `~${version}`)
    return true;
  const match =
    /^>=([0-9]+)\.([0-9]+)\.([0-9]+)\s+<([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(
      value,
    );
  if (!match) return false;
  const actual = version.split(".").map(Number);
  const lower = match.slice(1, 4).map(Number);
  const upper = match.slice(4, 7).map(Number);
  return (
    actual.every((part, index) => part >= (lower[index] ?? 0)) &&
    actual.every(
      (part, index) => part < (upper[index] ?? Number.MAX_SAFE_INTEGER),
    )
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
  if (/[\\]|%2e|%2f|%5c|(^|\/)\.{1,2}(?:\/|$)/i.test(raw)) return;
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
    return origin === parsed.origin && rule.path === parsed.pathname;
  });
}
function parseDescriptor(payload: string): ExternalAssistantDescriptor {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    reject("invalid_descriptor_json");
  }
  if (!value || typeof value !== "object") reject("invalid_descriptor");
  const descriptor = value as Partial<ExternalAssistantDescriptor>;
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
    !descriptor.capabilities.every((item) => typeof item === "string")
  )
    reject("invalid_capabilities");
  if (
    !Array.isArray(descriptor.modelRequirements) ||
    descriptor.modelRequirements.some(
      (item) => typeof item !== "string" || !item.trim(),
    )
  )
    reject("invalid_model_requirements");
  if (
    !Array.isArray(descriptor.toolNamespaces) ||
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
      (item) => typeof item !== "string" || !item.trim(),
    )
  )
    reject("invalid_permissions");
  if (
    !Array.isArray(descriptor.readinessRequirements) ||
    descriptor.readinessRequirements.some(
      (item) => typeof item !== "string" || !item.trim(),
    )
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
  const payloadSha256 = createHash("sha256")
    .update(Buffer.from(signed.payload, "utf8"))
    .digest("hex");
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
  return Object.freeze({
    descriptor,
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
  const tools = new Set(input.availableTools ?? EXTERNAL_ASSISTANT_TOOL_NAMES);
  const reasons: string[] = [];
  for (const required of admission.descriptor.modelRequirements)
    if (!models.has(required)) reasons.push("model_slot_unavailable");
  for (const tool of admission.descriptor.toolNamespaces)
    if (!tools.has(tool)) reasons.push("tool_unavailable");
  return {
    ok: reasons.length === 0,
    reasonCodes: Object.freeze([...new Set(reasons)]),
    protocolVersion: EXTERNAL_ASSISTANT_PROTOCOL_VERSION,
  };
}
