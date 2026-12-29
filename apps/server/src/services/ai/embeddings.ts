import { gatewayTransport } from "@core/modules/ai/gateway.js";
import { readSearchModelResponse } from "./search-model-response.js";
import type { AIModel } from "@core/modules/ai/config.js";
import { embeddingApi, embeddingSource } from "@core/modules/ai/providers.js";
import { fail } from "@core/shared/errors.js";

/** Shared wire protocol for AI model probes and metered search attempts. */
export async function requestEmbeddingVectors(
  model: AIModel,
  texts: readonly string[],
  fetcher: typeof fetch,
  reportTokens: (input: number, raw: Record<string, number>) => void,
  dimensions = model.embeddingDimensions,
  signal?: AbortSignal,
) {
  const source = embeddingSource(model.provider);
  const multimodal = embeddingApi(model) === "doubao-multimodal";
  if (
    !model.embedding ||
    !source ||
    !texts.length ||
    (multimodal && texts.length !== 1)
  )
    throw new Error("Invalid embedding request");
  const url =
    model.baseUrl.replace(/\/+$/, "") +
    (multimodal ? "/embeddings/multimodal" : "/embeddings");
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(15000);
  const res = await gatewayTransport(model, fetcher)(url, {
    method: "POST",
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: {
      "Content-Type": "application/json",
      ...(model.apiKey ? { Authorization: `Bearer ${model.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: model.model,
      ...(multimodal
        ? { input: [{ type: "text", text: texts[0] }] }
        : {
            input: texts,
            encoding_format: "float",
            ...(source === "openAi" && model.embeddingDimensions
              ? { dimensions: model.embeddingDimensions }
              : {}),
          }),
    }),
  });
  const data = await readSearchModelResponse(
    res,
    4 * 1024 * 1024,
    reportTokens,
  );
  const entries = multimodal ? [data.data] : data.data;
  if (!Array.isArray(entries) || entries.length !== texts.length)
    throw new Error("Invalid embedding count");
  const vectors: number[][] = [];
  for (const [position, entry] of entries.entries()) {
    const index = entry?.index === undefined ? position : entry.index;
    const vector: unknown = entry?.embedding;
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= texts.length ||
      vectors[index] ||
      !Array.isArray(vector) ||
      !vector.length ||
      vector.length > 65536 ||
      vector.some((n) => typeof n !== "number" || !Number.isFinite(n)) ||
      (dimensions && vector.length !== dimensions)
    ) {
      throw new Error("Invalid embedding response");
    }
    vectors[index] = vector;
  }
  return vectors;
}

export async function testAIEmbeddingModel(
  model: AIModel,
  fetcher: typeof fetch = fetch,
) {
  try {
    let tokens = 0;
    const [vector] = await requestEmbeddingVectors(
      model,
      ["Doca 向量连接测试"],
      fetcher,
      (input) => {
        tokens = input;
      },
    );
    return {
      dimensions: vector!.length,
      content: [],
      usage: {
        inputTokens: { total: tokens },
        outputTokens: { total: 0 },
      },
    };
  } catch {
    fail(502, "向量连接测试失败，请检查模型名称、接口、密钥和输出维度");
  }
}
