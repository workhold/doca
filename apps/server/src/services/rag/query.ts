import {
  answerPrompt,
  invalidAnswer,
  maxAnswerChars,
  parseAnswerClaims,
} from "./answer-format.js";
import { aiUser, availableInferenceModels } from "@core/modules/ai/config.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import type { DB } from "@db/index.js";
import type { AssistantAttributionBase } from "@core/modules/ai/usage.js";
import { meteredModel } from "../ai/model.js";
import { requireQueryAccess } from "./access.js";
import {
  ragInput,
  type AnswerEvent,
  type RagQuestion,
  type RagService,
} from "./contract.js";

// Keep untrusted deltas private until the model finishes and every cited
// passage is checked. Only the host formats labels and supplies navigation.
export async function* answerQuestion(
  db: DB,
  actor: Actor,
  question: RagQuestion,
  signal: AbortSignal,
  rag: RagService,
  fetcher?: typeof fetch,
  attribution?: AssistantAttributionBase,
): AsyncGenerator<AnswerEvent> {
  await requireQueryAccess(db, actor);
  signal.throwIfAborted();
  const { models, config } = await availableInferenceModels(db, actor.id);
  const preferred = (await aiUser(db, actor.id)).default_model;
  const modelId =
    config.bindings.search_summary?.modelId ??
    config.bindings.chat?.modelId ??
    [preferred, config.defaultModel, models[0]?.id].find((id) =>
      models.some((model) => model.id === id),
    );
  if (!modelId) fail(403, "model_not_enabled", { code: "model_not_enabled" });
  yield { type: "progress", stage: "retrieving" };
  const { documentIds, fileIds, query, mode } = question;
  const scope = documentIds ? { documentIds, fileIds } : undefined;
  const beforeSharing = async () => {
    signal.throwIfAborted();
    await requireQueryAccess(db, actor);
  };
  const { items } = await rag.retrieve(
    actor,
    ragInput.parse({ query, mode }),
    scope,
    { beforeSharing, attribution },
  );
  signal.throwIfAborted();
  if (!items.length) {
    yield { type: "done", citations: [] };
    return;
  }
  const recheck = async () => {
    signal.throwIfAborted();
    await requireQueryAccess(db, actor);
    for (const item of items) {
      const current = await rag.resolve(actor, item, scope);
      if (current.title !== item.title)
        fail(409, "引用内容已更新或失效", { code: "rag_reference_stale" });
      item.anchor = current.anchor;
    }
    signal.throwIfAborted();
  };
  const model = await meteredModel(
    db,
    actor.id,
    modelId,
    null,
    fetcher,
    {
      check: recheck,
      countsOnly: true,
    },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    attribution,
  );
  yield { type: "progress", stage: "generating" };
  const result = await model.doStream({
    prompt: answerPrompt(query, items),
    abortSignal: signal,
    maxOutputTokens: 2048,
  });
  const reader = result.stream.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  let raw = "",
    finished = false;
  try {
    signal.throwIfAborted();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.type === "text-delta") {
        raw += value.delta;
        if (raw.length > maxAnswerChars) invalidAnswer();
      } else if (value.type === "finish")
        finished = value.finishReason.unified === "stop";
      else if (value.type === "error" || value.type.startsWith("tool-"))
        invalidAnswer();
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
  }
  signal.throwIfAborted();
  if (!finished) invalidAnswer();
  const claims = parseAnswerClaims(raw, items.length);
  const used = new Set<number>();
  const lines = claims.map(({ text, citations }) => {
    const labels = [...new Set(citations)].map((n) => {
      used.add(n);
      return "[" + n + "]";
    });
    return text + " " + labels.join("") + "\n";
  });
  await recheck();
  for (const text of lines) yield { type: "delta", text };
  yield {
    type: "done",
    citations: [...used]
      .sort((a, b) => a - b)
      .map((index) => {
        const { sourceKind, sourceId, title, anchor } = items[index - 1]!;
        return { index, sourceKind, sourceId, title, anchor };
      }),
  };
}
