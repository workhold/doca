import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { readSnapshot, transact } from "@db/transactions.js";
import type { DB } from "@db/index.js";
import { fail } from "@core/shared/errors.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import { aiProviders } from "@core/modules/ai/providers.js";
import { lockSearchSettings } from "@core/modules/ai/embedding-rebuild.js";
import { prepareEmbeddingBinding } from "../services/search/embedding-transition.js";
import {
  checkHubAdmin,
  commitHubBinding,
  catalogDTO,
  hubSlots,
  hubSlot,
  hubId,
  gateways,
  hubModel,
  hubBindings,
  type HubSlot,
} from "@core/modules/ai/hub.js";
import {
  hubMetadata,
  refreshHubMetadata,
} from "../services/ai/hub-metadata.js";
import { probeHubModel } from "../services/ai/hub-probe.js";
import { discoverHubModels } from "../services/ai/hub-discovery.js";

const revision = z.number().int().min(0).max(2147483646);
const slotInput = z
  .object({
    revision,
    modelId: hubId.nullable(),
    confirmExternal: z.boolean(),
    confirmRebuild: z.boolean().optional(),
  })
  .strict();
const probeInput = z.object({ modelId: hubId, slot: hubSlot }).strict();
function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) fail(400, "ai_hub_invalid_request");
  return result.data;
}
function stale(): never {
  return fail(409, "ai_hub_revision_conflict");
}

// Network I/O happens before the transaction. Concurrent writers can win only
// once, even for a previously absent slot. A cleared slot retains its revision.
async function bind(
  db: DB,
  actor: string,
  slot: HubSlot,
  input: z.infer<typeof slotInput>,
) {
  return transact(db, async (tx) => {
    await checkHubAdmin(tx, actor);
    if (slot === "embedding" || slot === "rerank") {
      const search = await lockSearchSettings(tx);
      const previous = (await hubBindings(tx, [slot]))[slot]!;
      if (previous.revision !== input.revision) stale();
      if (slot === "embedding") {
        const scheduled = await prepareEmbeddingBinding(
          tx,
          actor,
          search,
          previous,
          input,
        );
        if (scheduled) return scheduled;
      }
    }
    return commitHubBinding(tx, actor, slot, input.modelId, input.revision);
  });
}
export function registerAIHub(
  api: FastifyInstance,
  db: DB,
  admin: (req: FastifyRequest) => Actor,
  fetcher?: typeof fetch,
) {
  const path = "/api/v1/admin/ai/hub";
  api.get(path, async (req, reply) => {
    admin(req);
    reply.header("Cache-Control", "no-store");
    return readSnapshot(db, async (tx) => {
      const rows = await tx
        .selectFrom("ai_hub_catalog")
        .selectAll()
        .where("id", "!=", "models.dev")
        .orderBy("updated_at")
        .orderBy("id")
        .execute();
      return {
        providers: aiProviders,
        gateways,
        metadata: await hubMetadata(tx),
        models: rows.map(catalogDTO),
        slots: await hubBindings(tx, hubSlots),
      };
    });
  });
  api.post(path + "/discover", { bodyLimit: 32 * 1024 }, async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const actor = admin(req);
    const controller = new AbortController();
    reply.raw.once("close", () => controller.abort());
    return discoverHubModels(
      db,
      actor.id,
      req.body,
      fetcher,
      controller.signal,
    );
  });
  // Inspect only local readiness. No upstream request, raw exception, URL or
  // model input crosses this diagnostic boundary.
  api.get(path + "/diagnostics", async (req, reply) => {
    admin(req);
    reply.header("Cache-Control", "no-store");
    const bindings = await hubBindings(db, hubSlots);
    const slots: Partial<
      Record<
        HubSlot,
        {
          revision: number;
          source: "hub" | "chat" | "legacy";
          status: "unbound" | "configured" | "unavailable";
        }
      >
    > = {};
    for (const slot of hubSlots) {
      const { revision, modelId } = bindings[slot]!;
      if (!modelId) {
        slots[slot] =
          slot === "search_summary" && bindings.chat?.modelId
            ? { revision, source: "chat", status: slots.chat!.status }
            : { revision, source: "legacy", status: "unbound" };
        continue;
      }
      try {
        await hubModel(db, modelId, slot);
        slots[slot] = { revision, source: "hub", status: "configured" };
      } catch {
        slots[slot] = { revision, source: "hub", status: "unavailable" };
      }
    }
    return { slots };
  });
  api.post(path + "/models", { bodyLimit: 32 * 1024 }, async (req, reply) => {
    admin(req);
    reply.header("Cache-Control", "no-store");
    // The catalog is a read-only snapshot and historical transition source.
    // New models must be created through Connection → Models in the unified Hub.
    fail(410, "ai_hub_required");
  });
  api.post(path + "/metadata/refresh", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const actor = admin(req);
    const input = read(z.object({ revision }).strict(), req.body);
    return refreshHubMetadata(db, input.revision, fetcher, actor.id);
  });
  async function probe(
    actor: string,
    modelId: string,
    slot: HubSlot,
    signal: AbortSignal,
  ) {
    const model = await hubModel(db, modelId, slot);
    const result = await probeHubModel(db, actor, model, slot, fetcher, signal);
    await securityAudit(db, actor, null, "ai.hub_probe", {
      modelId,
      slot,
      ...result,
    });
    return result;
  }
  api.post(path + "/probe", async (req, reply) => {
    reply.header("Cache-Control", "no-store");
    const actor = admin(req);
    const input = read(probeInput, req.body);
    const controller = new AbortController();
    reply.raw.once("close", () => controller.abort());
    return probe(actor.id, input.modelId, input.slot, controller.signal);
  });
  api.put<{ Params: { slot: string } }>(
    path + "/slots/:slot",
    async (req, reply) => {
      reply.header("Cache-Control", "no-store");
      const actor = admin(req);
      const slot = read(hubSlot, req.params.slot);
      const input = read(slotInput, req.body);
      if (
        input.confirmRebuild !== undefined &&
        (slot !== "embedding" || !input.modelId)
      )
        fail(400, "ai_hub_invalid_request");
      if ((await hubBindings(db, [slot]))[slot]!.revision !== input.revision)
        stale();
      if (input.modelId) {
        if (!input.confirmExternal) fail(400, "ai_hub_confirmation_required");
        const controller = new AbortController();
        reply.raw.once("close", () => controller.abort());
        const check = await probe(
          actor.id,
          input.modelId,
          slot,
          controller.signal,
        );
        if (!check.ok || controller.signal.aborted)
          fail(502, "ai_hub_probe_failed");
      }
      const result = await bind(db, actor.id, slot, input);
      if ("operationId" in result) reply.code(202);
      return result;
    },
  );
}
