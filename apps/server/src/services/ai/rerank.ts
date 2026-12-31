import { gatewayTransport } from "@core/modules/ai/gateway.js";
import type { AIModel } from "@core/modules/ai/config.js";
import { beginRerankCall, settleCall } from "@core/modules/ai/usage.js";
import type { AssistantAttributionBase } from "@core/modules/ai/usage.js";
import type { DB } from "@db/index.js";
import { supportsRerank } from "@core/modules/ai/providers.js";
import { fail } from "@core/shared/errors.js";
import { readSearchModelResponse } from "./search-model-response.js";

type Request = {
  userId: string;
  modelId: string;
  jobId?: string;
  purpose?: "retrieve" | "query";
  query: string;
  documents: readonly string[];
  signal?: AbortSignal;
  attribution?: AssistantAttributionBase;
};

type Ranking = {
  order: number[];
  status: "ranked" | "skipped" | "timeout" | "failed";
};

/** The caller supplies only authorized, hash-verified excerpts. The model
 * cannot introduce new evidence or replace the host's source metadata. */
export async function rerankPassages(
  db: DB,
  input: Request,
  fetcher: typeof fetch = fetch,
): Promise<Ranking> {
  const {
    userId,
    modelId,
    query,
    documents,
    signal,
    purpose = "retrieve",
  } = input;
  signal?.throwIfAborted();
  const order = documents.map((_, i) => i);
  if (
    !modelId ||
    !query.trim() ||
    query.length > 500 ||
    documents.length < 2 ||
    documents.length > 30 ||
    documents.some((text) => !text || text.length > 3500)
  )
    return { order, status: "skipped" };
  let call;
  try {
    const bytes = documents.reduce(
      (sum, text) => sum + Buffer.byteLength(text),
      Buffer.byteLength(query),
    );
    call = await beginRerankCall(
      db,
      userId,
      modelId,
      purpose,
      bytes,
      input.jobId,
      input.attribution,
    );
  } catch {
    signal?.throwIfAborted();
    // A denied, stale or unavailable optional model must never receive text.
    return { order, status: "failed" };
  }

  const timeout = AbortSignal.timeout(2000);
  const bounded = signal ? AbortSignal.any([timeout, signal]) : timeout;
  let usage: {
    input: number;
    output: number;
    raw: Record<string, number>;
  } | null = null;
  let complete = false;
  const listener = new AbortController();
  try {
    bounded.throwIfAborted();
    // Cap even a fetch implementation that ignores cancellation while reading.
    const stopped = new Promise<never>((_, reject) => {
      bounded.addEventListener("abort", () => reject(bounded.reason), {
        once: true,
        signal: listener.signal,
      });
    });
    const sorted = await Promise.race([
      stopped,
      requestOrder(
        call.model,
        query,
        documents,
        fetcher,
        bounded,
        (input, raw) => {
          usage = { input, output: 0, raw };
        },
      ),
    ]);
    bounded.throwIfAborted();
    complete = true;
    return { order: sorted, status: "ranked" };
  } catch {
    signal?.throwIfAborted();
    return { order, status: timeout.aborted ? "timeout" : "failed" };
  } finally {
    listener.abort();
    await settleCall(db, call.id, usage, complete ? "confirmed" : "failed");
  }
}

async function requestOrder(
  model: AIModel,
  query: string,
  documents: readonly string[],
  fetcher: typeof fetch,
  signal: AbortSignal,
  reportTokens: (input: number, raw: Record<string, number>) => void,
) {
  if (!model.rerank || !supportsRerank(model.provider))
    throw new Error("Invalid reranker");
  const response = await gatewayTransport(model, fetcher)(
    model.baseUrl.replace(/\/+$/, "") + "/rerank",
    {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...(model.apiKey ? { Authorization: `Bearer ${model.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: model.model,
        query,
        documents,
        top_n: documents.length,
      }),
    },
  );
  const { results } = await readSearchModelResponse(
    response,
    256 * 1024,
    reportTokens,
  );
  // A model may permute the authorized set. Never use returned document bodies.
  if (!Array.isArray(results) || results.length !== documents.length)
    throw new Error("Incomplete ranking");
  const order: number[] = [];
  for (const entry of results) {
    const index = entry?.index;
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= documents.length ||
      order.includes(index) ||
      !Number.isFinite(entry.relevance_score)
    )
      throw new Error("Invalid ranking");
    order.push(index);
  }
  return order;
}

export async function testAIRerankModel(
  model: AIModel,
  fetcher: typeof fetch = fetch,
) {
  try {
    let inputTokens: number | undefined;
    await requestOrder(
      model,
      "Doca",
      ["Doca", "Example"],
      fetcher,
      AbortSignal.timeout(2000),
      (input) => {
        inputTokens = input;
      },
    );
    return {
      usage: {
        inputTokens: { total: inputTokens },
        outputTokens: { total: 0 },
      },
    };
  } catch {
    fail(502, "重排连接测试失败，请检查服务地址、模型和密钥", {
      code: "model_rerank_test_failed",
    });
  }
}
