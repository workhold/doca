import type { AIReference } from "@core/workflows/ai-documents.js";
import type { DB, Schema } from "@db/index.js";
import { sql } from "kysely";
import {
  createAssistantMemory,
  type AssistantMemoryConfig,
  type AssistantMemoryClient,
} from "./runtime/facade.js";

export async function createAIMemory(config?: AssistantMemoryConfig) {
  return {
    ...(await createAssistantMemory(config)),
    // A disposable read optimization. Each fresh handle rechecks the durable events.
    projectedThrough: new Map<string, number>(),
  };
}
export type AIMemory = Awaited<ReturnType<typeof createAIMemory>>;
export const memoryOwner = (userId: string) => "doca-user:" + userId;
export function messageText(message: any): string {
  if (typeof message.content === "string") return message.content;
  return (message.content?.parts ?? [])
    .filter((p: any) => p.type === "text")
    .map((p: any) => p.text)
    .join("\n");
}
export function messageReasoning(message: any): string {
  if (message.role !== "assistant") return "";
  return (message.content?.parts ?? [])
    .filter((p: any) => p.type === "reasoning")
    .map((p: any) =>
      typeof p.reasoning === "string"
        ? p.reasoning
        : typeof p.text === "string"
          ? p.text
          : "",
    )
    .join("\n");
}
export type ExplorerMessageTarget = {
  kind: "file" | "folder";
  id: string;
  name?: string;
};

export function explorerTargets(value: unknown): ExplorerMessageTarget[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const targets: ExplorerMessageTarget[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { kind?: unknown; id?: unknown; name?: unknown };
    if (row.kind !== "file" && row.kind !== "folder") continue;
    if (typeof row.id !== "string" || !row.id.trim()) continue;
    const key = `${row.kind}:${row.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push({
      kind: row.kind,
      id: row.id,
      ...(typeof row.name === "string" && row.name.trim()
        ? { name: row.name.trim().slice(0, 255) }
        : {}),
    });
  }
  return targets;
}

export async function saveChatMessage(
  memory: AssistantMemoryClient,
  userId: string,
  sessionId: string,
  id: string,
  role: "user" | "assistant",
  text: string,
  references: AIReference[] = [],
  attachments: import("./attachments.js").AIAttachment[] = [],
  reasoning?: string,
  promptContext?: string,
  explorer: ExplorerMessageTarget[] = [],
  createdAt = new Date(),
) {
  await memory.saveMessages({
    messages: [
      {
        id,
        resourceId: memoryOwner(userId),
        threadId: sessionId,
        role,
        createdAt,
        content: {
          format: 2,
          parts: [
            ...(role === "assistant" && reasoning
              ? [
                  {
                    type: "reasoning" as const,
                    reasoning,
                    details: [{ type: "text" as const, text: reasoning }],
                  },
                ]
              : []),
            { type: "text", text },
          ],
          metadata: {
            references,
            attachments,
            ...(explorer.length ? { explorer } : {}),
            ...(promptContext ? { promptContext } : {}),
          },
        },
      },
    ],
  });
}

function committedAnswer(
  row: Pick<Schema["ai_jobs"], "id" | "result"> &
    Pick<Schema["ai_session_events"], "payload" | "created_at">,
) {
  const id = row.id + "-answer";
  const createdAt = new Date(row.created_at);
  if (!Number.isFinite(createdAt.getTime())) return;
  try {
    const event = JSON.parse(row.payload);
    const result = JSON.parse(row.result);
    const text: unknown = event?.text;
    const reasoning: unknown = result?.progress?.reasoning;
    if (
      event?.jobId !== row.id ||
      event.messageId !== id ||
      result?.messageId !== id ||
      typeof text !== "string" ||
      (reasoning !== undefined && typeof reasoning !== "string")
    ) return;
    return { id, text, reasoning, createdAt };
  } catch {
    // Invalid evidence for one job must not prevent replay of other answers.
    return;
  }
}

/** The SQL commit is authoritative. A worker may stop between commit and
 * writing the same answer to the separate history store. Never regenerate it
 * or infer it from draft progress, and never rewrite an existing message.
 */
export async function ensureCommittedAnswers(
  db: DB,
  memory: AIMemory,
  userId: string,
  sessionId: string,
  scope?: string | readonly string[],
) {
  if (db.isTransaction) throw Error("Cannot project an uncommitted answer");
  const jobIds = typeof scope === "string" ? [scope] : scope;
  if (jobIds && !jobIds.length) return;
  const key = JSON.stringify([userId, sessionId]);
  const cursor = memory.projectedThrough.get(key) ?? -1;
  let events = db
    .selectFrom("ai_session_events as e")
    .innerJoin("ai_sessions as s", "s.id", "e.session_id")
    .innerJoin("ai_jobs as j", (join) => join
      .onRef("j.session_id", "=", "s.id")
      .onRef("j.user_id", "=", "s.user_id")
      .on("e.event_id", "=", sql<string>`j.id || ':assistant:message'`))
    .where("s.id", "=", sessionId)
    .where("s.user_id", "=", userId)
    .where("j.status", "=", "completed")
    .where("e.type", "=", "assistant/message")
    .where("e.seq", ">", cursor);
  if (jobIds) events = events.where("j.id", "in", jobIds);
  // Resolve in batches, fetching large result/checkpoint bodies only for gaps.
  const pending = await events.select(["j.id", "e.seq"]).orderBy("e.seq").execute();
  if (!pending.length) return;
  const owner = memoryOwner(userId);
  const thread = await memory.memory.getThreadById({ threadId: sessionId, resourceId: owner });
  if (!thread || thread.resourceId !== owner) throw Error("AI history owner mismatch");
  const store = await memory.storage.getStore("memory");
  if (!store) throw Error("AI history storage unavailable");
  let complete = true;
  const batchSize = 100;
  for (let offset = 0; offset < pending.length; offset += batchSize) {
    const batch = pending.slice(offset, offset + batchSize);
    const saved = await store.listMessagesById({
      messageIds: batch.map(job => job.id + "-answer"),
    });
    // These IDs are globally unique in storage. Never overwrite a collision.
    const existing = new Set(saved.messages.map((message) => {
      if (message.role !== "assistant" || message.threadId !== sessionId || message.resourceId !== owner)
        throw Error("AI answer owner mismatch");
      return message.id;
    }));
    const missing = batch.filter(job => !existing.has(job.id + "-answer"));
    if (!missing.length) continue;
    const rows = await events
      .select(["j.id", "j.result", "e.payload", "e.created_at"])
      .where("j.id", "in", missing.map(job => job.id))
      .orderBy("e.seq")
      .execute();
    if (rows.length !== missing.length) complete = false;
    for (const row of rows) {
      const answer = committedAnswer(row);
      if (!answer) {
        complete = false;
        continue;
      }
      await saveChatMessage(
        memory.memory, userId, sessionId, answer.id, "assistant",
        answer.text, [], [], answer.reasoning, undefined, [], answer.createdAt,
      );
    }
  }
  // A browser-restricted read or single job cannot advance the whole session.
  if (!jobIds && complete) {
    if (memory.projectedThrough.size >= 256)
      memory.projectedThrough.delete(memory.projectedThrough.keys().next().value!);
    memory.projectedThrough.set(key, pending.at(-1)!.seq);
  }
}
