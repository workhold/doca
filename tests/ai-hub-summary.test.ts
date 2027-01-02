import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { aiDefaults, aiUser } from "@core/modules/ai/config.js";
import { addHubEntry, createHubEntry } from "@core/modules/ai/hub.js";
import { usageSummary } from "@core/modules/ai/usage.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { createContent } from "@core/workflows/resources.js";
import { createApp } from "@server/app/create-app.js";
import { searchSummaries } from "@server/services/search/search-summary.js";
import { completionResponse } from "./ai-mock.js";
import { openTestDatabase } from "./database.js";
import { createChunkMeili } from "./fixtures/chunk-meili.js";

it("routes metered /rag/query from summary to Hub chat only without changing local excerpts or permissions", async ({
  onTestFinished,
}) => {
  const host = "localhost:39135",
    origin = "http://" + host;
  const upstream = "https://model.invalid";
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", upstream);
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  onTestFinished(() => db.destroy());
  const login = { login: "owner", password: randomUUID() };
  const actor = {
    ...(await createUser(
      db,
      { ...login, displayName: "Owner" },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const doc = await createContent(db).create(actor, {
    kind: "document",
    format: "markdown",
    title: "Garden",
    markdown: "# Garden\n\nOrchid.",
  });

  await db
    .insertInto("account_settings")
    .values({
      id: "ai",
      revision: 1,
      config: JSON.stringify({
        ...aiDefaults,
        defaultModel: "site",
        vendors: [
          {
            id: "legacy",
            name: "Legacy",
            provider: "compatible",
            apiKey: randomUUID(),
            enabled: true,
            baseUrl: upstream + "/v1",
          },
        ],
        models: ["site", "member"].map((id) => ({
          id,
          alias: id,
          model: id,
          vendorId: "legacy",
          tools: true,
          enabled: true,
          maxInput: 32000,
          maxOutput: 2048,
        })),
      }),
    })
    .execute();
  await aiUser(db, actor.id);
  const prefer = (id: string | null) =>
    db
      .updateTable("ai_users")
      .set({ default_model: id })
      .where("user_id", "=", actor.id)
      .execute();
  await prefer("member");
  const bind = async (slot: "search_summary" | "chat", name: string) => {
    const target = await addHubEntry(
      db,
      actor.id,
      createHubEntry.parse({
        source: "direct",
        provider: "compatible",
        origin: upstream,
        basePath: "/api/v1",
        capabilities: [slot],
        model: name,
        alias: name,
        apiKey: randomUUID(),
        inputRate: 2,
        maxOutput: 2048,
      }),
    );
    await db
      .insertInto("ai_hub_slots")
      .values({
        slot,
        model_id: target.id,
        revision: 1,
        updated_at: new Date().toISOString(),
      })
      .execute();
    return target.id;
  };
  const unbind = (slot: string) =>
    db
      .updateTable("ai_hub_slots")
      .set({ model_id: null, revision: 2 })
      .where("slot", "=", slot)
      .execute();
  const chatId = await bind("chat", "assistant");
  const summaryId = await bind("search_summary", "summarizer");
  const sent: string[] = [];
  const provider: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    sent.push(body.model);
    const content = JSON.stringify({
      claims: [{ text: "An orchid.", citations: [1] }],
    });
    return completionResponse(
      {
        id: "answer",
        model: body.model,
        created: 1,
        choices: [
          {
            index: 0,
            finish_reason: "stop",
            message: { role: "assistant", content },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
      },
      body.stream,
    );
  };
  const app = await createApp(db, {
    origin,
    ai: { memory: { driver: "sqlite", url: ":memory:" }, fetch: provider },
    search: {
      allowedOrigins: ["http://127.0.0.1:7700"],
      fetch: createChunkMeili().fetch,
    },
  });
  onTestFinished(() => app.close());
  let cookie = "";
  const send = (
    path: string,
    payload: object,
    method: "POST" | "PUT" = "POST",
  ) =>
    app.inject({
      method,
      url: "/api/v1" + path,
      headers: { host, origin, cookie },
      payload,
    });
  cookie = String(
    (await send("/auth/login", login)).headers["set-cookie"],
  ).split(";")[0]!;
  expect(
    (
      await send(
        "/admin/search",
        {
          enabled: true,
          endpoint: "http://127.0.0.1:7700",
          indexName: "hub_summary",
          imageRecognitionEnabled: false,
          reconcileIntervalHours: 6,
        },
        "PUT",
      )
    ).statusCode,
  ).toBe(200);
  await vi.waitFor(
    async () => {
      const settings = await db
        .selectFrom("search_settings")
        .select("chunk_index_version")
        .executeTakeFirstOrThrow();
      expect(settings.chunk_index_version).toBe("v2-keyword");
    },
    { timeout: 10000 },
  );
  expect(
    (await send("/admin/search/rag/query", { enabled: true }, "PUT"))
      .statusCode,
  ).toBe(200);
  const query = () =>
    send("/rag/query", { query: "Orchid", documentIds: [doc.id], fileIds: [] });
  const ask = async (model: string, id: string) => {
    const response = await query();
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("An orchid. [1]");
    expect(sent.at(-1)).toBe(model);
    const row = await db
      .selectFrom("ai_calls")
      .selectAll()
      .where("model_id", "=", id)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      state: "confirmed",
      user_id: actor.id,
      input_tokens: 10,
      output_tokens: 3,
    });
  };
  const [local] = await searchSummaries(db, actor, [doc], "Orchid");
  expect(local?.summary).toContain("Orchid");
  const policies = pluginServices(db).policies;
  policies.set("deny", {
    id: "deny",
    async check({ action }) {
      if (action === "rag.query") fail(403, "Denied");
    },
  });
  expect((await query()).statusCode).toBe(403);
  policies.set("deny", {
    id: "deny",
    async check({ action }) {
      if (action === "ai.call") fail(403, "Denied");
    },
  });
  expect((await query()).body).toContain("rag_query_failed");
  expect(sent).toEqual([]);
  expect(await db.selectFrom("ai_calls").selectAll().execute()).toEqual([]);
  policies.delete("deny");

  await ask("summarizer", "hub:" + summaryId + ":s:1");
  await unbind("search_summary");
  await ask("assistant", "hub:" + chatId + ":c:1");
  await unbind("chat");
  for (const preference of ["member", null]) {
    await prefer(preference);
    const response = await query();
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("rag_query_failed");
    expect(
      await db.selectFrom("ai_calls").select("model_id").execute(),
    ).toHaveLength(2);
  }
  expect(sent).toEqual(["summarizer", "assistant"]);
  expect((await usageSummary(db, actor.id)).tokens.day?.total).toBe(46);
}, 30000);
