import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createApp } from "@server/app/create-app.js";
import { aiDefaults, saveAIConfig } from "@core/modules/ai/config.js";
import { createUser } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { completionResponse } from "./ai-mock.js";
import { openTestDatabase } from "./database.js";

it("exposes retrieval tools to the chat model only when enabled and bounds outline reads to the selected document", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const origin = "http://localhost:39135";
  const login = { login: "reader", password: "{{SECRET_n5liqdgs}}" };
  const actor = {
    ...(await createUser(
      db,
      { ...login, displayName: "Reader" },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const create = (title: string) =>
    createContent(db).create(actor, {
      kind: "document",
      format: "markdown",
      title,
      markdown: "# " + title + "\n\nContent",
    });
  const selected = await create("ChosenSection");
  const outside = await create("PrivateExcludedSection");
  await saveAIConfig(
    db,
    {
      ...aiDefaults,
      defaultModel: "test",
      vendors: [
        {
          id: "vendor",
          name: "Isolated",
          provider: "compatible",
          baseUrl: "https://model.example.test/v1",
          apiKey: "{{SECRET_hjqram9n}}",
          enabled: true,
        },
      ],
      models: [
        {
          id: "test",
          vendorId: "vendor",
          model: "test",
          alias: "Tester",
          enabled: true,
          maxInput: 128000,
          maxOutput: 1000,
          tools: true,
        },
      ],
    },
    0,
  );
  const catalogs: string[][] = [];
  const outputs: string[] = [];
  const requests: string[] = [];
  const provider: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const names = body.tools?.map(
      (t: { function: { name: string } }) => t.function.name,
    );
    const last = body.messages.at(-1);
    if (names?.length) catalogs.push(names);
    if (last.role === "tool") outputs.push(last.content);
    const resourceId = names?.includes("document_outline") && requests.shift();
    const message = resourceId
      ? {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: randomUUID(),
              type: "function",
              function: {
                name: "document_outline",
                arguments: JSON.stringify({ resourceId }),
              },
            },
          ],
        }
      : { role: "assistant", content: "Done." };
    return completionResponse(
      {
        id: randomUUID(),
        object: "chat.completion",
        created: 1,
        model: "test",
        choices: [
          {
            index: 0,
            message,
            finish_reason: resourceId ? "tool_calls" : "stop",
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      },
      !!body.stream,
    );
  };
  const app = await createApp(db, {
    origin,
    ai: { memory: { driver: "sqlite", url: ":memory:" }, fetch: provider },
  });
  let cookie = "";
  const post = async (
    path: string,
    payload: object,
    method: "POST" | "PUT" = "POST",
  ) =>
    app.inject({
      method,
      url: "/api/v1" + path,
      headers: { host: "localhost:39135", origin, cookie },
      payload,
    });
  async function send() {
    const sid = (
      await post("/ai/sessions", {
        modelId: "test",
        resourceIds: [selected.id],
      })
    ).json().id;
    const id = randomUUID();
    const sent = await post(`/ai/sessions/${sid}/messages`, {
      id,
      modelId: "test",
      text: "查看所选文档的大纲",
      scope: "document",
      references: [{ resourceId: selected.id }],
      skillIds: [],
    });
    expect(sent.statusCode, sent.body).toBe(200);
    await vi.waitFor(
      async () => {
        const row = await db
          .selectFrom("ai_jobs")
          .select(["status", "error"])
          .where("id", "=", id)
          .executeTakeFirst();
        expect(row?.status, row?.error ?? undefined).toBe("completed");
      },
      { timeout: 10000 },
    );
  }
  try {
    cookie = String(
      (await post("/auth/login", login)).headers["set-cookie"],
    ).split(";")[0]!;
    await send();
    expect(catalogs.flat()).toContain("knowledge_search");
    expect(catalogs.flat()).not.toContain("rag_retrieve");
    expect(catalogs.flat()).not.toContain("document_outline");
    catalogs.length = 0;
    expect(
      (await post("/admin/search/rag", { enabled: true }, "PUT")).statusCode,
    ).toBe(200);
    requests.push(selected.id, outside.id);
    await send();
    expect(catalogs[0]).toEqual(
      expect.arrayContaining(["rag_retrieve", "document_outline"]),
    );
    expect(outputs).toHaveLength(2);
    expect(outputs[0]).toContain("ChosenSection");
    expect(outputs[0]).not.toContain("operations");
    expect(outputs[1]).not.toContain("PrivateExcludedSection");
    expect(outputs[1]).toMatch(/授权范围|denied|forbidden|scope/i);
  } finally {
    await app.close();
    await db.destroy();
  }
}, 30_000);
