import { randomUUID } from "node:crypto";
import { it, expect, vi } from "vitest";
import { createHubCutover } from "./fixtures/hub-cutover.js";

type TestApp = Awaited<ReturnType<typeof createHubCutover>>;
const operation = (app: TestApp, id: string) =>
  app.db
    .selectFrom("ai_hub_embedding_rebuilds")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
const binding = (app: TestApp) =>
  app.db
    .selectFrom("ai_hub_slots")
    .select(["model_id", "hub_model_id", "revision"])
    .where("slot", "=", "embedding")
    .executeTakeFirstOrThrow()
    .then((row) => ({ model_id: row.hub_model_id ?? row.model_id, revision: row.revision }));

async function start(app: TestApp) {
  const model = await app.add("next");
  const reply = await app.host.bind(model);
  expect(reply.statusCode, reply.body).toBe(202);
  expect(reply.json()).toMatchObject({
    operationId: expect.any(String),
    status: "queued",
  });
  return { id: reply.json().operationId as string, model };
}

async function until(app: TestApp, id: string, status: string) {
  await vi.waitFor(
    async () => {
      await app.host.service.drain();
      const row = await operation(app, id);
      expect(row.status, row.last_error ?? undefined).toBe(status);
    },
    { timeout: 5000, interval: 25 },
  );
  return operation(app, id);
}

async function expire(app: TestApp, id: string) {
  const expired = new Date(0).toISOString();
  await app.db
    .updateTable("ai_hub_embedding_rebuilds")
    .set({ lease_until: expired })
    .where("id", "=", id)
    .execute();
  await app.db
    .updateTable("projection_jobs")
    .set({ lease_until: expired, available_at: expired })
    .where("id", "=", "embedding-rebuild:" + id)
    .execute();
}

it.for(["building", "swapping"])(
  "recovers an expired %s lease without replaying intent",
  { timeout: 12_000 },
  async (status, { onTestFinished }) => {
    const app = await createHubCutover();
    onTestFinished(app.close);
    const { id } = await start(app);
    await app.host.stop();
    const op = await operation(app, id);
    expect(op.status).toBe("queued");
    const active = app.mock.indexes.get(op.active_index);
    expect(active?.size).toBe(1);
    // Simulate the last durable state of a crashed worker. There is no
    // terminal swap task, so only a pre-intent stage can safely be removed.
    app.mock.indexes.set(op.staging_index, new Map());
    await app.db
      .updateTable("ai_hub_embedding_rebuilds")
      .set({
        status,
        lease_token: randomUUID(),
        validation_json: JSON.stringify({ created: true }),
      })
      .where("id", "=", id)
      .execute();
    await app.db
      .updateTable("projection_jobs")
      .set({ status: "leased", lease_token: randomUUID() })
      .where("id", "=", "embedding-rebuild:" + id)
      .execute();
    await expire(app, id);
    await app.restart();
    const pending = status === "swapping";
    const result = await until(app, id, pending ? "ambiguous" : "failed");
    expect(result.active_key).toBe(pending ? "system" : null);
    expect(app.mock.indexes.has(op.staging_index)).toBe(pending);
    expect(app.mock.indexes.get(op.active_index)).toBe(active);
    expect(app.swaps).toEqual([]);
    expect(await binding(app)).toEqual({ model_id: app.oldId, revision: 1 });
  },
);

it.for(["response", "poll"])(
  "loses the swap %s, fences semantic reads and recovers once after restart",
  { timeout: 15_000 },
  async (loss, { onTestFinished }) => {
    const app = await createHubCutover();
    onTestFinished(app.close);
    let receipt: number | undefined;
    let persisted: number | null | undefined;
    let missing = true;
    app.hooks.meili = async (url, _init, next) => {
      if (url.pathname === "/swap-indexes") {
        const response = await next();
        receipt = (await response.clone().json()).taskUid;
        if (loss === "response") throw new Error("Lost swap acknowledgment");
        return response;
      }
      if (
        missing &&
        receipt !== undefined &&
        url.pathname.startsWith("/tasks")
      ) {
        persisted = (
          await app.db
            .selectFrom("ai_hub_embedding_rebuilds")
            .select("swap_task_uid")
            .executeTakeFirstOrThrow()
        ).swap_task_uid;
        return new Response("Task state temporarily unavailable", {
          status: 503,
        });
      }
      return next();
    };
    const { id, model } = await start(app);
    const row = await until(app, id, "ambiguous");
    expect(receipt).toBeDefined();
    // PostgreSQL returns bigint as a decimal string, SQLite as a number.
    if (loss === "poll") {
      expect(String(row.swap_task_uid)).toBe(String(receipt));
      expect(String(persisted)).toBe(String(receipt));
    } else expect(row.swap_task_uid).toBeNull();
    expect(await binding(app)).toEqual({ model_id: app.oldId, revision: 1 });
    expect(app.swaps).toHaveLength(1);
    const [alias, stage] = app.swaps[0]!;
    expect(row).toMatchObject({ active_index: alias, staging_index: stage });
    const active = app.mock.indexes.get(alias!)!;
    const previous = app.mock.indexes.get(stage!)!;
    expect(active.size).toBe(1);
    expect(previous.size).toBe(1);
    await app.restart();
    await expire(app, id);
    await app.host.service.drain();
    const query = { q: "Automobile", mode: "keyword" as const };
    expect(await app.host.service.search(app.actor, query)).toMatchObject({
      engine: "database",
      items: [{ id: "car" }],
    });
    await expect(
      app.host.service.search(app.actor, { ...query, mode: "ai" }),
    ).rejects.toMatchObject({ status: 503 });
    expect(app.mock.indexes.get(alias!)).toBe(active);
    expect(app.mock.indexes.get(stage!)).toBe(previous);
    expect((await operation(app, id)).status).not.toBe("completed");
    missing = false;
    await expire(app, id);
    expect(await until(app, id, "completed")).toMatchObject({
      swap_confirmed: 1,
      retained_index: stage,
    });
    expect(app.swaps).toHaveLength(1);
    expect(app.mock.indexes.get(alias!)).toBe(active);
    expect(app.mock.indexes.get(stage!)).toBe(previous);
    expect(await binding(app)).toEqual({ model_id: model, revision: 2 });
  },
);

it("keeps the old selection after the exact swap task reports a terminal failure", async ({
  onTestFinished,
}) => {
  const app = await createHubCutover();
  onTestFinished(app.close);
  const uid = 999999;
  let pairs: unknown;
  app.hooks.meili = async (url, init, next) => {
    if (url.pathname === "/swap-indexes") {
      pairs = JSON.parse(String(init.body));
      return Response.json({ taskUid: uid }, { status: 202 });
    }
    if (url.pathname === "/tasks/" + uid)
      return Response.json({
        uid,
        status: "failed",
        type: "indexSwap",
        details: { swaps: pairs },
        error: { code: "rejected" },
      });
    return next();
  };
  const { id } = await start(app);
  const failed = await until(app, id, "failed");
  expect(String(failed.swap_task_uid)).toBe(String(uid));
  expect(failed.swap_confirmed).toBe(0);
  expect(app.swaps).toHaveLength(1);
  expect(await binding(app)).toEqual({ model_id: app.oldId, revision: 1 });
  expect(
    await app.host.service.search(app.actor, { q: "Automobile", mode: "ai" }),
  ).toMatchObject({ engine: "meilisearch", items: [{ id: "car" }] });
}, 12_000);

it("rejects an equal-count candidate when a chunk fingerprint is wrong before swap", async ({
  onTestFinished,
}) => {
  const app = await createHubCutover();
  onTestFinished(app.close);
  let corrupted = false;
  app.hooks.meili = async (url, _init, next) => {
    const response = await next();
    if (url.searchParams.get("retrieveVectors") !== "true") return response;
    const page = await response.json();
    page.results[0].vector_fingerprint = "v3:" + "0".repeat(64);
    corrupted = true;
    return Response.json(page);
  };
  const { id } = await start(app);
  expect(await until(app, id, "failed")).toMatchObject({
    swap_confirmed: 0,
    swap_task_uid: null,
  });
  expect(corrupted).toBe(true);
  expect(app.swaps).toEqual([]);
  expect(await binding(app)).toEqual({ model_id: app.oldId, revision: 1 });
}, 12_000);

it("cancels a running candidate call before publication without changing receipts", async ({
  onTestFinished,
}) => {
  const app = await createHubCutover();
  onTestFinished(app.close);
  const receipts = () =>
    app.db
      .selectFrom("knowledge_chunks")
      .select(["id", "vector_fingerprint", "vector_synced_at"])
      .execute();
  const before = await receipts();
  let blocked = false;
  let release!: () => void;
  const latch = new Promise<void>((resolve) => (release = resolve));
  app.hooks.embed = async (model, input) => {
    if (model === "next" && input.some((s) => s.includes("Automobile"))) {
      blocked = true;
      await latch;
    }
  };
  const { id } = await start(app);
  try {
    await app.host.service.drain();
    await vi.waitFor(() => expect(blocked).toBe(true), { timeout: 3000 });
    const cancel = await app.host.cancel(id);
    expect(cancel.statusCode, cancel.body).toBeLessThan(300);
  } finally {
    release();
  }
  await until(app, id, "cancelled");
  expect(app.swaps).toHaveLength(0);
  expect(await binding(app)).toEqual({ model_id: app.oldId, revision: 1 });
  expect(await receipts()).toEqual(before);
}, 12_000);

it.for(["cancel", "collision"])(
  "never deletes an unowned physical index on %s",
  async (reason, { onTestFinished }) => {
    const app = await createHubCutover();
    onTestFinished(app.close);
    const { id } = await start(app);
    const op = await operation(app, id);
    const existing = new Map();
    app.mock.indexes.set(op.staging_index, existing);
    if (reason === "cancel")
      expect((await app.host.cancel(id)).statusCode).toBe(200);
    await until(app, id, reason === "cancel" ? "cancelled" : "failed");
    expect(app.mock.indexes.get(op.staging_index)).toBe(existing);
    expect(app.swaps).toEqual([]);
  },
);

it("reconciles an acknowledged cleanup after the old UID disappeared before the database transaction", async ({
  onTestFinished,
}) => {
  const app = await createHubCutover();
  onTestFinished(app.close);
  const { id } = await start(app);
  const row = await until(app, id, "completed");
  expect(app.mock.indexes.delete(row.retained_index!)).toBe(true);
  const cleanup = await app.host.cleanup(id);
  expect(cleanup.statusCode, cleanup.body).toBe(200);
  expect((await operation(app, id)).retained_index).toBeNull();
  expect(app.mock.indexes.has(row.active_index)).toBe(true);
});
