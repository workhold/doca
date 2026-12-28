import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openTestDatabase } from "./database.js";
import { createUser, type Actor } from "@core/modules/identity/passwords.js";
import { createContent } from "@core/workflows/resources.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import { fail } from "@core/shared/errors.js";
import { ragInput, type RagService } from "@server/services/rag/contract.js";
import * as knowledge from "@server/services/ai/knowledge-search.js";

let db: Awaited<ReturnType<typeof openTestDatabase>>, actor: Actor;
const input = ragInput.parse({ query: "sample" });
const toggle = async (enabled: boolean) =>
  db
    .updateTable("search_settings")
    .set({ rag_enabled: Number(enabled) })
    .where("id", "=", "system")
    .execute();
beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  actor = {
    ...(await createUser(
      db,
      {
        login: "reader",
        displayName: "Reader",
        password: "{{SECRET_n5liqdgs}}",
      },
      { bootstrap: true },
    )),
    admin: 1,
  };
});
afterEach(async () => {
  await db.destroy();
});
it("intersects DB-only assistant filters with the selected document IDs", async () => {
  const content = createContent(db);
  const doc = await content.create(actor, {
    kind: "document", format: "markdown", title: "Excellent feedback",
  });
  await content.create(actor, {
    kind: "document", format: "markdown", title: "Excellent feedback outside the selection",
  });
  const ctx = { actor, allowedResources: [doc.id], exactResources: true, writable: false };
  const filters = {
    query: "excellent", format: "markdown", ownerIds: [actor.id], scope: "owned", mode: "keyword",
  } as const;
  const input = knowledge.knowledgeSearchInput.parse(filters);
  expect(await knowledge.searchKnowledge(db, ctx, input)).toMatchObject({
    items: [{ id: doc.id }], engine: "database", mode: "keyword", nextOffset: null,
  });
  expect((await knowledge.searchKnowledge(db, ctx, { ...input, offset: 1 })).items).toEqual([]);
  const page = await knowledge.searchKnowledge(db, ctx, { ...input, offset: 100 },
    async () => ({ items: [{ id: doc.id }], nextCursor: "more" }));
  expect(page.nextOffset).toBe(101);
  expect((await knowledge.searchKnowledge(db, ctx, {
    ...input, format: "spreadsheet",
  })).items).toEqual([]);
  expect((await knowledge.searchKnowledge(db, {
    ...ctx, allowedResources: [],
  }, input)).items).toEqual([]);
});
it("keeps the existing DB-only path independent and never widens selected source scope", async () => {
  const doc = await createContent(db).create(actor, {
    kind: "document",
    format: "markdown",
    title: "Scope sample",
    markdown: "# Intro\n\nScope sample",
  });
  const ctx = {
    actor,
    allowedResources: [doc.id],
    exactResources: true,
    writable: false,
  };
  expect(
    (
      await knowledge.searchKnowledge(db, ctx, {
        query: "sample",
        mode: "keyword",
      })
    ).items.map((item) => item.id),
  ).toEqual([doc.id]);
  const retrieve = vi.fn<RagService["retrieve"]>(async () => ({ items: [] }));
  const rag = { retrieve, resolve: vi.fn() };
  await expect(
    knowledge.retrieveForAssistant(db, ctx, input, rag),
  ).rejects.toMatchObject({ status: 403 });
  expect(retrieve).not.toHaveBeenCalled();
  await toggle(true);
  await knowledge.retrieveForAssistant(db, ctx, input, rag);
  expect(retrieve).toHaveBeenCalledWith(
    actor,
    input,
    {
      documentIds: [doc.id],
      fileIds: [],
    },
    expect.objectContaining({ beforeSharing: expect.any(Function) }),
  );
  retrieve.mockClear();
  expect(
    await knowledge.retrieveForAssistant(
      db,
      { ...ctx, allowedResources: [] },
      input,
      rag,
    ),
  ).toEqual({ items: [] });
  expect(
    await knowledge.retrieveForAssistant(
      db,
      ctx,
      { ...input, sourceKind: "file" },
      rag,
    ),
  ).toEqual({ items: [] });
  expect(retrieve).not.toHaveBeenCalled();
});
it("rechecks a library selection if a readable document leaves it during retrieval", async () => {
  await toggle(true);
  const library = await createContent(db).create(actor, {
    kind: "library",
    title: "Selected",
    format: "rich_text",
  });
  const doc = await createContent(db).create(actor, {
    kind: "document",
    libraryId: library.id,
    title: "Sample",
    format: "markdown",
    markdown: "# Sample",
  });
  const rag: RagService = {
    async retrieve(_, __, scope) {
      expect(scope?.documentIds).toEqual([doc.id]);
      await db
        .updateTable("resources")
        .set({ library_id: null })
        .where("id", "=", doc.id)
        .execute();
      return {
        items: [
          {
            sourceKind: "document",
            sourceId: doc.id,
            format: "markdown",
            title: "Sample",
            text: "out of scope",
            score: 1,
            neighbor: false,
            anchor: {
              heading: "Sample",
              ordinal: 0,
              content_hash: "a".repeat(64),
              fingerprint: "b".repeat(16),
            },
          },
        ],
      };
    },
    resolve: vi.fn(),
  };
  await expect(
    knowledge.retrieveForAssistant(
      db,
      { actor, allowedResources: [library.id] },
      input,
      rag,
    ),
  ).rejects.toMatchObject({ status: 403 });
});
it("rechecks access after a provider call and when AI or outline policy changes", async () => {
  await toggle(true);
  const retrieve = vi.fn<RagService["retrieve"]>(async () => {
    await toggle(false);
    return { items: [] };
  });
  await expect(
    knowledge.retrieveForAssistant(db, { actor }, input, {
      retrieve,
      resolve: vi.fn(),
    }),
  ).rejects.toMatchObject({ status: 403 });
  expect(retrieve).toHaveBeenCalledOnce();
  await toggle(true);
  const id = (
    await createContent(db).create(actor, {
      title: "Read only",
      kind: "document",
      format: "markdown",
      markdown: "# Section",
    })
  ).id;
  const outline = await knowledge.outlineForAssistant(db, { actor }, id);
  expect(outline).toMatchObject({
    resourceId: id,
    title: "Section",
    format: "markdown",
    view: "outline",
  });
  expect(outline.outline).toBeTruthy();
  expect(outline).not.toHaveProperty("value");
  expect(outline).not.toHaveProperty("operations");
  await expect(
    knowledge.outlineForAssistant(db, { actor, allowedResources: [] }, id),
  ).rejects.toMatchObject({ status: 403 });
  for (const deny of ["document.outline", "ai.rag"]) {
    pluginServices(db).policies.set("deny", {
      id: "deny",
      async check({ action }) {
        if (action === deny) fail(403, "Denied");
      },
    });
    await expect(
      knowledge.outlineForAssistant(db, { actor }, id),
    ).rejects.toMatchObject({ status: 403 });
  }
});
