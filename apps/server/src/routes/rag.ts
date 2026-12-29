import { routeModels, hubBindings } from "@core/modules/ai/hub.js";
import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { transact, type DB } from "@db/index.js";
import { databaseDriver } from "@db/transactions.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import {
  aiConfig,
  availableInferenceModels,
  rerankModel,
} from "@core/modules/ai/config.js";
import { AppError, fail, systemErrorReason } from "@core/shared/errors.js";
import { requireQueryAccess, withRagAccess } from "../services/rag/access.js";
import {
  ragInput,
  ragReference,
  ragQuestion,
  type QueryableRagService,
} from "../services/rag/contract.js";

const settings = "/api/v1/admin/search/rag";
const toggle = z.object({ enabled: z.boolean() }).strict();
const rerank = z
  .object({
    modelId: z.string().min(1).max(160).nullable(),
    revision: z.number().int().nonnegative(),
    confirmExternal: z.boolean(),
  })
  .strict();
type Authenticate = (req: FastifyRequest) => Actor;

async function rankSettings(db: DB) {
  const config = await routeModels(db, await aiConfig(db), ["rerank"]);
  const { rerank_model_id } = await db
    .selectFrom("search_settings")
    .select("rerank_model_id")
    .where("id", "=", "system")
    .executeTakeFirstOrThrow();
  return {
    modelId: config.bindings.rerank?.modelId ?? rerank_model_id,
    revision: config.revision,
    models: config.models
      .filter((m) => rerankModel(config, m.id))
      .map(({ id, alias, model, vendorId }) => ({
        id,
        alias: alias || model,
        vendor: config.vendors.find((v) => v.id === vendorId)!.name,
      })),
  };
}

export function registerRag(
  api: FastifyInstance,
  db: DB,
  auth: Authenticate,
  admin: Authenticate,
  rag: QueryableRagService,
) {
  for (const [path, column, action] of [
    [settings, "rag_enabled", "search.rag_updated"],
    [settings + "/query", "rag_query_enabled", "search.rag_query_updated"],
  ] as const) {
    api.get(path, async (req) => {
      admin(req);
      const row = await db
        .selectFrom("search_settings")
        .select(column)
        .where("id", "=", "system")
        .executeTakeFirstOrThrow();
      return { enabled: row[column] === 1 };
    });
    api.put(path, async (req) => {
      const actor = admin(req);
      const parsed = toggle.safeParse(req.body);
      if (!parsed.success) fail(400, "检索设置无效");
      const { enabled } = parsed.data;
      await transact(db, async (tx) => {
        const result = await tx
          .updateTable("search_settings")
          .set(column, Number(enabled))
          .where("id", "=", "system")
          .where(column, "!=", Number(enabled))
          .executeTakeFirst();
        if (Number(result.numUpdatedRows))
          await securityAudit(tx, actor.id, null, action, { enabled });
      });
      return { enabled };
    });
  }
  api.get(settings + "/rerank", async (req) => {
    admin(req);
    return rankSettings(db);
  });
  api.put(settings + "/rerank", async (req) => {
    const actor = admin(req);
    const parsed = rerank.safeParse(req.body);
    if (!parsed.success)
      fail(400, "重排模型无效", { code: "rag_rerank_invalid" });
    const { modelId, revision, confirmExternal } = parsed.data;
    if (modelId !== null && !confirmExternal)
      fail(400, "请确认重排模型将接收检索片段", {
        code: "rag_rerank_confirmation",
      });
    return transact(db, async (tx) => {
      const read = tx
        .selectFrom("search_settings")
        .select("rerank_model_id")
        .where("id", "=", "system");
      const previous = await (
        databaseDriver(tx) === "postgres" ? read.forUpdate() : read
      ).executeTakeFirstOrThrow();
      if ((await hubBindings(tx, ["rerank"])).rerank?.modelId) fail(409, "ai_hub_slot_bound");
      const config = await aiConfig(tx);
      if (config.revision !== revision)
        fail(409, "模型配置已改变", { code: "rag_rerank_stale" });
      if (modelId !== null && !rerankModel(config, modelId))
        fail(400, "重排模型不可用", { code: "rag_rerank_invalid" });
      if (previous.rerank_model_id !== modelId) {
        await tx
          .updateTable("search_settings")
          .set({ rerank_model_id: modelId })
          .where("id", "=", "system")
          .execute();
        await securityAudit(tx, actor.id, null, "search.rerank_updated", {
          modelId,
        });
      }
      return rankSettings(tx);
    });
  });

  api.post("/api/v1/rag/retrieve", async (req, reply) => {
    const actor = auth(req);
    const parsed = ragInput.safeParse(req.body);
    if (!parsed.success) fail(400, "检索参数无效");
    reply.header("Cache-Control", "no-store");
    return withRagAccess(db, actor, "rag_retrieve", () =>
      rag.retrieve(actor, parsed.data),
    );
  });
  for (const query of [false, true]) {
    api.post(
      query ? "/api/v1/rag/query/resolve" : "/api/v1/rag/resolve",
      async (req, reply) => {
        const actor = auth(req);
        const parsed = ragReference.safeParse(req.body);
        if (!parsed.success) fail(400, "引用参数无效");
        reply.header("Cache-Control", "no-store");
        const run = () => rag.resolve(actor, parsed.data);
        if (!query) return withRagAccess(db, actor, "rag_retrieve", run);
        await requireQueryAccess(db, actor);
        const value = await run();
        await requireQueryAccess(db, actor);
        return value;
      },
    );
  }
  api.get("/api/v1/rag/query/status", async (req, reply) => {
    const actor = auth(req);
    reply.header("Cache-Control", "no-store");
    try {
      await requireQueryAccess(db, actor);
      const { models } = await availableInferenceModels(db, actor.id);
      return { enabled: models.length > 0 };
    } catch (error) {
      if (error instanceof AppError && error.status === 403)
        return { enabled: false };
      throw error;
    }
  });
  const running = new Map<string, number>();
  api.post(
    "/api/v1/rag/query",
    { bodyLimit: 128 * 1024 },
    async (req, reply) => {
      const actor = auth(req);
      const parsed = ragQuestion.safeParse(req.body);
      if (!parsed.success) fail(400, "问答参数无效");
      await requireQueryAccess(db, actor);
      const count = running.get(actor.id) ?? 0;
      if (count >= 2) fail(429, "正在生成回答，请稍后再试");
      const controller = new AbortController();
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(60000),
      ]);
      const abort = () => controller.abort();
      const question = parsed.data;
      async function* stream() {
        try {
          for await (const event of rag.query(actor, question, signal)) {
            signal.throwIfAborted();
            yield JSON.stringify(event) + "\n";
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            const reason = systemErrorReason(error);
            const code = reason?.code.startsWith("rag_")
              ? reason.code
              : "rag_query_failed";
            yield JSON.stringify({ type: "error", code }) + "\n";
          }
        } finally {
          reply.raw.off("close", abort);
          const n = (running.get(actor.id) ?? 1) - 1;
          if (n) running.set(actor.id, n);
          else running.delete(actor.id);
        }
      }
      running.set(actor.id, count + 1);
      reply.raw.once("close", abort);
      return reply
        .header("Cache-Control", "no-store")
        .header("X-Accel-Buffering", "no")
        .type("application/x-ndjson; charset=utf-8")
        .send(Readable.from(stream(), { objectMode: false }));
    },
  );
}
