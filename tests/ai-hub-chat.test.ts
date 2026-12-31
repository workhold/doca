import { randomUUID } from "node:crypto";
import { it, expect, vi } from "vitest";
import { createApp } from "@server/app/create-app.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { openTestDatabase } from "./database.js";
import { completionResponse } from "./ai-mock.js";

it("runs a member's tool-enabled chat using the Hub assignment from Web options and rejects its ID after revocation", async ({
  onTestFinished,
}) => {
  const host = "localhost:39135",
    origin = "http://" + host;
  const upstream = "https://127.0.0.1:39136",
    secret = randomUUID();
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", upstream);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  onTestFinished(() => db.destroy());
  const ownerLogin = { login: "owner", password: randomUUID() };
  const memberLogin = { login: "reader", password: randomUUID() };
  const owner = {
    ...(await createUser(
      db,
      { ...ownerLogin, displayName: "Owner" },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const member = {
    ...(await createUser(
      db,
      { ...memberLogin, displayName: "Reader" },
      { actor: owner },
    )),
    admin: 0,
  };
  await createContent(db).create(member, {
    kind: "document",
    format: "markdown",
    title: "Orchid notes",
    markdown: "# Orchid notes\n\nOrchid flowers.",
  });
  const sent: Array<{
      url: string;
      model: string;
      authenticated: boolean;
      tools: string[];
    }> = [],
    results: string[] = [];
  const provider: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    const tools: string[] =
      body.tools?.map((t: { function: { name: string } }) => t.function.name) ??
      [];
    const probe = tools.includes("doca_health");
    if (!probe) {
      const authenticated =
        new Headers(init?.headers).get("authorization") === "Bearer " + secret;
      sent.push({ url: String(url), model: body.model, authenticated, tools });
      if (body.messages.at(-1).role === "tool")
        results.push(body.messages.at(-1).content);
    }
    const tool = probe
      ? "doca_health"
      : sent.length === 1
        ? "knowledge_search"
        : null;
    const message = tool
      ? {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: randomUUID(),
              type: "function",
              function: {
                name: tool,
                arguments: probe
                  ? "{}"
                  : JSON.stringify({ query: "Orchid", mode: "keyword" }),
              },
            },
          ],
        }
      : { role: "assistant", content: "Found Orchid notes." };
    return completionResponse(
      {
        id: randomUUID(),
        object: "chat.completion",
        created: 1,
        model: body.model,
        choices: [
          { index: 0, finish_reason: tool ? "tool_calls" : "stop", message },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      },
      body.stream,
    );
  };
  const app = await createApp(db, {
    origin,
    ai: { memory: { driver: "sqlite", url: ":memory:" }, fetch: provider },
  });
  onTestFinished(() => app.close());
  const call = async (
    cookie: string,
    path: string,
    payload?: object,
    method: "GET" | "POST" | "PUT" | "PATCH" = payload ? "POST" : "GET",
  ) => {
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: { origin, host, cookie },
      ...(payload ? { payload } : {}),
    });
    expect(res.body).not.toContain(secret);
    return res;
  };
  const login = async (input: typeof ownerLogin) =>
    String((await call("", "/auth/login", input)).headers["set-cookie"]).split(
      ";",
    )[0]!;
  const admin = await login(ownerLogin),
    user = await login(memberLogin);
  for (const operation of ["", "/diagnostics"]) {
    expect((await call(user, "/admin/ai/hub" + operation)).statusCode).toBe(
      403,
    );
  }
  expect((await call(user, "/admin/ai/hub/probe", {})).statusCode).toBe(403);
  const connection = await call(admin, "/admin/ai/hub/unified/connections", {
    source: "direct",
    providerFamily: "compatible",
    protocol: "openai_compatible",
    origin: upstream,
    basePath: "/api/v1",
    name: "Hub test connection",
    credential: secret,
  });
  expect(connection.statusCode, connection.body).toBe(200);
  const model = await call(
    admin,
    "/admin/ai/hub/unified/connections/" + connection.json().id + "/models",
    {
      upstreamModel: "demo",
      alias: "Hub Chat",
      capabilities: ["chat"],
      contextLimit: 128000,
      maxOutput: 2048,
      inputRate: 2,
      outputRate: 3,
    },
  );
  expect(model.statusCode, model.body).toBe(200);
  const id = model.json().id;
  const resource = "/admin/ai/hub/unified/models/" + id;
  expect(
    (await call(user, resource + "/probe", { slot: "chat", revision: 1 }))
      .statusCode,
  ).toBe(403);
  expect(
    (
      await call(
        user,
        resource,
        { capabilities: ["vision"], revision: 1 },
        "PATCH",
      )
    ).statusCode,
  ).toBe(403);
  expect(sent).toHaveLength(0);
  const probe = await call(
    admin,
    "/admin/ai/hub/unified/models/" + id + "/probe",
    {},
  );
  expect(probe.statusCode, probe.body).toBe(200);
  const assign = async (modelId: string | null, revision: number) => {
    const res = await call(
      admin,
      "/admin/ai/hub/unified/slots/chat",
      { modelId, revision, confirmExternal: true },
      "PUT",
    );
    expect(res.statusCode, res.body).toBe(200);
  };
  await assign(id, 0);
  const options = await call(user, "/ai/options");
  expect(options.statusCode, options.body).toBe(200);
  expect(options.body).not.toContain(upstream);
  const { defaultModel: modelId, models } = options.json();
  expect(modelId).toBe("hub:" + id + ":c:1");
  expect(models).toMatchObject([
    { id: modelId, name: "Hub Chat", inputRate: 2, outputRate: 3 },
  ]);
  const session = await call(user, "/ai/sessions", { modelId });
  expect(session.statusCode, session.body).toBe(200);
  const path = "/ai/sessions/" + session.json().id;
  const send = (job: string) =>
    call(user, path + "/messages", {
      id: job,
      modelId,
      text: "Search for Orchid",
      scope: "all",
      references: [],
      skillIds: [],
    });
  const job = randomUUID(),
    response = await send(job);
  expect(response.statusCode, response.body).toBe(200);
  await vi.waitFor(
    async () => {
      const row = await db
        .selectFrom("ai_jobs")
        .select(["status", "error"])
        .where("id", "=", job)
        .executeTakeFirstOrThrow();
      expect(row.status, row.error ?? undefined).toBe("completed");
    },
    { timeout: 10000 },
  );
  expect(sent).toHaveLength(2);
  expect(sent[0]?.tools).toContain("knowledge_search");
  expect(results[0]).toContain("Orchid notes");
  for (const attempt of sent)
    expect(attempt).toMatchObject({
      model: "demo",
      url: upstream + "/api/v1/chat/completions",
      authenticated: true,
    });
  const history = await call(user, path);
  expect(history.body).toContain("Found Orchid notes.");
  await assign(null, 1);
  expect((await call(user, "/ai/options")).json().models).toEqual([]);
  expect((await send(randomUUID())).statusCode).toBe(403);
  expect(sent).toHaveLength(2);
  const ledger = await db
    .selectFrom("ai_calls")
    .selectAll()
    .where("job_id", "=", job)
    .execute();
  expect(ledger).toHaveLength(2);
  expect(JSON.stringify(ledger)).not.toContain(secret);
  for (const row of ledger) {
    expect(row).toMatchObject({
      user_id: member.id,
      model_id: modelId,
      state: "confirmed",
      input_tokens: 100,
      output_tokens: 20,
    });
    expect(JSON.parse(row.model_snapshot)).toMatchObject({
      id: modelId,
      model: "demo",
      callKind: "chat",
      usageRates: { input: 2, output: 3 },
    });
    expect(JSON.parse(row.usage)).toMatchObject({
      known: true,
      providerMetrics: { input: 100, output: 20 },
      metrics: { input: 200, output: 60, total: 260 },
    });
  }
});
