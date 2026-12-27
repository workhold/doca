import { randomUUID } from "node:crypto";
import { expect, it, onTestFinished, vi } from "vitest";
import { createUser } from "@core/modules/identity/passwords.js";
import { createAISessionEventStore, type DB, type Schema } from "@db/index.js";
import { transact } from "@db/transactions.js";
import { readAIConversation } from "@server/services/ai/conversation.js";
import { conversationHistory } from "@server/services/ai/history.js";
import {
  createAIMemory,
  ensureCommittedAnswers,
  memoryOwner,
  messageText,
  saveChatMessage,
} from "@server/services/ai/memory.js";
import type { AIRunner } from "@server/services/ai/runner.js";
import { openTestDatabase } from "./database.js";

async function fixture() {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  onTestFinished(() => db.destroy());
  const { id: userId } = await createUser(
    db,
    {
      login: "host-memory",
      displayName: "Host memory",
      password: randomUUID(),
    },
    { bootstrap: true },
  );
  const now = new Date().toISOString();
  const session: Schema["ai_sessions"] = {
    id: randomUUID(),
    user_id: userId,
    title: "Delivery",
    model_id: "chat",
    resource_ids: "[]",
    archived: 0,
    revision: 1,
    created_at: now,
    updated_at: now,
  };
  await db.insertInto("ai_sessions").values(session).execute();
  const memory = await createAIMemory({ driver: "sqlite", url: ":memory:" });
  onTestFinished(() => memory.close());
  const scope = { threadId: session.id, resourceId: memoryOwner(userId) };
  await memory.memory.createThread(scope);
  const runner: Pick<AIRunner, "ensureThread"> = { ensureThread: async () => memory };
  const history = {
    db,
    memory,
    model: {},
    maxInput: 12000,
    maxOutput: 2000,
    keepRecentRounds: 2,
    userId,
    sessionId: session.id,
    excludeId: "next",
  };
  const view = (ids?: string[]) => readAIConversation(db, runner as AIRunner, userId, session, 0, ids);
  const recall = async () => (await memory.memory.recall({ ...scope, perPage: false })).messages;
  const deliver = async (
    id: string,
    tx: DB = db,
    status: Schema["ai_jobs"]["status"] = "completed",
    eventJobId = id,
  ) => {
    const messageId = id + "-answer";
    await tx
      .insertInto("ai_jobs")
      .values({
        id,
        session_id: session.id,
        user_id: userId,
        model_id: "chat",
        status,
        input: "{}",
        digest: id,
        result: JSON.stringify({ messageId, progress: { reasoning: "review", text: "draft" } }),
        error: "",
        lease: null,
        lease_until: null,
        attempts: 1,
        cancelled: 0,
        created_at: now,
        updated_at: now,
      })
      .execute();
    await createAISessionEventStore(tx).append({
      sessionId: session.id,
      id: id + ":assistant:message",
      type: "assistant/message",
      data: { jobId: eventJobId, messageId, text: "reviewed answer" },
      createdAt: now,
    });
  };
  return { db, memory, userId, session, now, history, view, recall, deliver };
}

it("replays a committed answer on conversation read after a failed memory write", async () => {
  const { db, memory, userId, session, now, view, recall, deliver } = await fixture();
  const id = randomUUID();
  await deliver(id);
  const write = vi.spyOn(memory.memory, "saveMessages").mockRejectedValueOnce(new Error("offline"));
  await expect(ensureCommittedAnswers(db, memory, userId, session.id, id)).rejects.toThrow("offline");
  expect(await recall()).toEqual([]);
  expect((await view([])).messages).toEqual([]);
  expect(await recall()).toEqual([]);
  const visible = (await view()).messages;
  expect(visible).toMatchObject([
    {
      id: id + "-answer",
      role: "assistant",
      text: "reviewed answer",
      reasoning: "review",
    },
  ]);
  expect(new Date(visible[0]!.createdAt).toISOString()).toBe(now);
  await ensureCommittedAnswers(db, memory, userId, session.id, id);
  expect((await view([id])).messages).toEqual(visible);
  expect(write).toHaveBeenCalledTimes(2);
});

it("repairs answers before compaction and keeps saved messages, including failed turns, intact", async () => {
  const { memory, userId, session, history, recall, deliver } = await fixture();
  const saved = randomUUID(),
    failed = randomUUID(),
    missing = randomUUID();
  await deliver(saved);
  await deliver(failed, undefined, "failed");
  await deliver(missing);
  await saveChatMessage(
    memory.memory,
    userId,
    session.id,
    saved + "-answer",
    "assistant",
    "already stored",
  );
  await saveChatMessage(memory.memory, userId, session.id, failed + "-answer", "assistant", "old history");
  const existing = await recall();
  const seen: string[] = [];
  const { messages } = await conversationHistory({
    ...history,
    beforeCompact: async ({ messages }) => {
      seen.push(...messages.map(messageText));
    },
  });
  expect(seen.sort()).toEqual(["already stored", "old history", "reviewed answer"]);
  expect(messages.map(messageText).sort()).toEqual(seen);
  expect(await recall()).toEqual(expect.arrayContaining(existing));
  const allowed = await conversationHistory({ ...history, allowedJobIds: [missing] });
  expect(allowed.messages.map(messageText)).toEqual(["reviewed answer"]);
});

it("never projects a rolled back or mismatched delivery, including for other owners", async () => {
  const { db, memory, userId, session, history, view, recall, deliver } = await fixture();
  await expect(
    transact(db, async (tx) => {
      await deliver(randomUUID(), tx);
      await expect(ensureCommittedAnswers(tx, memory, userId, session.id)).rejects.toThrow("uncommitted");
      throw new Error("rollback");
    }),
  ).rejects.toThrow("rollback");
  await deliver(randomUUID(), db, "failed");
  await deliver(randomUUID(), db, "completed", randomUUID());
  expect((await view()).messages).toEqual([]);
  expect((await conversationHistory(history)).messages).toEqual([]);
  const id = randomUUID();
  await deliver(id);
  await ensureCommittedAnswers(db, memory, randomUUID(), session.id);
  await ensureCommittedAnswers(db, memory, userId, randomUUID());
  expect(await recall()).toEqual([]);
});

it("repairs healthy gaps without projecting malformed or mismatched rows", async () => {
  const { db, history, recall, deliver } = await fixture();
  const invalidResult = randomUUID(),
    invalidEvent = randomUUID(),
    mismatched = randomUUID();
  const complete = randomUUID();
  for (const id of [invalidResult, invalidEvent, mismatched, complete]) await deliver(id);
  await db.updateTable("ai_jobs").set({ result: "{" }).where("id", "=", invalidResult).execute();
  await db
    .updateTable("ai_session_events")
    .set({ payload: "{" })
    .where("event_id", "=", invalidEvent + ":assistant:message")
    .execute();
  await db
    .updateTable("ai_jobs")
    .set({ result: JSON.stringify({ messageId: complete + "-answer" }) })
    .where("id", "=", mismatched)
    .execute();
  const { messages } = await conversationHistory(history);
  expect(messages.map((message) => message.id)).toEqual([complete + "-answer"]);
  expect((await recall()).map((message) => message.id)).toEqual([complete + "-answer"]);
});

it("keeps restricted reads scoped and converges on one answer under concurrent delivery", async () => {
  const { db, memory, userId, session, view, recall, deliver } = await fixture();
  const first = randomUUID(),
    second = randomUUID();
  await deliver(first);
  await deliver(second);
  await Promise.all([view([second]), ensureCommittedAnswers(db, memory, userId, session.id, second)]);
  expect((await recall()).map((message) => message.id)).toEqual([second + "-answer"]);
  expect((await view()).messages.map((message) => message.id).sort()).toEqual(
    [first + "-answer", second + "-answer"].sort(),
  );
});

it("refuses to overwrite an answer ID already owned by a different thread", async () => {
  const { db, memory, userId, session, recall, deliver } = await fixture();
  const id = randomUUID(),
    foreignUser = randomUUID(),
    foreignThread = randomUUID();
  await deliver(id);
  const scope = { resourceId: memoryOwner(foreignUser), threadId: foreignThread };
  await memory.memory.createThread(scope);
  await saveChatMessage(memory.memory, foreignUser, foreignThread, id + "-answer", "assistant", "private");
  const write = vi.spyOn(memory.memory, "saveMessages");
  await expect(ensureCommittedAnswers(db, memory, userId, session.id, id)).rejects.toThrow("owner");
  expect(write).not.toHaveBeenCalled();
  expect(await recall()).toEqual([]);
  expect((await memory.memory.recall({ ...scope, perPage: false })).messages.map(messageText)).toEqual([
    "private",
  ]);
});
