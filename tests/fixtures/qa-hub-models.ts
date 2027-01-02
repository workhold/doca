// Isolated QA only. The caller supplies a local module returning QA-only model
// settings in memory. Never derive a target or a credential from a site DB.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  modelSchema,
  type AIModel,
} from "../../packages/core/src/modules/ai/config.js";

export async function loadQAModel(
  path: string | undefined,
  name:
    | "configuredTestModel"
    | "configuredTestVisionModel"
    | "configuredTestImageModel",
) {
  assert.equal(process.env.DOCA_QA_ISOLATED, "1");
  assert(path, "A local QA loader for " + name + " is required");
  const module = await import(pathToFileURL(resolve(path)).href);
  const parsed = modelSchema.strip().safeParse(await module[name]());
  assert(
    parsed.success && parsed.data.enabled && parsed.data.provider,
    "Invalid or disabled QA model: " + name,
  );
  return parsed.data;
}

/** Explicit connections for the disposable Hub fixture. Never infer a provider. */
export function qaHubModels(models: AIModel[]) {
  assert.equal(
    new Set(models.map((m) => m.id)).size,
    models.length,
    "Use distinct QA model IDs",
  );
  return {
    vendors: models.map((m) => {
      assert(m.provider && m.enabled, "Missing or disabled QA provider");
      const url = new URL(m.baseUrl);
      assert(
        !url.username && !url.password && !url.search && !url.hash,
        "Use a plain QA base URL",
      );
      return {
        id: m.id,
        name: m.alias,
        provider: m.provider,
        baseUrl: m.baseUrl,
        apiKey: m.apiKey,
        enabled: true,
      };
    }),
    models: models.map((m) => ({ ...m, vendorId: m.id })),
  };
}
