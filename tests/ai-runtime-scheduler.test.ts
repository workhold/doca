import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createUser } from "@core/modules/identity/passwords.js";
import { AppError } from "@core/shared/errors.js";
import { type DB, type Schema, createAISessionEventStore } from "@db/index.js";
import { databaseDriver, registerDriver } from "@db/transactions.js";
import { inheritDatabaseRuntimeScope } from "@db/runtime-scope.js";
import { createAssistantScheduler } from "@server/services/ai/runtime/scheduler.js";
import { openTestDatabase } from "./database.js";

type Options = Parameters<typeof createAssistantScheduler>[1];
const schedulers: ReturnType<typeof createAssistantScheduler>[] = [];
const checkpoint = JSON.stringify({ checkpoint: { modelId: "fixture", stage: "execute" } });
let db: DB, owner: string;

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  owner = (
    await createUser(
      db,
      {
        login: "scheduler",
        displayName: "Scheduler",
        password: randomUUID(),
      },
      { bootstrap: true },
    )
  ).id;
  // Drive the queue and heartbeats independently of wall-clock test duration.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
});

afterEach(async () => {
  await Promise.all(schedulers.splice(0).map((worker) => worker.close()));
  vi.useRealTimers();
  await db.destroy();
});

function worker(run: Options["run"], overrides: Partial<Options> = {}, database = db) {
  const scheduler = createAssistantScheduler(database, {
    run,
    nonRetryable: () => false,
    dispose: async () => {},
    ...overrides,
  });
  schedulers.push(scheduler);
  return scheduler;
}

async function session() {
  const now = new Date().toISOString();
  const id = randomUUID();
  await db
    .insertInto("ai_sessions")
    .values({
      id,
      user_id: owner,
      model_id: "fixture",
      title: "Test",
      revision: 1,
      resource_ids: "[]",
      archived: 0,
      created_at: now,
      updated_at: now,
    })
    .execute();
  return id;
}

async function queue(sessionId: string | null, patch: Partial<Schema["ai_jobs"]> = {}) {
  const now = new Date().toISOString();
  const id = randomUUID();
  await db
    .insertInto("ai_jobs")
    .values({
      id,
      user_id: owner,
      session_id: sessionId,
      model_id: sessionId ? "fixture" : null,
      status: "queued",
      input: "{}",
      result: "",
      digest: id,
      error: "",
      lease: null,
      lease_until: null,
      attempts: 0,
      cancelled: 0,
      created_at: now,
      updated_at: now,
      ...patch,
    })
    .execute();
  return id;
}

function read(id: string) {
  return db.selectFrom("ai_jobs").selectAll().where("id", "=", id).executeTakeFirstOrThrow();
}

function observe(plugin: Parameters<DB["withPlugin"]>[0]) {
  const observed = db.withPlugin(plugin);
  registerDriver(observed, databaseDriver(db));
  inheritDatabaseRuntimeScope(db, observed);
  return observed;
}

function untilAborted(signal: AbortSignal) {
  return new Promise<void>((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

it("serializes a session across hosts, bounds concurrent work and never claims MCP", async () => {
  const a = await session(),
    b = await session();
  const mcp = await queue(null);
  await queue(null, {
    status: "running",
    lease: "mcp",
    lease_until: new Date(Date.now() + 90_000).toISOString(),
  });
  const first = await queue(a);
  const next = await queue(a, { created_at: new Date(Date.now() + 1).toISOString() });
  // A backlog in the busy session must not fill the whole candidate window.
  await queue(a, { created_at: new Date(Date.now() + 2).toISOString() });
  const other = await queue(b, { created_at: new Date(Date.now() + 3).toISOString() });
  const calls: string[] = [];
  const start = () =>
    worker(
      async (job, signal) => {
        calls.push(job.id);
        await untilAborted(signal);
      },
      { maxConcurrentJobs: 1 },
    );
  const left = start(),
    right = start();
  await Promise.all([left.pump(), right.pump()]);
  await Promise.all([left.pump(), right.pump()]);
  expect(calls.sort()).toEqual([first, other].sort());
  for (const id of [next, mcp]) expect(await read(id)).toMatchObject({ status: "queued", attempts: 0 });
  await db.updateTable("ai_jobs").set({ cancelled: 1 }).where("id", "=", first).execute();
  left.cancel(first);
  right.cancel(first);
  await vi.waitFor(async () => expect((await read(first)).status).toBe("cancelled"));
  await vi.waitFor(async () => {
    await Promise.all([left.pump(), right.pump()]);
    expect(calls.at(-1)).toBe(next);
  });
  expect(calls).toHaveLength(3);
});

it("never dispatches an in-flight claim after shutdown and disposes exactly once", async () => {
  const id = await queue(await session());
  let blocked!: () => void, unblock!: () => void;
  const entered = new Promise<void>((resolve) => {
    blocked = resolve;
  });
  const release = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const observed = observe({
    transformQuery: ({ node }) => node,
    async transformResult({ result }) {
      if (result.rows.some((row) => row.id === id && row.status === "running")) {
        blocked();
        await release;
      }
      return result;
    },
  });
  const run = vi.fn(async () => {}),
    dispose = vi.fn(async () => {});
  const host = worker(run, { dispose }, observed);
  const pumping = host.pump();
  await entered;
  const closing = host.close();
  expect(dispose).not.toHaveBeenCalled();
  unblock();
  await Promise.all([pumping, closing, host.close()]);
  await host.pump();
  expect(run).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(await read(id)).toMatchObject({ status: "queued", attempts: 0, lease: null });
});

it("does not renew an expired lease or emit a terminal event for stale work", async () => {
  const sid = await session(),
    id = await queue(sid);
  let active!: AbortSignal;
  const host = worker(
    async (_, signal) => {
      active = signal;
      await untilAborted(signal);
    },
    { maxConcurrentJobs: 1 },
  );
  await host.pump();
  const before = await read(id);
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.waitFor(async () => expect((await read(id)).lease_until! > before.lease_until!).toBe(true));
  const expired = new Date(Date.now() - 1).toISOString();
  await db.updateTable("ai_jobs").set({ lease_until: expired }).where("id", "=", id).execute();
  // At capacity the polling timer cannot recover the expired job.
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.waitFor(() => expect(active.aborted).toBe(true));
  await host.close();
  expect(await read(id)).toMatchObject({ status: "running", lease_until: expired });
  expect(await createAISessionEventStore(db).read(sid)).toEqual([]);
});

it("revoking an account aborts a running turn on the next heartbeat", async () => {
  const id = await queue(await session());
  let active!: AbortSignal;
  const host = worker(async (_, signal) => {
    active = signal;
    await untilAborted(signal);
  });
  await host.pump();
  await db.updateTable("users").set({ status: "disabled" }).where("id", "=", owner).execute();
  await vi.advanceTimersByTimeAsync(10_000);
  await vi.waitFor(() => expect(active.aborted).toBe(true));
  await host.close();
  expect(await read(id)).toMatchObject({ status: "cancelled", lease: null });
});

it("a superseded executor cannot report failure against its replacement", async () => {
  const sid = await session(),
    id = await queue(sid);
  const host = worker(async (_, signal) => untilAborted(signal));
  await host.pump();
  await db.updateTable("ai_jobs").set({ lease: "replacement" }).where("id", "=", id).execute();
  await host.close();
  expect(await read(id)).toMatchObject({ status: "running", lease: "replacement" });
  expect(await createAISessionEventStore(db).read(sid)).toEqual([]);
});

it("recovers only eligible expired checkpoints and isolates malformed rows", async () => {
  const expired = {
    status: "running" as const,
    lease: randomUUID(),
    attempts: 1,
    lease_until: new Date(Date.now() - 1).toISOString(),
  };
  const bad = await queue(await session(), { ...expired, result: "{" });
  const capped = await queue(await session(), { ...expired, result: checkpoint, attempts: 4 });
  const cancelled = await queue(await session(), { ...expired, result: checkpoint, cancelled: 1 });
  const standalone = await queue(null, { ...expired, result: checkpoint });
  const recover = await queue(await session(), { ...expired, result: checkpoint });
  const started: string[] = [];
  const host = worker(async (job, signal) => {
    started.push(job.id);
    await untilAborted(signal);
  });
  await host.pump();
  expect(started).toEqual([recover]);
  for (const id of [bad, capped, cancelled, standalone])
    expect(await read(id)).toMatchObject({ status: "interrupted", lease: null });
  expect((await read(bad)).result).toBe("{");
  expect(await read(recover)).toMatchObject({ attempts: 2, status: "running" });
  await host.close();
  expect(await read(recover)).toMatchObject({ attempts: 1, status: "queued", lease: null });
});

it("moves only the winning recovery's reserved charges to pending", async () => {
  const now = new Date().toISOString();
  const expired = {
    status: "running" as const,
    attempts: 1,
    result: checkpoint,
    lease_until: new Date(Date.now() - 1).toISOString(),
  };
  const renewed = await queue(await session(), { ...expired, lease: "retained" });
  const lost = await queue(await session(), { ...expired, lease: "expired" });
  await db
    .insertInto("ai_calls")
    .values(
      [lost, renewed].map((jobId) => ({
        id: randomUUID(),
        user_id: owner,
        job_id: jobId,
        model_id: "fixture",
        model_snapshot: "{}",
        periods: "[]",
        state: "reserved",
        input_tokens: 0,
        output_tokens: 0,
        cached_tokens: 0,
        usage: "",
        created_at: now,
        updated_at: now,
      })),
    )
    .execute();
  const renewedUntil = new Date(Date.now() + 60_000).toISOString();
  let refreshed = false;
  const observed = observe({
    transformQuery: ({ node }) => node,
    async transformResult({ result }) {
      if (!refreshed && result.rows.some((row) => row.id === renewed)) {
        refreshed = true;
        await db
          .updateTable("ai_jobs")
          .set({ lease_until: renewedUntil })
          .where("id", "=", renewed)
          .execute();
      }
      return result;
    },
  });
  const run = vi.fn<Options["run"]>(async (_, signal) => untilAborted(signal));
  const host = worker(run, {}, observed);
  await host.pump();
  expect(run.mock.calls.map(([job]) => job.id)).toEqual([lost]);
  expect(await read(renewed)).toMatchObject({
    status: "running",
    lease: "retained",
    lease_until: renewedUntil,
  });
  expect(await db.selectFrom("ai_calls").select(["job_id", "state"]).execute()).toEqual(
    expect.arrayContaining([
      { job_id: lost, state: "pending" },
      { job_id: renewed, state: "reserved" },
    ]),
  );
});

it("recovers a failed terminal event insert without replaying a failed run", async () => {
  const sid = await session(),
    id = await queue(sid);
  let inserts = 0;
  const observed = observe({
    transformQuery({ node }) {
      if (
        node.kind === "InsertQueryNode" &&
        JSON.stringify(node).includes('"name":"ai_session_events"') &&
        ++inserts === 2
      )
        throw new Error("terminal insert interrupted");
      return node;
    },
    transformResult: async ({ result }) => result,
  });
  const run = vi.fn(async () => {
    throw new Error("model failed");
  });
  const host = worker(run, {}, observed);
  await host.pump();
  await vi.waitFor(() => expect(inserts).toBeGreaterThanOrEqual(2));
  await host.pump();
  await host.close();
  expect(run).toHaveBeenCalledTimes(1);
  expect(await read(id)).toMatchObject({ status: "failed", attempts: 1, lease: null });
  expect((await createAISessionEventStore(db).read(sid)).map((event) => event.type)).toEqual([
    "assistant/attempt",
    "turn/end",
  ]);
});

it("retries only transient checkpointed failures within the original attempt budget", async () => {
  const retry = await queue(await session(), { result: checkpoint });
  const permanent = await queue(await session(), { result: checkpoint });
  const capped = await queue(await session(), { result: checkpoint, attempts: 3 });
  const fresh = await queue(await session());
  const blocked = new AppError(504, "模型连接超时");
  const host = worker(
    async (job) => {
      throw job.id === permanent ? blocked : new AppError(504, "模型连接超时");
    },
    { nonRetryable: (error) => error === blocked },
  );
  await host.pump();
  await vi.waitFor(async () => {
    expect(await read(retry)).toMatchObject({ status: "queued", attempts: 1 });
    for (const id of [permanent, capped, fresh]) expect((await read(id)).status).toBe("failed");
  });
  await host.close();
  const events = createAISessionEventStore(db);
  expect((await events.read((await read(retry)).session_id!)).map((event) => event.type)).toEqual([
    "assistant/attempt",
  ]);
  expect((await events.read((await read(capped)).session_id!)).map((event) => event.type)).toEqual([
    "assistant/attempt",
    "turn/end",
  ]);
});
