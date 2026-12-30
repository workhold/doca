import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { createUser } from "@core/modules/identity/passwords.js";
import { beginCall, settleCall, usageSummary } from "@core/modules/ai/usage.js";
import { databaseConfig } from "@db/connection.js";
import { createApp } from "@server/app/create-app.js";
import { completionResponse } from "./ai-mock.js";
import { openTestDatabase } from "./database.js";

it("serializes competing direct and gateway bindings across hosts and settles a pre-switch call once", async ({
  onTestFinished,
}) => {
  const dir = await mkdtemp(join(tmpdir(), "doca-hub-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  // The fixture maps :memory: to a private schema only for PostgreSQL runs.
  const left = await openTestDatabase({
    driver: "sqlite",
    path: process.env.DOCA_TEST_POSTGRES ? ":memory:" : join(dir, "hub.db"),
  });
  onTestFinished(() => left.destroy());
  const right = await openTestDatabase(databaseConfig(left));
  onTestFinished(() => right.destroy());
  const login = { login: "owner", password: randomUUID() };
  const actor = await createUser(
    left,
    { ...login, displayName: "Owner" },
    { bootstrap: true },
  );
  const directOrigin = "http://127.0.0.1:39137",
    gateway = "http://127.0.0.1:39138";
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", [directOrigin, gateway].join(","));
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });

  // Force both hosts past the revision check before either can commit.
  let ready!: () => void;
  const bothProbed = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const probes: string[] = [];
  const provider: typeof fetch = async (url, init) => {
    probes.push(String(url));
    if (probes.length === 2) ready();
    await bothProbed;
    const body = JSON.parse(String(init?.body));
    return completionResponse(
      {
        model: body.model,
        choices: [
          {
            index: 0,
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: randomUUID(),
                  type: "function",
                  function: { name: "doca_health", arguments: "{}" },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 12, completion_tokens: 3 },
      },
      body.stream,
    );
  };
  const host = "localhost:39135",
    origin = "http://" + host;
  let cookie = "";
  const start = async (db: typeof left, instanceId: string) => {
    const app = await createApp(db, {
      origin,
      instanceId,
      ai: { memory: { driver: "sqlite", url: ":memory:" }, fetch: provider },
    });
    onTestFinished(() => app.close());
    return (
      path: string,
      payload?: object,
      method: "GET" | "POST" | "PUT" = payload ? "POST" : "GET",
    ) =>
      app.inject({
        method,
        url: "/api/v1" + path,
        headers: { host, origin, cookie },
        ...(payload ? { payload } : {}),
      });
  };
  const a = await start(left, "left"),
    b = await start(right, "right");
  const auth = await a("/auth/login", login);
  expect(auth.statusCode).toBe(200);
  cookie = String(auth.headers["set-cookie"]).split(";")[0]!;
  const add = async (
    send: typeof a,
    source: "direct" | "gateway",
    inputRate: number,
  ) => {
    const credential = randomUUID();
    const connection = await send("/admin/ai/hub/unified/connections", {
      providerFamily: "compatible",
      source,
      ...(source === "gateway" ? { gatewayKind: "litellm" } : {}),
      protocol: "openai_compatible",
      origin: source === "gateway" ? gateway : directOrigin,
      basePath: "/v1",
      name: `Fixture ${source}`,
      credential,
    });
    expect(connection.statusCode, connection.body).toBe(200);
    expect(connection.body).not.toContain(credential);
    const res = await send(
      "/admin/ai/hub/unified/connections/" + connection.json().id + "/models",
      {
        upstreamModel: source,
        alias: source,
        capabilities: ["chat"],
        contextLimit: 8192,
        maxOutput: 2048,
        inputRate,
        outputRate: 1,
      },
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).not.toContain(credential);
    return { id: res.json().id as string, inputRate };
  };
  const x = await add(a, "direct", 2),
    y = await add(b, "gateway", 5);
  const bind = async (send: typeof a, model: typeof x, revision: number) => {
    const probe = await send(
      "/admin/ai/hub/unified/models/" + model.id + "/probe",
      {},
    );
    expect(probe.statusCode, probe.body).toBe(200);
    return send(
      "/admin/ai/hub/unified/slots/chat",
      { modelId: model.id, revision, confirmExternal: true },
      "PUT",
    );
  };
  const race = await Promise.all([bind(a, x, 0), bind(b, y, 0)]);
  expect(race.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  const [winner, other] =
    race[0].statusCode === 200 ? ([x, y] as const) : ([y, x] as const);
  expect(probes.sort()).toEqual(
    [directOrigin, gateway].map((url) => url + "/v1/chat/completions"),
  );
  expect((await bind(b, other, 0)).statusCode).toBe(409);
  const verify = async (model: typeof x, revision: number) => {
    for (const send of [a, b]) {
      const options = await send("/ai/options");
      expect(options.statusCode, options.body).toBe(200);
      expect(options.json().defaultModel).toBe(
        "hub:" + model.id + ":c:" + revision,
      );
    }
  };
  await verify(winner, 1);
  const initial = "hub:" + winner.id + ":c:1";
  const call = await beginCall(left, actor.id, initial, null, 100, 50);
  expect((await bind(b, other, 1)).statusCode).toBe(200);
  await verify(other, 2);

  // A duplicate settlement after a switch must preserve the original rate.
  await Promise.all(
    [left, right].map((db) =>
      settleCall(db, call.id, { input: 11, output: 2 }),
    ),
  );
  expect((await usageSummary(right, actor.id)).tokens.day?.total).toBe(
    11 * winner.inputRate + 2,
  );
  const events = await left
    .selectFrom("pending_integration_events")
    .select("payload")
    .where("type", "=", "ai.usage.recorded")
    .execute();
  expect(events.map((row) => JSON.parse(row.payload).callId)).toEqual([
    call.id,
  ]);

  // A -> B -> A must not make a stale session's old model ID usable again.
  expect((await bind(a, winner, 2)).statusCode).toBe(200);
  await verify(winner, 3);
  expect((await b("/ai/sessions", { modelId: initial })).statusCode).toBe(403);
  const current = "hub:" + winner.id + ":c:3";
  const session = await b("/ai/sessions", { modelId: current });
  expect(session.statusCode, session.body).toBe(200);
  expect(session.json().model_id).toBe(current);
  const updates = await right
    .selectFrom("security_audit")
    .select("details")
    .where("action", "=", "ai.hub_slot_updated")
    .execute();
  expect(updates.map((row) => JSON.parse(row.details).revision).sort()).toEqual(
    [1, 2, 3],
  );
});
