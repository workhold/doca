// Disposable databases only. Seed verified Hub rows so service/HTTP tests run
// through production grant resolution, credential opening, and metering.
// The in-memory spec is only for tests that mutate their next provider response.
import { createHash, randomUUID, randomBytes } from "node:crypto";
import type { DB } from "../../packages/db/src/index.js";
import { transact } from "../../packages/db/src/transactions.js";
import { createCredentialCipher } from "../../packages/core/src/shared/credential-cipher.js";
import { hubCredentialBinding, routeModels } from "../../packages/core/src/modules/ai/hub.js";
import {
  aiDefaults,
  type AIConfig,
} from "../../packages/core/src/modules/ai/config.js";

const fixtures = new WeakMap<DB, AIConfig & { revision: number }>();
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function fixtureId(name: string) {
  const key = hash(name);
  return [
    key.slice(0, 8),
    key.slice(8, 12),
    "4" + key.slice(13, 16),
    "8" + key.slice(17, 20),
    key.slice(20, 32),
  ].join("-");
}
export function grant(name: string, slot: "c" | "i" | "v" | "s" = "c") {
  return "hub:" + fixtureId(name) + ":" + slot + ":1";
}
export async function hubFixture(db: DB) {
  const spec = fixtures.get(db);
  if (!spec) throw Error("No Hub fixture");
  return structuredClone(spec);
}

export async function seedHubRuntime(db: DB, input: unknown, revision = 0) {
  const spec = {
    ...aiDefaults,
    ...(input as AIConfig),
    revision: revision + 1,
  };
  if ((fixtures.get(db)?.revision ?? 0) !== revision)
    throw Error("Unexpected fixture revision");
  if (
    !fixtures.has(db) &&
    ((await db.selectFrom("ai_hub_slots").select("slot").executeTakeFirst()) ||
      (await db.selectFrom("ai_hub_policies").select("id").executeTakeFirst()))
  )
    throw Error("Hub fixtures require a fresh disposable database");
  process.env.DOCA_CREDENTIAL_MASTER_KEY ||= randomBytes(32).toString("hex");
  const now = new Date().toISOString();
  await transact(db, async (tx) => {
    async function seal(
      id: string,
      origin: string,
      path: string,
      protocol: string,
      secret?: string | null,
    ) {
      if (!secret) return null;
      const ref = randomUUID();
      const cipher = createCredentialCipher(undefined, "doca.ai-hub.v1");
      try {
        const binding = hubCredentialBinding(id, origin, path, protocol, ref);
        const sealed = JSON.stringify(cipher.seal(binding, secret));
        await tx
          .insertInto("ai_hub_credentials")
          .values({ id: ref, sealed, revision: 1, created_at: now })
          .execute();
      } finally {
        cipher.dispose();
      }
      return ref;
    }
    async function service(
      kind: "web_fetch" | "web_search",
      value: AIConfig["webSearch"] | AIConfig["webFetch"],
    ) {
      if (!value || value.provider === "builtin") return null;
      const id = randomUUID();
      const ref = await seal(
        id,
        value.baseUrl ?? "builtin://local",
        "",
        "service:" + kind,
        value.apiKey,
      );
      await tx
        .insertInto("ai_hub_services")
        .values({
          id,
          service_kind: kind,
          provider: value.provider,
          base_url: value.baseUrl ?? null,
          credential_ref: ref,
          enabled: 1,
          revision: 1,
          archived_at: null,
          payload_hash: hash(id),
          created_at: now,
          updated_at: now,
        })
        .execute();
      return id;
    }
    for (const m of spec.models) {
      const v = spec.vendors.find((v) => v.id === m.vendorId);
      if (!v) throw Error("Fixture connection missing for " + m.id);
      const id = fixtureId(m.id),
        cid = fixtureId("connection:" + m.id);
      const url = new URL(v.baseUrl);
      const origin = url.origin,
        path = url.pathname.replace(/\/$/, "");
      const protocol =
        v.provider === "google"
          ? "gemini"
          : v.provider === "anthropic"
            ? "anthropic"
            : m.apiMode === "responses" ||
                (!m.apiMode && ["openai", "azure"].includes(v.provider))
              ? "openai_responses"
              : "openai_compatible";
      const ref = await seal(cid, origin, path, protocol, v.apiKey);
      const conn = {
        name: v.name,
        provider_family: v.provider,
        source: "direct" as const,
        gateway_kind: null,
        protocol,
        protocol_revision: 1,
        origin,
        base_path: path,
        credential_ref: ref,
        enabled: +v.enabled,
        revision: 1,
        archived_at: null,
        payload_hash: hash(cid),
        created_at: now,
        updated_at: now,
      };
      await tx
        .insertInto("ai_hub_connections")
        .values({ id: cid, ...conn })
        .onConflict((o) => o.column("id").doUpdateSet(conn))
        .execute();
      const caps = JSON.stringify(
        [
          m.tools && "chat",
          m.vision && "vision",
          m.imageGeneration && "image_generation",
          m.embedding && "embedding",
          m.rerank && "rerank",
          !m.tools &&
            !m.vision &&
            !m.imageGeneration &&
            !m.embedding &&
            !m.rerank &&
            "search_summary",
        ].filter(Boolean),
      );
      const model = {
        connection_id: cid,
        upstream_model: m.model,
        alias: m.alias,
        capabilities_json: caps,
        verified_capabilities_json: m.enabled ? caps : "[]",
        dimensions: m.embeddingDimensions ?? null,
        context_limit: m.maxInput,
        max_output: m.maxOutput,
        input_rate: m.inputRate ?? 1,
        output_rate: m.outputRate ?? 1,
        image_rate: m.imageRate ?? 1,
        pdf_enabled: Number(!!m.pdf),
        reasoning_enabled: Number(!!m.reasoning),
        member_selectable: 0,
        enabled: +m.enabled,
        revision: 1,
        archived_at: null,
        created_at: now,
        updated_at: now,
      };
      await tx
        .insertInto("ai_hub_models")
        .values({ id, ...model })
        .onConflict((o) => o.column("id").doUpdateSet(model))
        .execute();
    }
    const enabled = spec.models.filter(
      (m) =>
        m.enabled && spec.vendors.some((v) => v.id === m.vendorId && v.enabled),
    );
    const slots = {
      chat: spec.defaultModel || enabled.find((m) => m.tools)?.id,
      image_generation: spec.imageModel,
      vision: spec.mediaModel || enabled.find((m) => m.vision && !m.tools)?.id,
      search_summary: enabled.find(
        (m) =>
          !m.tools &&
          !m.imageGeneration &&
          !m.vision &&
          !m.rerank &&
          !m.embedding,
      )?.id,
      embedding: enabled.find((m) => m.embedding)?.id,
      rerank: enabled.find((m) => m.rerank)?.id,
    };
    for (const [slot, name] of Object.entries(slots)) {
      const row = {
        model_id: null,
        hub_model_id:
          name && enabled.some((m) => m.id === name) ? fixtureId(name) : null,
        revision: 1,
        updated_at: now,
      };
      if (!row.hub_model_id && !fixtures.has(db)) continue;
      await tx
        .insertInto("ai_hub_slots")
        .values({ slot, ...row })
        .onConflict((o) => o.column("slot").doUpdateSet(row))
        .execute();
    }
    const override = (key: "generate" | "reference" | "edit") =>
      spec.imageToolModels?.[key]
        ? fixtureId(spec.imageToolModels[key]!)
        : null;
    const policy = {
      chat_member_switch_enabled: 0,
      display_mode: spec.display,
      history_rounds: spec.historyRounds,
      max_steps: spec.maxSteps,
      memory_enabled: +spec.memoryEnabled,
      image_generate_model_id: override("generate"),
      image_reference_model_id: override("reference"),
      image_edit_model_id: override("edit"),
      web_search_service_id: await service("web_search", spec.webSearch),
      web_fetch_service_id: await service("web_fetch", spec.webFetch),
      revision: spec.revision,
      updated_at: now,
    };
    await tx
      .insertInto("ai_hub_policies")
      .values({ id: "system", ...policy })
      .onConflict((o) => o.column("id").doUpdateSet(policy))
      .execute();
  });
  spec.models = spec.models.map((m) => ({
    ...m,
    inputRate: m.inputRate ?? 1,
    outputRate: m.outputRate ?? 1,
    imageRate: m.imageRate ?? 1,
  }));
  fixtures.set(db, structuredClone(spec));
  return spec;
}

export async function fixtureVision(db: DB) {
  const resolved = await routeModels(db, aiDefaults, ["vision"]);
  if (!resolved.models[0]) throw Error("Missing test vision grant");
  return resolved.models[0];
}
