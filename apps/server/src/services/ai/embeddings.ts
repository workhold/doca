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
  const res = await fetcher(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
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
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw new Error("Embedding request failed");
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body as any) {
    size += part.byteLength;
    if (size > 4 * 1024 * 1024) throw new Error("Oversized embedding response");
    parts.push(part);
  }
  const data = JSON.parse(Buffer.concat(parts).toString());
  // Preserve only numeric usage fields. A vendor may echo arbitrary input
  // elsewhere in the response, including inside its usage envelope.
  const raw: Record<string, number> = {};
  for (const key of ["prompt_tokens", "input_tokens", "total_tokens"]) {
    const value = data.usage?.[key];
    if (Number.isSafeInteger(value) && value >= 0 && value <= 2147483647)
      raw[key] = value;
  }
  const tokens = raw.prompt_tokens ?? raw.input_tokens ?? raw.total_tokens;
  if (tokens !== undefined) reportTokens(tokens, raw);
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
