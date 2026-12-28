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
    (!model.apiKey && model.provider !== "ollama")
  )
    return "unavailable";
  return embeddingDimensions(model) ? "" : "dimensions";
}

/** Only changes that affect vector space invalidate the index, never credentials. */
export function embeddingFingerprint(model: AIModel) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        model.id,
        model.provider,
        model.baseUrl,
        embeddingApi(model),
        model.model,
        embeddingDimensions(model),
      ]),
    )
    .digest("hex");
}
