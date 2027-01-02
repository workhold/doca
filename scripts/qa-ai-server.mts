if (process.env.DOCA_QA_ISOLATED !== "1")
  throw Error("Isolated AI QA only: set DOCA_QA_ISOLATED=1");
import { loadQAModel, qaHubModels } from "../tests/fixtures/qa-hub-models.js";
import { seedHubRuntime } from "../tests/fixtures/hub-runtime.js";
import { openDatabase } from "../packages/db/src/index.js";
import { createUser } from "../packages/core/src/modules/identity/passwords.js";
import { createContent } from "../packages/core/src/workflows/resources.js";
import { readAIDocument } from "../packages/core/src/workflows/ai-documents.js";
import { createApp } from "../apps/server/src/app/create-app.js";
import sharp from "sharp";
import { mockAI } from "../tests/ai-mock.js";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, appendFile, cp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { storageRuntime } from "../apps/server/src/adapters/storage.js";
// Optional real-model loader is local-only and must return credentials in memory.
const realModel = process.env.DOCA_QA_MODEL_LOADER
  ? await loadQAModel(process.env.DOCA_QA_MODEL_LOADER, "configuredTestModel")
  : null;
const realImageModel = process.env.DOCA_QA_IMAGE_LOADER
  ? await loadQAModel(
      process.env.DOCA_QA_IMAGE_LOADER,
      "configuredTestImageModel",
    )
  : null;
process.env.DOCA_CREDENTIAL_MASTER_KEY = randomBytes(32).toString("hex");
const uploadRoot = await mkdtemp(resolve(tmpdir(), "doca-ai-qa-"));
process.env.DOCA_FILE_STORE_ID = "local";
process.env.DOCA_FILE_STORES_JSON = JSON.stringify({
  version: 1,
  stores: { local: { provider: "local", root: uploadRoot } },
});
const storage = storageRuntime();
const db = await openDatabase({ driver: "sqlite", path: ":memory:" });
const owner = {
  ...(await createUser(
    db,
    {
      login: "aiqa",
      displayName: "AI 验收员",
      password: "isolated-ai-qa-2026",
    },
    { bootstrap: true },
  )),
  admin: 1,
};
await createUser(
  db,
  {
    login: "aiviewer",
    displayName: "权限验收员",
    password: "isolated-ai-qa-2026",
  },
  { actor: owner },
);
const content = createContent(db),
  docs = [];
for (const [format, title] of [
  ["rich_text", "项目说明"],
  ["markdown", "研发笔记"],
  ["spreadsheet", "季度预算"],
  ["canvas", "业务流程"],
  ["presentation", "项目汇报"],
] as const) {
  const r = await content.create(owner, { kind: "document", format, title });
  await readAIDocument(db, { actor: owner }, r.id);
  docs.push({ id: r.id, title, format });
}
await content.create(owner, {
  kind: "library",
  format: "rich_text",
  title: "团队知识库",
});
await seedHubRuntime(
  db,
  {
    memoryEnabled: true,
    defaultModel: realModel?.id ?? "mock",
    ...(process.env.DOCA_QA_WEB_SEARCH === "1"
      ? {
          webSearch: {
            provider: "tavily" as const,
            apiKey: "isolated-search-fixture",
          },
        }
      : {}),
    ...(realImageModel
      ? { imageModel: realImageModel.id }
      : process.env.DOCA_QA_IMAGE === "1"
        ? { imageModel: "image-qa" }
        : {}),
    ...qaHubModels([
      ...(realModel
        ? [realModel]
        : [
            {
              id: "mock",
              provider: "compatible" as const,
              model: "isolated-mock",
              alias: "创作助手（模拟）",
              baseUrl: "https://isolated.invalid/v1",
              apiKey: "not-a-real-key",
              enabled: true,
              inputRate: 1,
              outputRate: 2,
              maxInput: 64000,
              maxOutput: 2000,
              tools: true,
              vision: true,
            },
          ]),
      ...(realImageModel
        ? [realImageModel]
        : process.env.DOCA_QA_IMAGE === "1"
          ? [
              {
                id: "image-qa",
                model: "image-fixture",
                alias: "图片生成（隔离模拟）",
                provider: "compatible" as const,
                baseUrl: "https://isolated.invalid/v1",
                apiKey: "fixture",
                enabled: true,
                tools: false,
                imageGeneration: true,
                imageRate: 1,
                inputRate: 0,
                outputRate: 0,
                maxInput: 32000,
                maxOutput: 1000,
              },
            ]
          : []),
    ]),
  },
  0,
);
const port = Number(process.env.DOCA_QA_PORT ?? 39241),
  origin = `http://${process.env.DOCA_QA_HOSTNAME ?? "127.0.0.1"}:${port}`;
const staticRoot = await mkdtemp(resolve(tmpdir(), "doca-ai-qa-web-"));
await cp(resolve("apps/web/dist"), staticRoot, { recursive: true });
if (process.env.DOCA_QA_NATIVE_ELEMENTS === "1") {
  const { seedNativeElements } =
    await import("./qa-native-elements-fixture.mjs");
  await seedNativeElements(db, owner, docs, storage);
}
const app = await createApp(db, {
  storage,
  origin,
  staticDirectory: staticRoot,
  ai: {
    memory: { driver: "sqlite", url: ":memory:" },
    ...(process.env.DOCA_QA_IMAGE === "1" && !realImageModel
      ? {
          imageFetch: (async () =>
            Response.json({
              data: [
                {
                  b64_json: (
                    await sharp({
                      create: {
                        width: 1024,
                        height: 1024,
                        channels: 3,
                        background: "#248a66",
                      },
                    })
                      .png()
                      .toBuffer()
                  ).toString("base64"),
                },
              ],
            })) as typeof fetch,
        }
      : {}),
    ...(process.env.DOCA_QA_WEB_SEARCH === "1"
      ? {
          webFetch: (async () =>
            Response.json({
              results: [
                {
                  title: "SearXNG 官方文档（隔离模拟）",
                  url: "https://docs.searxng.org/dev/search_api.html",
                  content:
                    "SearXNG 搜索接口支持 JSON 格式。此内容仅用于隔离测试。",
                },
              ],
            })) as typeof fetch,
        }
      : {}),
    fetch: realModel
      ? ((async (input, init) => {
          const response = await fetch(input, init);
          if (process.env.DOCA_QA_TRACE) {
            await appendFile(
              process.env.DOCA_QA_TRACE,
              JSON.stringify({
                status: response.status,
                contentType: response.headers.get("content-type"),
              }) + "\n",
            );
          }
          return response;
        }) as typeof fetch)
      : mockAI({
          delay: Number(process.env.DOCA_QA_DELAY ?? 350),
          chunkDelay: Number(process.env.DOCA_QA_CHUNK_DELAY ?? 0),
          reasoning: "这是模拟模型返回的思考内容，仅用于验证 Think 展示。",
        }),
  },
});
await app.listen({ host: "127.0.0.1", port });
console.log(
  JSON.stringify({
    origin,
    model: realModel ? "qa-chat" : "isolated-mock",
    login: "aiqa",
    documents: docs,
  }),
);
const close = async () => {
  await app.close();
  await db.destroy();
  await rm(uploadRoot, { recursive: true, force: true });
  await rm(staticRoot, { recursive: true, force: true });
};
process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());
