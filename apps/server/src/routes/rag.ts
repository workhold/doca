import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { transact, type DB } from "@db/index.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import { fail } from "@core/shared/errors.js";
import { ragEnabled, withRagAccess } from "../services/rag/access.js";
import {
  ragInput,
  ragReference,
  type RagService,
} from "../services/rag/contract.js";

const settings = "/api/v1/admin/search/rag";
const toggle = z.object({ enabled: z.boolean() }).strict();
type Authenticate = (req: FastifyRequest) => Actor;

export function registerRag(
  api: FastifyInstance,
  db: DB,
  auth: Authenticate,
  admin: Authenticate,
  rag: RagService,
) {
  api.get(settings, async (req) => {
    admin(req);
    return { enabled: await ragEnabled(db) };
  });
  api.put(settings, async (req) => {
    const actor = admin(req);
    const parsed = toggle.safeParse(req.body);
    if (!parsed.success) fail(400, "检索设置无效");
    const { enabled } = parsed.data;
    await transact(db, async (tx) => {
      const result = await tx
        .updateTable("search_settings")
        .set({ rag_enabled: Number(enabled) })
        .where("id", "=", "system")
        .where("rag_enabled", "!=", Number(enabled))
        .executeTakeFirst();
      if (Number(result.numUpdatedRows))
        await securityAudit(tx, actor.id, null, "search.rag_updated", {
          enabled,
        });
    });
    return { enabled };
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
  api.post("/api/v1/rag/resolve", async (req, reply) => {
    const actor = auth(req);
    const parsed = ragReference.safeParse(req.body);
    if (!parsed.success) fail(400, "引用参数无效");
    reply.header("Cache-Control", "no-store");
    return withRagAccess(db, actor, "rag_retrieve", () =>
      rag.resolve(actor, parsed.data),
    );
  });
}
