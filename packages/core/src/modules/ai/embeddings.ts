import { createHash } from "node:crypto";
import type { AIConfig, AIModel } from "./config.js";
import { embeddingSource, embeddingApi } from "./providers.js";

export function embeddingDimensions(model: AIModel) {
  if (model.embeddingDimensions) return model.embeddingDimensions;
  // Known OpenAI defaults only. Other models must declare the actual size.
  if (model.provider !== "openai" || embeddingApi(model) !== "openai") return;
  if (model.model === "text-embedding-3-large") return 3072;
  if (
    ["text-embedding-3-small", "text-embedding-ada-002"].includes(model.model)
  )
    return 1536;
}

export function embeddingModelIssue(config: AIConfig, model: AIModel) {
  if (
    !model.embedding ||
    !model.enabled ||
    !embeddingSource(model.provider) ||
    !config.vendors.some((v) => v.id === model.vendorId && v.enabled) ||
    (!model.apiKey && model.provider !== "ollama" && !model.localKeyless)
  )
    return "unavailable";
  return embeddingDimensions(model) ? "" : "dimensions";
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** A v2 index must keep its original model identity, including the local ID. */
export function legacyEmbeddingFingerprint(model: AIModel) {
  return digest([
    model.id,
    model.provider,
    model.baseUrl,
    embeddingApi(model),
    model.model,
    embeddingDimensions(model),
  ]);
}

/** Stable across credential rotation. Bump the input/schema versions with changes
 * to discovery/chunking or the indexed chunk representation respectively. */
export function embeddingFingerprint(model: AIModel) {
  const url = new URL(model.baseUrl);
  const api = embeddingApi(model);
  return (
    "v3:" +
    digest({
      domain: "doca.embedding-fingerprint.v1",
      version: 3,
      source: model.gateway ? "gateway" : "direct",
      provider: model.provider ?? "compatible",
      origin: url.origin,
      basePath: url.pathname.replace(/\/+$/, ""),
      api,
      model: model.model,
      apiVersion: model.apiVersion || null,
      dimensions: embeddingDimensions(model),
      normalization: "none",
      input:
        api === "doubao-multimodal" ? "multimodal-text" : "text-array-float",
      preprocessing: 1,
      indexSchema: 1,
    })
  );
}

export function embeddingFingerprintVersion(fingerprint: string) {
  if (/^v3:[0-9a-f]{64}$/.test(fingerprint)) return "v3";
  if (/^[0-9a-f]{64}$/.test(fingerprint)) return "v2";
  throw new Error("Invalid embedding fingerprint");
}

export function embeddingIndexVersion(fingerprint?: string) {
  if (fingerprint === undefined) return "v2-keyword";
  return embeddingFingerprintVersion(fingerprint) === "v3"
    ? "v3-" + fingerprint.slice(3, 32)
    : "v2-" + fingerprint.slice(0, 28);
}

/** Select v2 only on an exact match. Callers must check the returned identity
 * against the stored version before using an existing index. */
export function runtimeEmbeddingFingerprint(
  model: AIModel,
  version: string | null,
) {
  if (version?.startsWith("v2-")) {
    const legacy = legacyEmbeddingFingerprint(model);
    if (version === embeddingIndexVersion(legacy)) return legacy;
  }
  return embeddingFingerprint(model);
}

export function embeddingEndpointHash(endpoint: string, indexName: string) {
  return digest([endpoint, indexName]);
}
