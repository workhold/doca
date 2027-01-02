import { expect, it, vi } from "vitest";
import { enqueueProjection } from "@core/modules/automation/jobs.js";
import { createHubCutover } from "./fixtures/hub-cutover.js";

const engines = process.env.TEST_DOCA_CHUNK_MEILI
  ? ["fixture", "live"]
  : ["fixture"];

async function published(
  fixture: Awaited<ReturnType<typeof createHubCutover>>,
  id: string,
) {
  await vi.waitFor(
    async () => {
      const result = await fixture.host.status(id);
      expect(result.statusCode, result.body).toBe(200);
      expect(result.json(), result.body).toMatchObject({
        status: "completed",
        retained: true,
      });
    },
    { timeout: 30000 },
  );
  const row = await fixture.db
    .selectFrom("ai_hub_embedding_rebuilds")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  expect(row).toMatchObject({
    active_key: null,
    swap_confirmed: 1,
    retained_index: row.staging_index,
  });
  expect(row.active_index).not.toBe(row.staging_index);
  expect(row.old_fingerprint).not.toBe(row.target_fingerprint);
  expect(fixture.swaps).toEqual([[row.active_index, row.staging_index]]);
  return row;
}

it.each(engines)(
  "keeps the active vector space until publication, catches up changes and retains the old index (%s)",
  async (engine) => {
    const fixture = await createHubCutover({
      live: engine === "live",
      files: true,
    });
    const { db, host, actor, oldId, hooks, add, calls } = fixture;
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const candidate = await add("candidate");
      const slot = async () => {
        const row = await db
          .selectFrom("ai_hub_slots")
          .selectAll()
          .where("slot", "=", "embedding")
          .executeTakeFirstOrThrow();
        return { ...row, model_id: row.hub_model_id ?? row.model_id };
      };
      const settings = () =>
        db
          .selectFrom("search_settings")
          .selectAll()
          .where("id", "=", "system")
          .executeTakeFirstOrThrow();
      const chunk = () =>
        db
          .selectFrom("knowledge_chunks")
          .selectAll()
          .where("source_id", "=", "car")
          .executeTakeFirstOrThrow();
      const initial = await settings(),
        original = await chunk();
      expect(original.vector_fingerprint).toMatch(/^v3:[0-9a-f]{64}$/);
      expect(
        (await db.selectFrom("knowledge_chunks").select("source_id").execute())
          .map((c) => c.source_id)
          .sort(),
      ).toEqual(["car", "f", "g"]);
      expect((await host.bind(candidate, 1, false)).statusCode).toBe(409);
      const second = process.env.DOCA_TEST_POSTGRES
        ? await fixture.openHost()
        : undefined;
      let paused = false;
      hooks.embed = async (model, input) => {
        if (model !== "old" && input.some((s) => s.includes("Shared notes"))) {
          paused = true;
          await blocked;
        }
      };
      const competing = second ? await add("competitor") : undefined;
      const attempts = await Promise.all([
        host.bind(candidate),
        ...(second ? [second.bind(competing!)] : []),
      ]);
      expect(
        attempts.map((r) => r.statusCode).sort(),
        attempts.map((r) => r.body).join(" "),
      ).toEqual(second ? [202, 409] : [202]);
      const accepted = attempts.find((r) => r.statusCode === 202)!;
      const target = accepted === attempts[0] ? candidate : competing!;
      const { operationId, status } = accepted.json();
      expect(status).toBe("queued");
      expect(operationId).toBeTruthy();
      await vi.waitFor(() => expect(paused, JSON.stringify(calls)).toBe(true), {
        timeout: 15000,
      });
      expect(await slot()).toMatchObject({ model_id: oldId, revision: 1 });
      expect((await settings()).chunk_index_version).toBe(
        initial.chunk_index_version,
      );
      expect((await chunk()).vector_fingerprint).toBe(
        original.vector_fingerprint,
      );
      expect(
        await host.service.search(actor, { q: "vehicle", mode: "ai" }),
      ).toMatchObject({ engine: "meilisearch", items: [{ id: "car" }] });
      expect(calls.find((c) => c.input.includes("vehicle"))?.catalogId).toBe(
        oldId,
      );
      const now = new Date().toISOString();
      await db
        .insertInto("document_states")
        .values({
          resource_id: "car",
          codec: "plain",
          checkpoint: "",
          checkpoint_seq: 0,
          seq: 0,
          text: "Orchid transmission",
          updated_at: now,
        })
        .execute();
      await db
        .updateTable("resources")
        .set({ visibility: "invited", updated_at: now, authz_revision: 2 })
        .where("id", "=", "car")
        .execute();
      await db
        .updateTable("file_items")
        .set({ deleted_at: now })
        .where("id", "=", "f")
        .execute();
      await enqueueProjection(db, "search", "car", { resourceId: "car" });
      await enqueueProjection(db, "search-file", "f", { fileId: "f" });
      release();
      const operation = await published(fixture, operationId);
      expect((await settings()).chunk_index_version).toBe(
        operation.target_version,
      );
      expect(await slot()).toMatchObject({ model_id: target, revision: 2 });
      expect((await settings()).chunk_index_version).not.toBe(
        initial.chunk_index_version,
      );
      const latest = await chunk();
      expect(latest.text).toContain("Orchid transmission");
      expect(latest.vector_fingerprint).not.toBe(original.vector_fingerprint);
      expect(latest.acl_hash).not.toBe(original.acl_hash);
      const { active_index: alias, staging_index: retained } = operation;
      const read = (uid: string, path = "") =>
        (engine === "live" ? fetch : fixture.mock.fetch)(
          fixture.endpoint + "/indexes/" + encodeURIComponent(uid) + path,
          { redirect: "error" },
        );
      const docs = (await (await read(alias, "/documents")).json()).results;
      expect(docs.map((d: any) => d.source_id).sort()).toEqual(["car", "g"]);
      const edited = docs.find((d: any) => d.source_id === "car");
      expect(edited).toMatchObject({
        space_id: operation.target_fingerprint,
        content_hash: latest.content_hash,
        acl_hash: latest.acl_hash,
        vector_fingerprint: latest.vector_fingerprint,
      });
      expect(edited.reader_ids).not.toContain("visibility:public");
      const service = (second ?? host).service;
      expect(
        (await service.search(actor, { q: "Orchid", mode: "ai" })).items,
      ).toMatchObject([{ id: "car" }]);
      expect(
        (
          await service.search(
            { ...actor, id: "guest", admin: 0 },
            { q: "Orchid", mode: "ai" },
          )
        ).items,
      ).toEqual([]);
      expect(calls.find((c) => c.input.includes("Orchid"))?.catalogId).toBe(
        target,
      );
      const displaced = (await (await read(retained, "/documents")).json())
        .results;
      expect(displaced.find((d: any) => d.source_id === "car").space_id).toBe(
        operation.old_fingerprint,
      );
      // An inconsistent journal must never authorize dropping the live index.
      const pointTo = (uid: string) =>
        db
          .updateTable("ai_hub_embedding_rebuilds")
          .set({ retained_index: uid })
          .where("id", "=", operationId)
          .execute();
      await pointTo(alias);
      expect((await host.cleanup(operationId)).statusCode).toBe(409);
      expect((await read(alias)).status).toBe(200);
      await pointTo(retained);
      const cleanup = await host.cleanup(operationId);
      expect(cleanup.statusCode, cleanup.body).toBe(200);
      expect((await read(retained)).status).toBe(404);
      expect((await read(alias)).status).toBe(200);
      expect((await host.status(operationId)).json().retained).toBe(false);
    } finally {
      release();
      await fixture.close();
    }
  },
  90000,
);

it.each(engines)(
  "confirms a same-dimension swap with two empty physical indexes (%s)",
  async (engine) => {
    const fixture = await createHubCutover({
      live: engine === "live",
      empty: true,
    });
    try {
      const model = await fixture.add("empty");
      const reply = await fixture.host.bind(model);
      expect(reply.statusCode, reply.body).toBe(202);
      const op = await published(fixture, reply.json().operationId);
      expect(op.dimensions).toBe(3);
      expect(op.swap_task_uid).not.toBeNull();
      expect(
        await fixture.db.selectFrom("knowledge_chunks").select("id").execute(),
      ).toEqual([]);
      expect(
        await fixture.db
          .selectFrom("ai_hub_slots")
          .select(["model_id", "hub_model_id", "revision"])
          .where("slot", "=", "embedding")
          .executeTakeFirstOrThrow(),
      ).toMatchObject({ hub_model_id: model, revision: 2 });
    } finally {
      await fixture.close();
    }
  },
  60000,
);

it("rotates credentials for the same verified model without swapping or re-embedding", async () => {
  const fixture = await createHubCutover();
  try {
    const { db, host, calls, swaps } = fixture;
    const state = () =>
      db
        .selectFrom("knowledge_chunks")
        .select(["vector_fingerprint", "vector_synced_at"])
        .where("source_id", "=", "car")
        .executeTakeFirstOrThrow();
    const before = await state();
    const replacement = await fixture.add("old");
    const rotated = await host.bind(replacement, 1, false);
    expect(rotated.statusCode, rotated.body).toBe(200);
    expect(rotated.json()).toMatchObject({ modelId: replacement, revision: 2 });
    await host.service.drain();
    expect(await state()).toEqual(before);
    expect(swaps).toEqual([]);
    await host.service.search(fixture.actor, { q: "rotation", mode: "ai" });
    expect(calls.find((c) => c.input.includes("rotation"))?.catalogId).toBe(
      replacement,
    );
    expect(calls.flatMap((c) => c.input)).not.toContain("Automobile");
    expect(
      await db.selectFrom("ai_hub_embedding_rebuilds").select("id").execute(),
    ).toEqual([]);
  } finally {
    await fixture.close();
  }
}, 45000);

it.each(engines)(
  "quarantines unknown versions through restart until an explicit different-dimension rebuild (%s)",
  async (engine) => {
    const fixture = await createHubCutover({ live: engine === "live" });
    try {
      const { db, actor, calls, swaps } = fixture;
      const unknown = "future-unknown";
      await db
        .updateTable("search_settings")
        .set({ chunk_index_version: unknown })
        .where("id", "=", "system")
        .execute();
      const host = await fixture.restart();
      await host.service.drain();
      expect(
        await host.service.search(actor, { q: "Automobile", mode: "keyword" }),
      ).toMatchObject({ engine: "database", items: [{ id: "car" }] });
      await expect(
        host.service.search(actor, { q: "Automobile", mode: "ai" }),
      ).rejects.toMatchObject({ status: 503 });
      expect(swaps).toEqual([]);
      expect(calls).toEqual([]);
      expect(
        (
          await db
            .selectFrom("search_settings")
            .select("chunk_index_version")
            .executeTakeFirstOrThrow()
        ).chunk_index_version,
      ).toBe(unknown);
      const reindex = await host.server.inject({
        method: "POST",
        url: "/api/v1/admin/search/reindex",
      });
      expect(reindex.statusCode).toBe(409);
      const candidate = await fixture.add("four", 4);
      expect((await host.bind(candidate, 1, false)).statusCode).toBe(409);
      const result = await host.bind(candidate);
      expect(result.statusCode, result.body).toBe(202);
      const row = await published(fixture, result.json().operationId);
      expect(row.old_fingerprint).toBeNull();
      expect(JSON.parse(row.validation_json!)).toMatchObject({
        dimensions: 4,
        previousDimensions: 3,
        count: 1,
      });
      expect(
        await host.service.search(actor, { q: "New space", mode: "ai" }),
      ).toMatchObject({ engine: "meilisearch", items: [{ id: "car" }] });
    } finally {
      await fixture.close();
    }
  },
  60000,
);

it.each(engines)(
  "freezes vectors from retired settings, reads keywords and requires a verified rebuild on first Hub bind (%s)",
  async (engine) => {
    const fixture = await createHubCutover({ live: engine === "live" });
    try {
      const { db, actor, calls, swaps } = fixture;
      await db
        .deleteFrom("ai_hub_slots")
        .where("slot", "=", "embedding")
        .execute();
      await db
        .updateTable("search_settings")
        .set({ embedding_model_id: "old-model", rag_enabled: 1 })
        .execute();
      const snapshot = () =>
        db
          .selectFrom("knowledge_chunks")
          .select(["id", "vector_synced_at", "vector_fingerprint"])
          .orderBy("id")
          .execute();
      const receipts = await snapshot();
      const host = await fixture.restart();
      await host.service.drain();
      expect(await host.service.semanticStatus()).toEqual({
        status: "disabled",
      });
      for (const mode of ["ai", "auto"] as const) {
        expect(
          await host.service.search(actor, { q: "Automobile", mode }),
        ).toMatchObject({
          mode: "keyword",
          engine: "database",
          items: [{ id: "car" }],
        });
      }
      expect(
        await host.service.rag.retrieve(actor, {
          query: "Automobile",
          mode: "ai",
          limit: 8,
          maxChunksPerSource: 3,
          includeNeighbors: false,
        }),
      ).toMatchObject({ items: [{ sourceId: "car" }] });
      const status = await host.server.inject({ url: "/api/v1/admin/search" });
      expect(status.json().lastError).toBe("");
      expect(
        (
          await host.server.inject({
            method: "POST",
            url: "/api/v1/admin/search/reindex",
          })
        ).statusCode,
      ).toBe(409);
      expect(await snapshot()).toEqual(receipts);
      expect(swaps).toEqual([]);
      expect(calls).toEqual([]);
      const candidate = await fixture.add("new-model", 4);
      expect((await host.bind(candidate, 0, false)).statusCode).toBe(409);
      const result = await host.bind(candidate, 0);
      expect(result.statusCode, result.body).toBe(202);
      const row = await published(fixture, result.json().operationId);
      expect(row.old_fingerprint).toBeNull();
      expect(row.old_model_id).toBe("old-model");
      expect(await host.service.semanticStatus()).toEqual({ status: "ready" });
    } finally {
      await fixture.close();
    }
  },
  45000,
);

it.for([{ oldId: "old-model" }, { oldId: null }])(
  "suspends a retry without a version and fences active writers before cutover (retired ID $oldId)",
  { timeout: 45000 },
  async ({ oldId }, { onTestFinished }) => {
    const fixture = await createHubCutover();
    onTestFinished(fixture.close);
    const { db, actor, calls, swaps } = fixture;
    await fixture.host.stop();
    await db
      .deleteFrom("ai_hub_slots")
      .where("slot", "=", "embedding")
      .execute();
    await db
      .updateTable("search_settings")
      .set({ embedding_model_id: oldId, chunk_index_version: null })
      .execute();
    await enqueueProjection(db, "search-rebuild", "system", {});
    const receipts = () =>
      db
        .selectFrom("knowledge_chunks")
        .select(["id", "vector_fingerprint", "vector_synced_at"])
        .orderBy("id")
        .execute();
    const before = await receipts();
    expect(before[0]?.vector_fingerprint).toBeTruthy();
    const host = await fixture.restart();
    await host.service.drain();
    expect(
      await host.service.search(actor, { q: "Automobile", mode: "ai" }),
    ).toMatchObject({
      mode: "keyword",
      engine: "database",
      items: [{ id: "car" }],
    });
    const status = await host.server.inject({ url: "/api/v1/admin/search" });
    expect(status.json()).toMatchObject({
      lastError: "",
      chunk_index_version: null,
    });
    expect(await receipts()).toEqual(before);
    expect(swaps).toEqual([]);
    expect(calls).toEqual([]);
    const candidate = await fixture.add("new-model", 4);
    const confirm = await host.bind(candidate, 0, false);
    expect(confirm.statusCode).toBe(409);
    expect(confirm.body).toContain("ai_hub_rebuild_required");
    const lease = (until: string | null) =>
      db
        .updateTable("projection_jobs")
        .set({ lease_until: until })
        .where("id", "=", "search-rebuild:system")
        .execute();
    await lease(new Date(Date.now() + 60000).toISOString());
    const blocked = await host.bind(candidate, 0);
    expect(blocked.statusCode, blocked.body).toBe(409);
    expect(blocked.body).toContain("ai_hub_rebuild_unavailable");
    await lease(null);
    const result = await host.bind(candidate, 0);
    expect(result.statusCode, result.body).toBe(202);
    expect(
      (await published(fixture, result.json().operationId)).old_model_id,
    ).toBe(oldId);
    expect(await host.service.semanticStatus()).toEqual({ status: "ready" });
  },
);
