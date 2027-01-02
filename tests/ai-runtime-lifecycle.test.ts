import { seedHubRuntime, grant } from "./fixtures/hub-runtime.js";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "kysely";
import { expect, it, onTestFinished, vi } from "vitest";
import { aiDefaults } from "@core/modules/ai/config.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { databaseDriver } from "@db/transactions.js";
import { createAISessionEventStore, type Schema } from "@db/index.js";
import { readAIConversation } from "@server/services/ai/conversation.js";
import { memoryOwner, saveChatMessage } from "@server/services/ai/memory.js";
import { createAttempt, createChatHost } from "@server/services/ai/runtime/lifecycle.js";
import { createAssistantRegistry, registerDefaultAssistant } from "@server/services/ai/runtime/registry.js";
import { createContent } from "@core/workflows/resources.js";
import {
  createAssistantRuntime,
  defaultAssistantRuntimeDescriptor,
} from "@server/services/ai/runtime/facade.js";
import {
  createAIRunner,
  hasNonRetryableInitialReviewFailure,
} from "@server/services/ai/runner.js";
import { mockAI } from "./ai-mock.js";
import { openTestDatabase } from "./database.js";

it("keeps initial review failures non-retryable through wrapped and malformed causes", () => {
  const marked = new WeakSet<Error>();
  const original = new Error("initial review failed");
  marked.add(original);
  const wrapped = new Error("Mastra workflow failed", {
    cause: new Error("step failed", { cause: original }),
  });
  expect(hasNonRetryableInitialReviewFailure(wrapped, marked)).toBe(true);

  const first = new Error("first");
  const second = new Error("second", { cause: first });
  Object.assign(first, { cause: second });
  expect(hasNonRetryableInitialReviewFailure(first, marked)).toBe(false);

  const hostile = new Error("hostile");
  Object.defineProperty(hostile, "cause", {
    get() {
      throw new Error("cause getter failed");
    },
  });
  expect(hasNonRetryableInitialReviewFailure(hostile, marked)).toBe(false);
});

async function fixture(
  revokeDuringInference = false,
  registry?: ReturnType<typeof createAssistantRegistry>,
) {
  const root = await mkdtemp(join(tmpdir(), "doca-runtime-lifecycle-"));
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const actor = await createUser(
    db,
    {
      login: "runtime-lifecycle",
      displayName: "Runtime",
      password: randomUUID(),
    },
    { bootstrap: true },
  );
  const userId = actor.id;
  await seedHubRuntime(
    db,
    {
      ...aiDefaults,
      defaultModel: "chat",
      vendors: [
        {
          id: "fixture",
          name: "Fixture",
          provider: "compatible",
          baseUrl: "https://fixture.invalid/v1",
          apiKey: "fixture",
          enabled: true,
        },
      ],
      models: [
        {
          id: "chat",
          vendorId: "fixture",
          model: "fixture",
          alias: "Chat",
          enabled: true,
          tools: true,
          maxInput: 64000,
          maxOutput: 2000,
        },
      ],
    },
    0,
  );
  const now = new Date().toISOString();
  const session: Schema["ai_sessions"] = {
    id: randomUUID(),
    user_id: userId,
    title: "Lifecycle",
    model_id: grant("chat"),
    resource_ids: "[]",
    archived: 0,
    revision: 1,
    created_at: now,
    updated_at: now,
  };
  await db.insertInto("ai_sessions").values(session).execute();
  const id = randomUUID();
  const request = vi.fn();
  const diagnostics: unknown[] = [];
  const provider = mockAI({
    record: request,
    reasoning: "test reasoning",
    // Exercise revocation before the final stream frame carries provider usage.
    chunkDelay: revokeDuringInference ? 10 : 0,
  });
  const create = () =>
    createAIRunner(
      db,
      {
        memory: { driver: "sqlite", url: join(root, "memory.sqlite") },
        logger: { error: (detail) => diagnostics.push(detail) },
        fetch: async (...args) => {
          const response = await provider(...args);
          if (revokeDuringInference)
            await db.updateTable("users").set({ status: "disabled" }).where("id", "=", userId).execute();
          return response;
        },
      },
      registry,
    );
  let runner = create();
  onTestFinished(async () => {
    await runner.close();
    await db.destroy();
    await rm(root, { recursive: true, force: true });
  });
  const restart = async () => {
    await runner.close();
    runner = create();
  };
  const memory = await runner.ensureThread(session);
  const view = () => readAIConversation(db, runner, userId, session, 0);
  const recall = async () => {
    const current = await runner.memory();
    const history = await current.memory.recall({
      threadId: session.id,
      resourceId: memoryOwner(userId),
      perPage: false,
    });
    return history.messages;
  };
  const calls = () =>
    db.selectFrom("ai_calls").selectAll().where("job_id", "=", id).orderBy("id").execute();
  const events = () => createAISessionEventStore(db).read(session.id);
  const job = (jobId = id) =>
    db.selectFrom("ai_jobs").selectAll().where("id", "=", jobId).executeTakeFirstOrThrow();
  const run = async (jobId = id, text?: string, result = "") => {
    await db
      .insertInto("ai_jobs")
      .values({
        id: jobId,
        user_id: userId,
        session_id: session.id,
        model_id: grant("chat"),
        status: "queued",
        input: JSON.stringify({
          text: text ?? (jobId === id ? "你好，请简单问候我。" : "刚才说了什么？"),
          scope: "all",
          references: [],
          attachments: [],
          files: [],
          skillIds: [],
          webSearch: false,
        }),
        result,
        digest: jobId,
        error: "",
        lease: null,
        lease_until: null,
        attempts: 0,
        cancelled: 0,
        created_at: now,
        updated_at: now,
      })
      .execute();
    await runner.pump();
    await vi.waitFor(
      async () => {
        expect(["queued", "running"]).not.toContain((await job(jobId)).status);
      },
      { interval: 10, timeout: 4000 },
    );
    if (!registry) expect(request, JSON.stringify(diagnostics)).toHaveBeenCalled();
    return job(jobId);
  };
  return {
    db,
    id,
    userId,
    actor,
    session,
    request,
    memory,
    run,
    view,
    recall,
    restart,
    calls,
    events,
    job,
  };
}

it.each(["checkpoint", "empty result"])(
  "stops cross-version recovery when an answer was saved before the old SQL commit (%s)",
  async (snapshot) => {
    const registry = createAssistantRegistry();
    onTestFinished(registerDefaultAssistant(registry));
    const { id, userId, session, memory, run, request, view, events, calls } = await fixture(false, registry);
    const oldAnswer = "旧 worker 已写入但尚未完成事务的回答";
    await saveChatMessage(memory.memory, userId, session.id, id + "-answer", "assistant", oldAnswer);
    const result = snapshot === "checkpoint"
      ? JSON.stringify({
          progress: { phase: "completed", text: oldAnswer, events: [] },
          checkpoint: { modelId: grant("chat"), stage: "review" },
        })
      : "";

    const row = await run(id, undefined, result);

    expect(row.status).toBe("failed");
    expect(row.error).toContain("历史回答");
    expect(row.result).toBe(result);
    expect(request).not.toHaveBeenCalled();
    expect(await calls()).toEqual([]);
    expect((await view()).messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: id + "-answer", role: "assistant", text: oldAnswer }),
    ]));
    await vi.waitFor(async () => {
      const stored = await events();
      expect(stored.filter((event) => event.type === "assistant/message")).toEqual([]);
      expect(stored.filter((event) => event.type === "turn/end")).toMatchObject([
        { data: { jobId: id, status: "failed" } },
      ]);
    });
  },
);

it.each(["{", "null", "[]", "\"text\""])(
  "fails a queued chat with an invalid persisted state and preserves the record %s",
  async (result) => {
    const registry = createAssistantRegistry();
    onTestFinished(registerDefaultAssistant(registry));
    const { id, run, request, events, calls } = await fixture(false, registry);

    const row = await run(id, undefined, result);

    expect(row.status).toBe("failed");
    expect(row.error).toContain("任务结果损坏");
    expect(request).not.toHaveBeenCalled();
    expect(row.result).toBe(result);
    expect(await calls()).toEqual([]);
    expect((await events()).filter((event) => event.type === "assistant/message")).toEqual([]);
  },
);

it.each(["job status", "assistant/message", "turn/end"])(
  "rolls back completion and memory when committing %s fails",
  async (type) => {
    const { db, id, run, request, recall, view, calls, events } = await fixture();
    const postgres = databaseDriver(db) === "postgres";
    const action =
      type === "job status" ? sql`UPDATE OF status ON ai_jobs` : sql`INSERT ON ai_session_events`;
    const condition =
      type === "job status"
        ? sql`new.status = 'completed'`
        : type === "assistant/message"
          ? sql`new.type = 'assistant/message'`
          : postgres
            ? sql`new.type = 'turn/end' AND new.payload::json->>'status' = 'completed'`
            : sql`new.type = 'turn/end' AND json_extract(new.payload, '$.status') = 'completed'`;
    if (postgres) {
      await sql`CREATE FUNCTION reject_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'injected delivery failure'; END; $$`.execute(db);
      await sql`CREATE TRIGGER fail_delivery BEFORE ${action}
        FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION reject_delivery()`.execute(db);
    } else {
      await sql`CREATE TRIGGER fail_delivery BEFORE ${action} WHEN ${condition}
        BEGIN SELECT RAISE(ABORT, 'injected delivery failure'); END`.execute(db);
    }
    const row = await run();
    expect(request).toHaveBeenCalledTimes(1);
    expect(row.status, row.error).toBe("failed");
    expect(JSON.parse(row.result)).not.toHaveProperty("messageId");
    expect((await recall()).map((m) => m.id)).toEqual([id]);
    expect((await view()).messages.map((m) => m.id)).toEqual([id]);
    expect(await calls()).toMatchObject([{ state: "confirmed" }]);
    await vi.waitFor(async () => {
      const stored = await events();
      expect(stored.filter((e) => ["assistant/message", "acceptance/result"].includes(e.type))).toEqual([]);
      expect(stored.filter((e) => e.type === "turn/end")).toMatchObject([
        { data: { jobId: id, status: "failed" } },
      ]);
    });
  },
);

it.each(["conversation read", "next model call"])(
  "repairs on %s after a projection outage and restart without duplicating usage",
  async (firstRead) => {
    const { id, memory, request, run, view, recall, restart, calls, events, job } = await fixture();
    const save = memory.memory.saveMessages;
    const outage = vi.fn();
    vi.spyOn(memory.memory, "saveMessages").mockImplementation(async (input) => {
      if (input.messages.some((message) => (message as { role: string }).role === "assistant")) {
        outage();
        throw new Error("memory unavailable");
      }
      await save(input);
    });
    const row = await run();
    expect(row.status, row.error).toBe("completed");
    await vi.waitFor(() => expect(outage).toHaveBeenCalled());
    await restart();
    expect((await recall()).map((m) => m.id)).toEqual([id]);
    const stored = await events();
    const ledger = await calls();
    expect(ledger).toMatchObject([{ state: "confirmed", input_tokens: 100000, output_tokens: 40000 }]);
    expect(stored.filter((e) => e.type === "turn/start")).toHaveLength(1);
    expect(stored.filter((e) => e.type === "user/message")).toHaveLength(1);
    expect(stored.filter((e) => e.type === "acceptance/result")).toHaveLength(1);
    expect(stored.filter((e) => e.type === "turn/end")).toMatchObject([
      { data: { jobId: id, status: "completed" } },
    ]);
    expect(stored.filter((e) => e.type === "assistant/message")).toMatchObject([
      { data: { jobId: id, messageId: id + "-answer", text: expect.stringContaining("模拟 AI") } },
    ]);
    if (firstRead === "next model call") {
      const next = await run(randomUUID());
      expect(next.status, next.error).toBe("completed");
      expect(request).toHaveBeenCalledTimes(2);
      const prompt = request.mock.calls[1]![0].messages;
      const previous = prompt.filter((part: { role: string }) => part.role === "assistant");
      expect(previous).toHaveLength(1);
      expect(JSON.stringify(previous)).toContain("模拟 AI");
      expect(await calls()).toEqual(ledger);
      expect(await job()).toEqual(row);
      return;
    }
    const recovered = await view();
    expect(recovered.messages).toMatchObject([
      { id, role: "user" },
      { id: id + "-answer", role: "assistant", text: expect.stringContaining("模拟 AI") },
    ]);
    expect((await view()).messages).toEqual(recovered.messages);
    expect(await job()).toEqual(row);
    expect(await events()).toEqual(stored);
    expect(await calls()).toEqual(ledger);
    expect(request).toHaveBeenCalledTimes(1);
  },
);

it("reconciles a lost memory acknowledgement without rewriting the saved answer", async () => {
  const { id, memory, request, run, view, restart, calls } = await fixture();
  const save = memory.memory.saveMessages;
  const acknowledgements = vi.fn();
  vi.spyOn(memory.memory, "saveMessages").mockImplementation(async (input) => {
    await save(input);
    if (input.messages.some((m) => (m as { id: string }).id === id + "-answer")) {
      acknowledgements();
      throw new Error("lost memory acknowledgement");
    }
  });
  const row = await run();
  expect(row.status, row.error).toBe("completed");
  await vi.waitFor(() => expect(acknowledgements).toHaveBeenCalled());
  await restart();
  expect(acknowledgements).toHaveBeenCalledTimes(1);
  expect((await view()).messages.map((message) => message.id)).toEqual([id, id + "-answer"]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(await calls()).toMatchObject([{ state: "confirmed" }]);
});

it("withholds an answer when the user is disabled in flight, even without document references", async () => {
  const { db, id, userId, request, run, recall, calls, events } = await fixture(true);
  const row = await run();
  expect(request).toHaveBeenCalledTimes(1);
  expect(
    (await db.selectFrom("users").select("status").where("id", "=", userId).executeTakeFirstOrThrow())
      .status,
  ).toBe("disabled");
  expect(["failed", "cancelled"]).toContain(row.status);
  expect(await calls()).toMatchObject([{ state: "confirmed", input_tokens: 100000, output_tokens: 40000 }]);
  expect(row.result).not.toContain("模拟 AI 的回答");
  expect(row.result).not.toContain("test reasoning");
  expect((await recall()).map((m) => m.id)).toEqual([id]);
  expect((await events()).filter((e) => e.type === "assistant/message")).toEqual([]);
  expect(await calls()).toMatchObject([{ state: "confirmed" }]);
});

it("rejects a missing factory or a forged wait without a fallback or model charge", async () => {
  const registry = createAssistantRegistry();
  const { id, run, view, request, calls } = await fixture(false, registry);
  expect((await run()).status).toBe("failed");
  expect((await view()).messages).toMatchObject([{ id, role: "user" }]);
  const execute = vi.fn(async () => ({ status: "waiting", reason: "approval" }) as const);
  const create = vi.fn(() => ({ execute, resume: execute }));
  const dispose = registry.register({
    descriptor: defaultAssistantRuntimeDescriptor,
    enabled: true,
    create,
  });
  const next = randomUUID();
  expect((await run(next)).status).toBe("failed");
  expect(create).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith(
    expect.objectContaining({ runId: next, modelId: grant("chat") }),
    expect.objectContaining({ publish: expect.any(Function), pause: expect.any(Function) }),
    expect.any(AbortSignal),
  );
  expect(request).not.toHaveBeenCalled();
  expect(await calls()).toEqual([]);
  dispose();
});

it("stops before reserving or sending when another worker takes the lease during model preparation", async () => {
  const { db, id, actor, session, memory, calls } = await fixture();
  const now = new Date().toISOString();
  const job = {
    id,
    session_id: session.id,
    model_id: grant("chat"),
    user_id: actor.id,
    status: "running",
    created_at: now,
    updated_at: now,
    lease: "first",
    lease_until: new Date(Date.now() + 60000).toISOString(),
    cancelled: 0,
    attempts: 1,
    result: "",
    error: "",
    input: "{}",
    digest: id,
  } satisfies Schema["ai_jobs"];
  await db.insertInto("ai_jobs").values(job).execute();
  const signal = new AbortController().signal;
  const fetcher = vi.fn(async () => {
    throw new Error("unexpected transport");
  });
  const attempt = createAttempt(db, job, { ...actor, admin: Number(actor.admin) }, signal);
  const host = createChatHost(
    db,
    {
      runId: id,
      sessionId: session.id,
      actorId: actor.id,
      modelId: grant("chat"),
      input: { text: "fixture", scope: "all", references: [], skillIds: [] },
    },
    attempt,
    memory,
    signal,
    fetcher,
  );
  const model = await host.model(async () => {
    await db.updateTable("ai_jobs").set({ lease: "second" }).where("id", "=", id).execute();
  });
  await expect(
    model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "fixture" }] }] }),
  ).rejects.toThrow("任务执行权已失效");
  const late = { phase: "answering", text: "late", sources: [], reasoning: "" } as const;
  await expect(host.publish({ ...late, sources: [] }, undefined, true)).rejects.toThrow("任务执行权已失效");
  await expect(host.touch()).rejects.toThrow("任务执行权已失效");
  expect(fetcher).not.toHaveBeenCalled();
  expect(await calls()).toEqual([]);
  expect(
    await db.selectFrom("ai_jobs").select(["lease", "result"]).where("id", "=", id).executeTakeFirst(),
  ).toEqual({ lease: "second", result: "" });
});

it("revalidates a document read dynamically just before committing the reviewed answer", async () => {
  const registry = createAssistantRegistry();
  const { id, db, actor, request, run, events, recall, calls } = await fixture(false, registry);
  const source = await createContent(db).create(
    { ...actor, admin: 1 },
    {
      kind: "document",
      format: "rich_text",
      title: "Late access change",
    },
  );
  const revoke = vi.fn(async () => {
    await db
      .updateTable("resources")
      .set({ deleted_at: new Date().toISOString() })
      .where("id", "=", source.id)
      .execute();
  });
  const dispose = registry.register({
    descriptor: defaultAssistantRuntimeDescriptor,
    enabled: true,
    create(turn) {
      return createAssistantRuntime(async (...args: Parameters<typeof turn>) => {
        const result = await turn(...args);
        if (result.status === "completed") await revoke();
        return result;
      });
    },
  });
  const row = await run(id, `请读取文档 ${source.id}`);
  expect(revoke).toHaveBeenCalledTimes(1);
  expect(
    await db.selectFrom("ai_task_resources").select("resource_id").where("job_id", "=", id).execute(),
  ).toEqual([{ resource_id: source.id }]);
  expect(row.status).toBe("failed");
  expect((await events()).filter((event) => event.type === "assistant/message")).toEqual([]);
  expect((await recall()).map((message) => message.id)).toEqual([id]);
  expect(request.mock.calls.length).toBeGreaterThan(1);
  expect(await calls()).toHaveLength(request.mock.calls.length);
  dispose();
});
