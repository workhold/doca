// Shared by the isolated production-build sidebar fixture.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";
import type { DB } from "../packages/db/src/index.js";

// The oracle uses neither the paged endpoint nor the client's sort/merge helpers.
export async function checkOutline(page: Page, db: DB, libraryId: string, expanded: string[] | "all") {
  const documents = await db.selectFrom("resources").select(["id", "parent_id", "title"])
    .where("library_id", "=", libraryId).where("kind", "=", "document").where("deleted_at", "is", null)
    .orderBy("tree_order").orderBy("created_at").orderBy("id").execute();
  const children = new Map<string | null, typeof documents>();
  for (const doc of documents) {
    const siblings = children.get(doc.parent_id) ?? [];
    siblings.push(doc);
    children.set(doc.parent_id, siblings);
  }
  const expected: typeof documents = [];
  function visit(parent: string | null) {
    for (const doc of children.get(parent) ?? []) {
      expected.push(doc);
      if (expanded === "all" || expanded.includes(doc.id)) visit(doc.id);
    }
  }
  visit(null);
  if (expanded === "all") assert.equal(expected.length, documents.length, "Unreachable fixture document");
  const actual = await page.locator(".document-tree .tree-row").evaluateAll((rows) => rows.map((row) => ({
    id: row.getAttribute("data-resource-id"),
    parent_id: row.parentElement!.parentElement!.querySelector(":scope > .tree-row")?.getAttribute("data-resource-id") ?? null,
    title: row.querySelector(".tree-link")!.getAttribute("title"),
  })));
  const ids = new Set(actual.map(({ id }) => id));
  const wanted = new Set(expected.map(({ id }) => id));
  assert.equal(ids.size, actual.length, "Duplicate document ID");
  assert.deepEqual(expected.filter(({ id }) => !ids.has(id)), [], "Missing documents");
  assert.deepEqual(actual.filter(({ id }) => !id || !wanted.has(id)), [], "Unexpected documents");
  expected.forEach((doc, i) => assert.deepEqual(actual[i], doc, "Wrong parent, title or position at row " + i));
  return actual.length;
}

export async function checkWideLibrary(
  page: Page, db: DB, origin: string, libraryId: string, templateId: string, setPolicy: () => Promise<void>,
) {
  const template = await db.selectFrom("resources").selectAll().where("id", "=", templateId).executeTakeFirstOrThrow();
  async function siblings(parent: string | null, count: number) {
    // Force the ID tie breaker across multiple cursors, including duplicate titles.
    const rows = Array.from({ length: count }, () => randomUUID()).sort().map((id, i) => ({
      ...template, id, library_id: libraryId, parent_id: parent, tree_order: 10, title: "Document " + (i % 17),
    }));
    for (let i = 0; i < count; i += 25) await db.insertInto("resources").values(rows.slice(i, i + 25)).execute();
    return rows.map(({ id }) => id);
  }
  const roots = await siblings(null, 302);
  const parent = roots.at(-1)!;
  const middle = await siblings(parent, 202);
  const ancestor = middle.at(-1)!;
  const leaves = await siblings(ancestor, 302);
  const selected = leaves.at(-1)!;
  const widths = [99, 100, 101, 200, 201, 1];
  const branches = roots.slice(0, widths.length);
  const groups: string[][] = [];
  for (const [index, width] of widths.entries()) groups.push(await siblings(branches[index]!, width));
  const source = branches.at(-1)!;
  const moved = groups.at(-1)![0]!;
  const tree = "/api/v1/resources/" + libraryId + "/tree";
  const row = (id: string) => page.locator('.document-tree .tree-row[data-resource-id="' + id + '"]');
  const toggle = (id: string) => row(id).locator(".tree-toggle").click();
  const loaded = (id: string) => row(id).waitFor({ state: "attached" });
  const requests: (string | null)[] = [];
  let holdSource = false;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === tree, async (route) => {
    const parentId = new URL(route.request().url()).searchParams.get("parentId");
    requests.push(parentId);
    if (holdSource && parentId === source) await held;
    await route.continue();
  });
  await page.goto(origin + "/#/r/" + selected);
  await row(selected).locator('[aria-current="page"]').waitFor();
  // The last ID in each list is already present in the path. Wait for the penultimate ID.
  await Promise.all([roots, middle, leaves].map((group) => loaded(group.at(-2)!)));
  const path = await checkOutline(page, db, libraryId, [parent, ancestor]);
  assert.equal(requests.length, 11);
  assert.equal(requests.some((id) => id && branches.includes(id)), false);

  for (const id of branches) await toggle(id);
  const waitForAll = () => Promise.all([...groups, roots, middle, leaves].map((group) => loaded(group.at(-1)!)));
  await waitForAll();
  const all = await checkOutline(page, db, libraryId, "all");
  for (const [index, id] of branches.entries()) {
    assert.equal(requests.filter((parentId) => id === parentId).length, Math.ceil(widths[index]! / 100));
  }
  await toggle(parent);
  const collapsed = await checkOutline(page, db, libraryId, branches);
  await toggle(parent);
  await loaded(selected);
  await checkOutline(page, db, libraryId, "all");
  await row(roots[200]!).locator(".tree-link").click();
  await row(roots[200]!).locator('[aria-current="page"]').waitFor();
  await checkOutline(page, db, libraryId, "all");
  await page.reload();
  await waitForAll();
  await checkOutline(page, db, libraryId, "all");

  // Simulate a slow old branch while the refreshed roots report that its only child moved.
  await db.updateTable("resources").set({ parent_id: null, tree_order: 1, title: "Moved to root" })
    .where("id", "=", moved).execute();
  await db.updateTable("resources").set({ title: "Refreshed root" }).where("id", "=", source).execute();
  holdSource = true;
  try {
    await setPolicy();
    await row(source).locator('.tree-link[title="Refreshed root"]').waitFor();
    await row(moved).locator('.tree-link[title="Moved to root"]').waitFor({ timeout: 5000 });
    await checkOutline(page, db, libraryId, "all");
    assert.equal(await row(source).locator(".tree-toggle").count(), 0);
  } finally {
    release();
  }
  const afterMove = await checkOutline(page, db, libraryId, "all");

  // Keep the total constant while one branch grows past a page boundary and another shrinks.
  const added = randomUUID();
  const removed = groups[2]![0]!;
  await db.insertInto("resources").values({
    ...template, id: added, library_id: libraryId, parent_id: branches[1]!, tree_order: 20, title: "New page",
  }).execute();
  await db.updateTable("resources").set({ deleted_at: template.created_at }).where("id", "=", removed).execute();
  await setPolicy();
  await loaded(added);
  await row(removed).waitFor({ state: "detached" });
  const afterReplacement = await checkOutline(page, db, libraryId, "all");
  assert.equal(afterReplacement, all);
  return { path, all, collapsed, afterMove, afterReplacement };
}
