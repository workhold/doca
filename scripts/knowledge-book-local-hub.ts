/** Disposable local oMLX demos only. Use the same isolated
 * DOCA_CREDENTIAL_MASTER_KEY for the initial run, feedback and refinement.
 * DOCA_BOOK_MODEL_CONFIG supplies only the permitted loopback connection.
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { DB } from "@db/index.js";
import { availableModels } from "@core/modules/ai/config.js";
import { seedHubRuntime } from "../tests/fixtures/hub-runtime.js";

const endpoint = "http://127.0.0.1:8000/v1";
const upstream = "Qwen3.6-35B-A3B-4bit";

export async function seedLocalBookChat(
  db: DB,
  alias: string,
  maxSteps: number,
) {
  if (await db.selectFrom("users").select("id").executeTakeFirst())
    throw new Error("Start from a fresh isolated demo database");
  const credential = JSON.parse(
    await readFile(
      resolve(
        process.env.DOCA_BOOK_MODEL_CONFIG ||
          "/tmp/doca-knowledge-books/omlx-test-private.json",
      ),
      "utf8",
    ),
  );
  if (credential.baseUrl !== endpoint)
    throw new Error(
      "Use the authorized local oMLX service for this acceptance",
    );
  if (credential.apiKey && !process.env.DOCA_CREDENTIAL_MASTER_KEY)
    throw new Error(
      "Provide an isolated DOCA_CREDENTIAL_MASTER_KEY for this demo",
    );
  const id = "omlx_qwen36_4bit";
  await seedHubRuntime(db, {
    defaultModel: id,
    memoryEnabled: false,
    maxSteps,
    webSearch: {
      provider: "searxng",
      baseUrl: "http://127.0.0.1:8080",
      apiKey: null,
    },
    vendors: [
      {
        id: "omlx_local",
        name: "Local oMLX",
        provider: "compatible",
        baseUrl: endpoint,
        apiKey: credential.apiKey,
        enabled: true,
      },
    ],
    models: [
      {
        id,
        vendorId: "omlx_local",
        model: upstream,
        alias,
        apiMode: "chat",
        enabled: true,
        tools: true,
        maxInput: 65000,
        maxOutput: 16000,
        inputRate: 0,
        outputRate: 0,
      },
    ],
  });
}

export async function localBookChat(db: DB, userId: string) {
  const { config, models } = await availableModels(db, userId);
  const selected = models.find((model) => model.id === config.defaultModel);
  if (selected?.baseUrl !== endpoint || selected.model !== upstream)
    throw new Error("Bind the authorized local oMLX model to AI Hub chat");
  return selected.id;
}
