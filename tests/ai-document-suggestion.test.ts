import { seedHubRuntime, grant } from "./fixtures/hub-runtime.js";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createTableBlock, tableCellAt } from "@smartdoca/slate/headless";
import { aiDefaults } from "@core/modules/ai/config.js";
import {
  createDocuments,
  restoreDocument,
} from "@core/modules/collaboration/documents.js";
import {
  combineRichAnchors,
  encodeRichAnchorPart,
} from "@core/modules/documents/codecs/rich-anchor.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { createContent } from "@core/workflows/resources.js";
import type { DB } from "@db/index.js";
import { createApp } from "@server/app/create-app.js";
import { suggestDocumentText } from "@server/services/ai/document-suggestion.js";
import { mockAI } from "./ai-mock.js";
import { openTestDatabase } from "./database.js";

const origin = "http://localhost:39135";
const password = randomUUID();
let db: DB;
let app: Awaited<ReturnType<typeof createApp>>;
let owner: Actor;
let resourceId: string;
let epochId: string;
let cookie: string;
let beforeReply: (() => Promise<void>) | undefined;
let calls: { messages: unknown[]; tools?: unknown[] }[];

function post(path: string, payload: Record<string, unknown>, token = cookie) {
  return app.inject({
    method: "POST",
    url: "/api/v1" + path,
    headers: { host: "localhost:39135", origin, cookie: token },
    payload,
  });
}
async function signIn(login: string) {
  const result = await post("/auth/login", { login, password }, "");
  expect(result.statusCode, result.body).toBe(200);
  return String(result.headers["set-cookie"]).split(";")[0]!;
}
function suggest(input: Record<string, unknown>, token?: string) {
  return post(
    "/ai/document-suggestion",
    { resourceId, locale: "zh", ...input },
    token,
  );
}
async function selection(...parts: [string, number, number][]) {
  const loaded = await restoreDocument(db, resourceId);
  try {
    return combineRichAnchors(
      parts.map(([id, start, end]) =>
        encodeRichAnchorPart(
          loaded.runtime.createCommentAnchor(id, start, end),
        ),
      ),
      epochId,
    );
  } finally {
    loaded.destroy();
  }
}
async function configure() {
  await seedHubRuntime(
    db,
    {
      ...aiDefaults,
      defaultModel: "suggestion",
      vendors: [
        {
          id: "vendor",
          name: "Test",
          provider: "compatible",
          baseUrl: "https://model.example.test/v1",
          apiKey: "isolated-test-key",
          enabled: true,
        },
      ],
      models: [
        {
          id: "suggestion",
          vendorId: "vendor",
          model: "isolated-model",
          alias: "Test",
          enabled: true,
          maxInput: 64000,
          maxOutput: 4000,
          tools: true,
        },
      ],
    },
    0,
  );
}
beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  owner = {
    ...(await createUser(
      db,
      { login: "owner", displayName: "Owner", password },
      { bootstrap: true },
    )),
    admin: 1,
  };
  const table = createTableBlock(1, 2);
  const paragraph = (id: string, text: string) => ({
    type: "paragraph" as const,
    id,
    children: [{ text }],
  });
  tableCellAt(table, 0, 0)!.children = [
    paragraph("cell", "请在本周五之前确认"),
  ];
  tableCellAt(table, 0, 1)!.children = [paragraph("other", "相邻单元格")];
  const doc = await createContent(db).create(owner, {
    kind: "document",
    format: "rich_text",
    title: "验收文档",
    initialContent: {
      schemaVersion: 2,
      children: [
        { ...paragraph("title", "验收文档"), title: "h1" },
        paragraph("plain", "第二项工作"),
        paragraph("english", "Keep  this\u00a0word"),
        paragraph("softBreak", "One\nTwo"),
        {
          type: "paragraph",
          id: "mixed",
          children: [{ text: "a" }, { text: "b", bold: true }],
        },
        table,
      ],
    },
  });
  resourceId = doc.id;
  const opened = await createDocuments(db).exchange(owner, resourceId, {
    codec: "slate-kit",
    schemaVersion: 3,
    protocolVersion: 1,
  });
  epochId = opened.epochId!;
  calls = [];
  beforeReply = undefined;
  const provider = mockAI({ record: (body) => calls.push(body) });
  app = await createApp(db, {
    origin,
    ai: {
      memory: { driver: "sqlite", url: ":memory:" },
      fetch: async (url, init) => {
        await beforeReply?.();
        return provider(url, init);
      },
    },
  });
  cookie = await signIn("owner");
});
afterEach(async () => {
  await app.close();
  await db.destroy();
});

it("meters a tool-free suggestion for the selected cell text without saving a document or starting a chat", async () => {
  await configure();
  const state = () =>
    db
      .selectFrom("document_states")
      .selectAll()
      .where("resource_id", "=", resourceId)
      .executeTakeFirstOrThrow();
  const before = await state();
  const result = await suggest({
    action: "shorten",
    anchor: await selection(["cell", 2, 7]),
  });
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json()).toEqual({
    text: expect.stringMatching(/模拟 AI/),
    canReplace: true,
  });
  expect(calls).toHaveLength(1);
  expect(calls[0]!.tools ?? []).toHaveLength(0);
  const prompt = JSON.stringify(calls[0]!.messages);
  expect(prompt).toContain("本周五之前");
  expect(prompt).not.toMatch(/相邻单元格|第二项工作|验收文档|请在|确认/);
  expect(await state()).toEqual(before);
  expect(
    await db.selectFrom("ai_sessions").select("id").execute(),
  ).toHaveLength(0);
  expect(await db.selectFrom("ai_jobs").select("id").execute()).toHaveLength(0);
  expect(await db.selectFrom("ai_calls").selectAll().execute()).toMatchObject([
    {
      user_id: owner.id,
      model_id: grant("suggestion"),
      state: "confirmed",
      job_id: null,
    },
  ]);
});

it("provides only a preview for whole-document questions, rich selections, headings and multi-block selections", async () => {
  await configure();
  for (const input of [
    { action: "ask", instruction: "有哪些任务？" },
    { action: "summary" },
    { action: "todos" },
    { action: "correct", anchor: await selection(["mixed", 0, 2]) },
    { action: "expand", anchor: await selection(["title", 0, 4]) },
    {
      action: "translate",
      instruction: "English",
      anchor: await selection(["cell", 0, 9], ["other", 0, 5]),
    },
  ]) {
    const result = await suggest(input);
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().canReplace).toBe(false);
  }
  const prompt = JSON.stringify(calls[0]!.messages);
  expect(prompt).toContain("第二项工作");
  expect(prompt).toContain("相邻单元格");
  expect(prompt).toContain("有哪些任务？");
  expect(JSON.stringify(calls.at(-1)!.messages)).toContain("English");
});

it("rejects a missing or stale selection and malformed requests before sending anything to the model", async () => {
  await configure();
  const anchor = await selection(["plain", 0, 3]);
  for (const changes of [{ quote: "forged" }, { epochId: randomUUID() }]) {
    expect(
      (await suggest({ action: "polish", anchor: { ...anchor, ...changes } }))
        .statusCode,
    ).toBe(409);
  }
  for (const input of [
    { action: "polish" },
    { action: "custom", anchor, instruction: " " },
    { action: "ask", instruction: "x".repeat(2001) },
    { action: "summary", scope: "all" },
  ])
    expect((await suggest(input)).statusCode).toBe(400);
  expect(calls).toHaveLength(0);
});

it("limits readers to previews and withholds responses after access is revoked", async () => {
  await configure();
  const user = await createUser(
    db,
    { login: "reader", displayName: "Reader", password },
    { actor: owner },
  );
  const reader = await signIn("reader");
  const input = { action: "polish", anchor: await selection(["plain", 0, 3]) };
  expect((await suggest(input, reader)).statusCode).toBe(404);
  expect(calls).toHaveLength(0);
  const setRole = async (role: "reader" | null) => {
    const doc = await db
      .selectFrom("resources")
      .select("authz_revision")
      .where("id", "=", resourceId)
      .executeTakeFirstOrThrow();
    await createContent(db).member(owner, resourceId, user.id, {
      role,
      revision: doc.authz_revision!,
    });
  };
  await setRole("reader");
  const result = await suggest(input, reader);
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json().canReplace).toBe(false);
  beforeReply = () => setRole(null);
  const revoked = await suggest(input, reader);
  expect(revoked.statusCode, revoked.body).toBe(404);
  expect(revoked.body).not.toContain("模拟 AI");
});

it("honors configured models and both AI admission policies before contacting a provider", async () => {
  expect((await suggest({ action: "summary" })).statusCode).toBe(403);
  await configure();
  for (const action of ["ai.create", "ai.call"]) {
    pluginServices(db).policies.set("test", {
      id: "test",
      async check(input) {
        if (input.action === action) fail(403, "Denied");
      },
    });
    expect((await suggest({ action: "summary" })).statusCode).toBe(403);
  }
  expect(calls).toHaveLength(0);
});

it("checks intersecting comments even when added while a suggestion is being generated", async () => {
  await configure();
  const input = {
    action: "custom",
    instruction: "精简",
    anchor: await selection(["plain", 0, 3]),
  };
  const comment = async (start: number, end: number) => {
    await createContent(db).comment(
      owner,
      resourceId,
      {
        version: 1,
        blocks: [
          { type: "paragraph", children: [{ type: "text", text: "请核对" }] },
        ],
      },
      null,
      JSON.stringify(await selection(["plain", start, end])),
    );
  };
  await comment(3, 5);
  expect((await suggest(input)).json().canReplace).toBe(true);
  beforeReply = () => comment(2, 4);
  expect((await suggest(input)).json().canReplace).toBe(false);
  beforeReply = undefined;
  expect((await suggest(input)).json().canReplace).toBe(false);
});

it("rejects an obsolete suggestion when the document advances during inference", async () => {
  await configure();
  const { version } = await db
    .selectFrom("resources")
    .select("version")
    .where("id", "=", resourceId)
    .executeTakeFirstOrThrow();
  beforeReply = async () => {
    await createContent(db).rename(owner, resourceId, "Updated", version);
  };
  const result = await suggest({
    action: "shorten",
    anchor: await selection(["cell", 2, 7]),
  });
  expect(result.statusCode, result.body).toBe(409);
  expect(calls).toHaveLength(1);
});

it("does not initialize an unopened document or silently truncate a large document", async () => {
  await configure();
  const content = createContent(db);
  const unopened = await content.create(owner, {
    kind: "document",
    title: "Unopened",
    format: "rich_text",
  });
  expect(
    (await suggest({ action: "summary", resourceId: unopened.id })).statusCode,
  ).toBe(409);
  expect(
    await db
      .selectFrom("editor_epochs")
      .select("epoch_id")
      .where("resource_id", "=", unopened.id)
      .execute(),
  ).toHaveLength(0);
  expect(
    await db
      .selectFrom("document_states")
      .select("seq")
      .where("resource_id", "=", unopened.id)
      .execute(),
  ).toHaveLength(0);
  const large = await content.create(owner, {
    kind: "document",
    title: "Large",
    format: "rich_text",
    initialContent: {
      schemaVersion: 2,
      children: [
        {
          id: "title",
          type: "paragraph",
          title: "h1",
          children: [{ text: "Large" }],
        },
        {
          id: "large",
          type: "paragraph",
          children: [{ text: "x".repeat(64001) }],
        },
      ],
    },
  });
  await createDocuments(db).exchange(owner, large.id, {
    codec: "slate-kit",
    schemaVersion: 3,
    protocolVersion: 1,
  });
  expect(
    (await suggest({ action: "summary", resourceId: large.id })).statusCode,
  ).toBe(413);
  expect(calls).toHaveLength(0);
});

it("does not return a late suggestion after cancellation even if the provider ignores abort", async () => {
  await configure();
  const controller = new AbortController();
  const provider = mockAI({ record: () => controller.abort() });
  const input = {
    action: "polish",
    resourceId,
    locale: "zh",
    anchor: await selection(["plain", 0, 3]),
  };
  await expect(
    suggestDocumentText(db, owner, input, controller.signal, provider),
  ).rejects.toThrow();
  expect(await db.selectFrom("ai_calls").select("state").execute()).toEqual([
    { state: "confirmed" },
  ]);
});

function provider(content: string, tool = false) {
  return async () =>
    Response.json({
      id: "test",
      object: "chat.completion",
      created: 1,
      model: "isolated-model",
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: {
            role: "assistant",
            content,
            ...(tool
              ? {
                  tool_calls: [
                    {
                      id: "edit",
                      type: "function",
                      function: { name: "rich_text_edit", arguments: "{}" },
                    },
                  ],
                }
              : {}),
          },
        },
      ],
      usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
    });
}

it("preserves the selected word's surrounding spaces without duplicating model padding", async () => {
  await configure();
  const signal = new AbortController().signal;
  for (const [start, end, expected] of [
    [4, 11, "  that\u00a0"],
    [6, 11, "that\u00a0"],
    [4, 10, "  that"],
    [6, 10, "that"],
  ] as const) {
    const input = {
      action: "polish",
      resourceId,
      locale: "en",
      anchor: await selection(["english", start, end]),
    };
    await expect(
      suggestDocumentText(db, owner, input, signal, provider("\tthat ")),
    ).resolves.toEqual({
      text: expected,
      canReplace: true,
    });
  }
});

it("never offers replacement for line breaks or accepts tool requests mixed with an answer", async () => {
  await configure();
  const input = {
    action: "polish",
    resourceId,
    locale: "zh",
    anchor: await selection(["plain", 0, 3]),
  };
  const signal = new AbortController().signal;
  for (const content of ["A\nB", "\nA", "B\r\n", "C\u2028"]) {
    await expect(
      suggestDocumentText(db, owner, input, signal, provider(content)),
    ).resolves.toEqual({
      text: content.trim(),
      canReplace: false,
    });
  }
  const multiline = { ...input, anchor: await selection(["softBreak", 0, 7]) };
  await expect(
    suggestDocumentText(db, owner, multiline, signal, provider("One Two")),
  ).resolves.toMatchObject({
    canReplace: false,
  });
  await expect(
    suggestDocumentText(db, owner, input, signal, provider("Edited", true)),
  ).rejects.toMatchObject({
    status: 502,
  });
});
