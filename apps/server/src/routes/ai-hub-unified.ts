import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DB } from "@db/index.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { fail } from "@core/shared/errors.js";
import {
  addUnifiedModel,
  archiveUnifiedConnection,
  archiveUnifiedModel,
  assertHubPolicyTargets,
  connectionInput,
  createUnifiedConnection,
  createUnifiedService,
  updateUnifiedService,
  archiveUnifiedService,
  importLegacyHub,
  rollbackLegacyHubImport,
  listUnifiedHub,
  modelInput,
  modelPatch,
  servicePatch,
  policyInput,
  previewLegacyHubImport,
  rotateUnifiedConnectionKey,
  serviceInput,
  unifiedRuntimeModel,
  markUnifiedModelVerified,
  updateUnifiedModel,
  unifiedSlot,
  listUnifiedSlots,
} from "@core/modules/ai/hub-unification.js";
import {
  readOfficialSkills,
  officialSkillSchema,
  saveOfficialSkills,
} from "@core/modules/ai/config.js";
import {
  checkHubAdmin,
  hubBindings,
  commitHubBinding,
} from "@core/modules/ai/hub.js";
import { readSnapshot, transact } from "@db/transactions.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import { lockSearchSettings } from "@core/modules/ai/embedding-rebuild.js";
import { prepareEmbeddingBinding } from "../services/search/embedding-transition.js";
import { probeHubModel } from "../services/ai/hub-probe.js";

const id = z.string().uuid();
const revision = z.number().int().min(0).max(2147483646);
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) fail(400, "ai_hub_invalid_request");
  return result.data;
}
function noStore(reply: any) {
  reply.header("Cache-Control", "no-store");
}

export function registerUnifiedAIHub(
  api: FastifyInstance,
  db: DB,
  admin: (req: FastifyRequest) => Actor,
  fetcher: typeof fetch = fetch,
) {
  const path = "/api/v1/admin/ai/hub/unified";
  api.get(path + "/connections", async (req, reply) => {
    admin(req);
    noStore(reply);
    return readSnapshot(db, (tx) => listUnifiedHub(tx));
  });
  api.get(path + "/official-skills", async (req, reply) => {
    admin(req);
    noStore(reply);
    return readOfficialSkills(db);
  });
  api.put(
    path + "/official-skills",
    { bodyLimit: 512 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const input = parse(
        z
          .object({
            revision,
            skills: officialSkillSchema.array().max(30),
          })
          .strict(),
        req.body,
      );
      const result = await saveOfficialSkills(
        db,
        { skills: input.skills },
        input.revision,
      );
      await securityAudit(
        db,
        actor.id,
        null,
        "ai.hub_official_skills_updated",
        {
          revision: result.revision,
          count: result.skills.length,
        },
      );
      return result;
    },
  );
  api.post(
    path + "/connections",
    { bodyLimit: 64 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      return createUnifiedConnection(
        db,
        actor.id,
        parse(connectionInput, req.body),
      );
    },
  );
  api.post<{ Params: { id: string } }>(
    path + "/connections/:id/rotate",
    { bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const input = parse(
        z
          .object({
            revision,
            credential: z
              .string()
              .min(1)
              .max(8000)
              .regex(/^[\x21-\x7e]+$/),
          })
          .strict(),
        req.body,
      );
      return rotateUnifiedConnectionKey(
        db,
        actor.id,
        parse(id, req.params.id),
        input.credential,
        input.revision,
        async (model, slot) => {
          const { probeHubModel } = await import("../services/ai/hub-probe.js");
          const result = await probeHubModel(
            db,
            actor.id,
            model,
            slot,
            fetcher,
          );
          return result.ok;
        },
      );
    },
  );
  api.delete<{ Params: { id: string } }>(
    path + "/connections/:id",
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const input = parse(
        z.object({ revision, confirm: z.literal(true) }).strict(),
        req.body ?? {},
      );
      return archiveUnifiedConnection(
        db,
        actor.id,
        parse(id, req.params.id),
        input.revision,
      );
    },
  );
  api.post<{ Params: { connectionId: string } }>(
    path + "/connections/:connectionId/models",
    { bodyLimit: 32 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const input = parse(modelInput, {
        ...(req.body as object),
        connectionId: req.params.connectionId,
      });
      return addUnifiedModel(db, actor.id, input);
    },
  );
  api.post<{ Params: { id: string } }>(
    path + "/models/:id/probe",
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const modelId = parse(id, req.params.id);
      // A newly saved candidate is intentionally disabled until this
      // capability-specific probe succeeds. The probe may inspect it without
      // making it eligible for a slot first.
      const expected = await db
        .selectFrom("ai_hub_models")
        .select("revision")
        .where("id", "=", modelId)
        .executeTakeFirst();
      if (!expected) fail(404, "ai_hub_model_missing");
      const model = await unifiedRuntimeModel(db, modelId, true);
      const slot = model.embedding
        ? "embedding"
        : model.rerank
          ? "rerank"
          : model.imageGeneration
            ? "image_generation"
            : model.tools
              ? "chat"
              : model.vision
                ? "vision"
                : "search_summary";
      const controller = new AbortController();
      const abort = () => controller.abort();
      reply.raw.once("close", abort);
      let result;
      try {
        result = await probeHubModel(
          db,
          actor.id,
          model,
          slot,
          fetcher,
          controller.signal,
        );
      } finally {
        reply.raw.removeListener("close", abort);
      }
      if (!result.ok) fail(502, "ai_hub_probe_failed");
      const enabled = await markUnifiedModelVerified(
        db,
        actor.id,
        modelId,
        expected.revision,
      );
      await securityAudit(db, actor.id, null, "ai.hub_model_probe", {
        id: modelId,
        ok: true,
        slot,
      });
      return {
        ...enabled,
        ok: true,
        dimensions: result.dimensions ?? null,
      };
    },
  );
  api.patch<{ Params: { id: string } }>(
    path + "/models/:id",
    { bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      return updateUnifiedModel(
        db,
        actor.id,
        parse(id, req.params.id),
        parse(modelPatch, req.body),
      );
    },
  );
  api.delete<{ Params: { id: string } }>(
    path + "/models/:id",
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const input = parse(
        z.object({ revision, confirm: z.literal(true) }).strict(),
        req.body ?? {},
      );
      return archiveUnifiedModel(
        db,
        actor.id,
        parse(id, req.params.id),
        input.revision,
      );
    },
  );
  api.get(path + "/slots", async (req, reply) => {
    admin(req);
    noStore(reply);
    return readSnapshot(db, async (tx) => ({
      slots: await listUnifiedSlots(tx),
    }));
  });
  api.put<{ Params: { slot: string } }>(
    path + "/slots/:slot",
    { bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const slot = parse(unifiedSlot, req.params.slot);
      const input = parse(
        z
          .object({
            modelId: z.string().uuid().nullable(),
            revision,
            confirmExternal: z.literal(true),
            confirmRebuild: z.boolean().optional(),
          })
          .strict(),
        req.body,
      );
      if (
        input.confirmRebuild !== undefined &&
        (slot !== "embedding" || !input.modelId)
      )
        fail(400, "ai_hub_invalid_request");
      const result = await transact(db, async (tx: any) => {
        await checkHubAdmin(tx, actor.id);
        const search =
          slot === "embedding" || slot === "rerank"
            ? await lockSearchSettings(tx)
            : null;
        const previous = (await hubBindings(tx, [slot]))[slot]!;
        const current = await tx
          .selectFrom("ai_hub_slots")
          .selectAll()
          .where("slot", "=", slot)
          .executeTakeFirst();
        const currentRevision = current?.revision ?? 0;
        if (
          currentRevision !== input.revision ||
          previous.revision !== input.revision
        )
          fail(409, "ai_hub_revision_conflict");
        if (input.modelId) {
          const model = await tx
            .selectFrom("ai_hub_models")
            .selectAll()
            .where("id", "=", input.modelId)
            .where("enabled", "=", 1)
            .where("archived_at", "is", null)
            .executeTakeFirst();
          if (!model) fail(404, "ai_hub_model_missing");
          let capabilities: unknown;
          try {
            capabilities = JSON.parse(model.capabilities_json);
          } catch {
            fail(503, "ai_hub_model_invalid");
          }
          if (!Array.isArray(capabilities) || !capabilities.includes(slot))
            fail(400, "ai_hub_capability_not_allowed");
          const connection = await tx
            .selectFrom("ai_hub_connections")
            .select(["enabled", "archived_at"])
            .where("id", "=", model.connection_id)
            .executeTakeFirst();
          if (!connection?.enabled || connection.archived_at)
            fail(409, "ai_hub_connection_unavailable");
        }
        if (slot === "embedding" && search) {
          const scheduled = await prepareEmbeddingBinding(
            tx,
            actor.id,
            search,
            previous,
            input,
          );
          if (scheduled) {
            reply.code(202);
            return scheduled;
          }
        }
        const result = await commitHubBinding(
          tx,
          actor.id,
          slot,
          input.modelId,
          input.revision,
        );
        if (search && (slot === "embedding" || slot === "rerank")) {
          const column =
            slot === "embedding" ? "embedding_model_id" : "rerank_model_id";
          await tx
            .updateTable("search_settings")
            .set({
              [column]: input.modelId,
              updated_at: new Date().toISOString(),
            })
            .where("id", "=", "system")
            .execute();
        }
        return result;
      });
      if ("operationId" in result) reply.code(202);
      return result;
    },
  );
  api.get(path + "/legacy/preview", async (req, reply) => {
    const actor = admin(req);
    noStore(reply);
    return readSnapshot(db, (tx) => previewLegacyHubImport(tx, actor.id));
  });
  api.post(
    path + "/legacy/import",
    { bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const input = parse(
        z
          .object({
            sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
            sourceRevision: revision,
            confirm: z.literal(true),
          })
          .strict(),
        req.body,
      );
      return importLegacyHub(
        db,
        actor.id,
        input.sourceDigest,
        input.sourceRevision,
      );
    },
  );
  api.post(
    path + "/legacy/rollback",
    { bodyLimit: 16 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const input = parse(
        z
          .object({
            importId: id,
            confirm: z.literal(true),
          })
          .strict(),
        req.body,
      );
      return rollbackLegacyHubImport(db, actor.id, input.importId);
    },
  );
  api.put(path + "/policy", { bodyLimit: 16 * 1024 }, async (req, reply) => {
    const actor = admin(req);
    noStore(reply);
    const input = parse(policyInput, req.body);
    return transact(db, async (tx) => {
      await checkHubAdmin(tx, actor.id);
      const existing = await tx
        .selectFrom("ai_hub_policies")
        .select("revision")
        .where("id", "=", "system")
        .executeTakeFirst();
      const now = new Date().toISOString();
      if ((existing?.revision ?? 0) !== input.revision)
        fail(409, "ai_hub_revision_conflict");
      await assertHubPolicyTargets(tx, input);
      const row = {
        id: "system",
        chat_member_switch_enabled: input.chatMemberSwitchEnabled ? 1 : 0,
        display_mode: input.displayMode,
        history_rounds: input.historyRounds,
        max_steps: input.maxSteps,
        memory_enabled: input.memoryEnabled === false ? 0 : 1,
        image_generate_model_id: input.imageGenerateModelId,
        image_reference_model_id: input.imageReferenceModelId,
        image_edit_model_id: input.imageEditModelId,
        web_search_service_id: input.webSearchServiceId,
        web_fetch_service_id: input.webFetchServiceId,
        revision: (existing?.revision ?? 0) + 1,
        updated_at: now,
      };
      const changed = existing
        ? (
            await tx
              .updateTable("ai_hub_policies")
              .set(row)
              .where("id", "=", "system")
              .where("revision", "=", input.revision)
              .executeTakeFirst()
          ).numUpdatedRows
        : (
            await tx
              .insertInto("ai_hub_policies")
              .values(row)
              .onConflict((c) => c.column("id").doNothing())
              .executeTakeFirst()
          ).numInsertedOrUpdatedRows;
      if (!changed) fail(409, "ai_hub_revision_conflict");
      await securityAudit(tx, actor.id, null, "ai.hub_policy_updated", {
        revision: row.revision,
      });
      return { revision: row.revision };
    });
  });
  api.post(path + "/services", { bodyLimit: 32 * 1024 }, async (req, reply) => {
    const actor = admin(req);
    noStore(reply);
    const input = parse(serviceInput, req.body);
    return createUnifiedService(db, actor.id, input);
  });
  api.patch<{ Params: { id: string } }>(
    path + "/services/:id",
    { bodyLimit: 32 * 1024 },
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      return updateUnifiedService(
        db,
        actor.id,
        parse(id, req.params.id),
        parse(servicePatch, req.body),
      );
    },
  );
  api.delete<{ Params: { id: string } }>(
    path + "/services/:id",
    async (req, reply) => {
      const actor = admin(req);
      noStore(reply);
      const input = parse(
        z.object({ revision, confirm: z.literal(true) }).strict(),
        req.body ?? {},
      );
      return archiveUnifiedService(
        db,
        actor.id,
        parse(id, req.params.id),
        input.revision,
      );
    },
  );
}
