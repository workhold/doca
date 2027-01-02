import { randomUUID } from "node:crypto";
import { modelUsageRates, type AIModel } from "@core/modules/ai/config.js";
import { wrapGatewayProbe } from "@core/modules/ai/gateway.js";
import { embeddingDimensions } from "@core/modules/ai/embeddings.js";
import type { HubSlot as Slot } from "@core/modules/ai/hub.js";
import { aiPeriods } from "@core/modules/ai/usage.js";
import type { DB } from "@db/index.js";
import { answerPrompt, parseAnswerClaims } from "../rag/answer-format.js";
import { requestEmbeddingVectors } from "./embeddings.js";
import { usageOf } from "./model.js";
import { createAIModel } from "./providers.js";
import { testAIRerankModel } from "./rerank.js";
import { testAIImageModel } from "./images.js";

type Counts = { input: number; output: number; cached: number };
type Code =
  | "ok"
  | "unsupported"
  | "invalid_response"
  | "request_failed"
  | "timeout"
  | "cancelled";

// A 32 × 32 solid red PNG. No user input, URL, stored file or live tool enters a diagnostic.
const red =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAJ0lEQVRIx+3NsQkAAAjAsP7/tF7hIASyp6lTCQQCgUAgEAgEgi/BAjLD/C7wzdtVAAAAAElFTkSuQmCC";
const tool = "doca_health";

function supports(model: AIModel, slot: Slot) {
  if (
    !model.enabled ||
    (!model.apiKey && model.provider !== "ollama" && !model.localKeyless)
  )
    return false;
  if (model.embedding)
    return slot === "embedding" && !!embeddingDimensions(model);
  if (model.rerank) return slot === "rerank";
  if (model.imageGeneration) return slot === "image_generation";
  return slot === "chat"
    ? model.tools
    : slot === "vision"
      ? model.vision
      : slot === "search_summary";
}

async function check(
  model: AIModel,
  slot: Slot,
  fetcher: typeof fetch,
  signal: AbortSignal,
  record: (usage: Counts) => void,
) {
  if (slot === "embedding") {
    await requestEmbeddingVectors(
      model,
      ["Doca"],
      fetcher,
      (input) => record({ input, output: 0, cached: 0 }),
      embeddingDimensions(model),
      signal,
    );
    return true;
  }
  if (slot === "rerank") {
    const { usage } = await testAIRerankModel(model, fetcher);
    const input = usage.inputTokens.total;
    if (input !== undefined) record({ input, output: 0, cached: 0 });
    return true;
  }
  if (slot === "image_generation") {
    const result = await testAIImageModel(model, fetcher);
    const usage = usageOf(result.usage, true);
    if (usage)
      record({
        input: usage.input,
        output: usage.output,
        cached: usage.cached,
      });
    return true;
  }
  const text =
    slot === "chat"
      ? "Call doca_health once with no arguments."
      : "Name the image's color in one English word.";
  // Probe exactly one protocol. Disable fallback and automatic reasoning retries.
  const target = createAIModel(
    { ...model, apiMode: model.apiMode ?? "responses" },
    fetcher,
  );
  const reply = await target.doGenerate({
    prompt:
      slot === "search_summary"
        ? answerPrompt("What is Doca?", [
            { title: "Doca", text: "Doca is a document editor." },
          ])
        : [
            {
              role: "user",
              content: [
                { type: "text", text },
                ...(slot === "vision"
                  ? [
                      {
                        type: "file" as const,
                        mediaType: "image/png",
                        data: { type: "data" as const, data: red },
                      },
                    ]
                  : []),
              ],
            },
          ],
    ...(slot === "chat"
      ? {
          tools: [
            {
              type: "function" as const,
              name: tool,
              inputSchema: {
                type: "object" as const,
                properties: {},
                additionalProperties: false,
              },
            },
          ],
          toolChoice: { type: "tool" as const, toolName: tool },
        }
      : {}),
    // An opted-in Chat endpoint may accept reasoning_effort but reject a
    // separate reasoning boolean. Probe the same automatic mode as the UI.
    providerOptions: slot === "chat" && model.reasoning
      ? undefined
      : { doca: { reasoning: false } },
    maxOutputTokens: Math.min(model.maxOutput, 128),
    abortSignal: signal,
  });
  const counts = usageOf(reply.usage, true);
  if (counts) record(counts);
  const calls = reply.content.filter((part) => part.type === "tool-call");
  if (slot === "chat") {
    const first = calls[0];
    return (
      calls.length === 1 &&
      reply.finishReason.unified === "tool-calls" &&
      first?.toolName === tool &&
      !first.providerExecuted &&
      first.input.replace(/\s/g, "") === "{}"
    );
  }
  if (calls.length || reply.finishReason.unified !== "stop") return false;
  const output = reply.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
  // This fixed question always has evidence. An empty claims array cannot
  // demonstrate a valid citation, even though live queries may have no answer.
  return slot === "vision"
    ? /^red[.!]?$/i.test(output.trim())
    : parseAnswerClaims(output, 1).length > 0;
}

/** Admin authentication, endpoint policy and credential resolution precede this call.
 * Diagnostics use the site's non-billable test ledger, including failed attempts.
 */
export async function probeHubModel(
  db: DB,
  actorId: string,
  model: AIModel,
  slot: Slot,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
) {
  const started = performance.now(),
    stamp = new Date().toISOString();
  const result = (code: Code) => ({
    ok: code === "ok",
    code,
    elapsedMs: Math.max(1, Math.ceil(performance.now() - started)),
    ...(code === "ok" && slot === "embedding"
      ? { dimensions: embeddingDimensions(model) }
      : {}),
  });
  if (!supports(model, slot)) return result("unsupported");
  if (signal?.aborted) return result("cancelled");

  const timeout = AbortSignal.timeout(slot === "rerank" ? 2000 : 15000);
  const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let attempted = false,
    received = false;
  const limitProbe =
    (send: typeof fetch): typeof fetch =>
    async (input, init) => {
      bounded.throwIfAborted();
      if (attempted) throw new Error("Single attempt only");
      attempted = true;
      const response = await send(input, {
        ...init,
        redirect: "error",
        signal: bounded,
      });
      received = response.ok;
      // Search and image adapters enforce byte limits before parsing. Bound SDK
      // responses too, including error bodies and chunked transfers.
      if (
        model.embedding ||
        model.rerank ||
        model.imageGeneration ||
        !response.body
      )
        return response;
      let bytes = 0;
      const limit = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          bytes += chunk.byteLength;
          if (bytes > 256 * 1024) throw new Error("Oversized probe response");
          controller.enqueue(chunk);
        },
      });
      return new Response(
        response.body.pipeThrough(limit, { signal: bounded }),
        {
          status: response.status,
          headers: response.headers,
        },
      );
    };
  const once =
    model.gateway || model.localKeyless
      ? wrapGatewayProbe(fetcher, limitProbe)
      : limitProbe(fetcher);
  let metrics: Counts | undefined;
  let code: Code;
  const cleanup = new AbortController();
  try {
    // Bound wall time even when a provider ignores the abort signal.
    const stopped = new Promise<never>((_, reject) => {
      bounded.addEventListener("abort", () => reject(bounded.reason), {
        once: true,
        signal: cleanup.signal,
      });
    });
    const valid = await Promise.race([
      stopped,
      check(model, slot, once, bounded, (usage) => {
        if (Math.max(usage.input, usage.output) <= 2147483647)
          metrics = {
            input: usage.input,
            output: usage.output,
            cached: usage.cached,
          };
      }),
    ]);
    bounded.throwIfAborted();
    code = valid ? "ok" : "invalid_response";
  } catch {
    code = signal?.aborted
      ? "cancelled"
      : timeout.aborted
        ? "timeout"
        : received
          ? "invalid_response"
          : "request_failed";
  } finally {
    cleanup.abort();
  }

  const outcome = result(code);
  if (attempted) {
    await db
      .insertInto("ai_calls")
      .values({
        id: randomUUID(),
        user_id: actorId,
        job_id: null,
        model_id: model.id,
        model_snapshot: JSON.stringify({
          id: model.id,
          displayName: model.id,
          provider: model.provider,
          callKind: model.embedding
            ? "embedding"
            : model.rerank
              ? "rerank"
              : "chat",
          usageRates: modelUsageRates(model),
          slot,
        }),
        periods: JSON.stringify(aiPeriods("UTC")),
        state: "site_test",
        input_tokens: metrics?.input ?? 0,
        output_tokens: metrics?.output ?? 0,
        cached_tokens: metrics?.cached ?? 0,
        usage: JSON.stringify({
          known: !!metrics,
          providerMetrics: metrics,
          code,
        }),
        created_at: stamp,
        updated_at: new Date().toISOString(),
      })
      .execute();
  }
  return outcome;
}
