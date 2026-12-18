import { sql, type Transaction } from "kysely";
import type { DB, Resource, Schema } from "../../../../db/src/index.js";
import { readSnapshot } from "../../../../db/src/transactions.js";
import { cursorFingerprint, decodePageCursor, encodePageCursor } from "../../shared/cursor.js";
import { fail } from "../../shared/errors.js";
import type { LibraryTreeNode, LibraryTreePage } from "../../shared/library-directory.js";
import { canRemoveResource, label, permission } from "../access/policy.js";
import { accessContext, accessibleQuery, authorize } from "../access/queries.js";
import { resourceAccessState } from "../access/resource-access-state.js";
import type { Actor } from "../identity/passwords.js";

const pageSize = 100;

function liveLibraryDocuments(tx: Transaction<Schema>, libraryId: string) {
  return tx.selectFrom("resources as r")
    .where("r.library_id", "=", libraryId)
    .where("r.kind", "=", "document")
    .where("r.deleted_at", "is", null);
}

async function requireLibrary(tx: Transaction<Schema>, actor: Actor | null, libraryId: string) {
  const access = await authorize(tx, actor, libraryId);
  if (access.resource.kind !== "library") fail(404, "知识库不存在或无权访问");
}

function directoryNode(
  r: Resource,
  { actor, resources, grants, activeUserIds }: Awaited<ReturnType<typeof accessContext>>,
  hasChildren: boolean,
): LibraryTreeNode {
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    format: r.format,
    library_id: r.library_id,
    parent_id: r.parent_id,
    tree_order: r.tree_order ?? 0,
    created_at: r.created_at,
    updated_at: r.updated_at,
    role: label(permission(r, actor, resources, grants)),
    access_mode: r.access_mode,
    access_state: resourceAccessState(r, resources, grants, activeUserIds),
    can_remove: canRemoveResource(r, actor, resources, grants),
    version: r.version,
    hasChildren,
  };
}

export function createLibraryDirectory(db: DB) {
  return {
    libraryTreePage(
      actor: Actor | null,
      libraryId: string,
      { parentId, cursor }: { parentId?: string; cursor?: string },
    ): Promise<LibraryTreePage> {
      return readSnapshot(db, async (tx) => {
        await requireLibrary(tx, actor, libraryId);
        const documents = liveLibraryDocuments(tx, libraryId);
        // Outline access comes from the library. A document can be a directory node without being readable.
        if (parentId && !await documents.select("r.id").where("r.id", "=", parentId).executeTakeFirst())
          fail(404, "目录节点不存在");
        let query = parentId
          ? documents.where("r.parent_id", "=", parentId)
          : documents.where("r.parent_id", "is", null);
        const fingerprint = cursorFingerprint({
          kind: "library-tree", actor: actor?.id ?? null, libraryId, parentId: parentId ?? null,
        });
        if (cursor) {
          const decoded = decodePageCursor(cursor, fingerprint);
          const [order, createdAt] = decoded.value.split("\t");
          const treeOrder = Number(order);
          if (!order || !Number.isSafeInteger(treeOrder) || !createdAt || createdAt.length > 32)
            fail(400, "分页游标无效，请重新查询");
          query = query.where(
            sql<boolean>`(r.tree_order, r.created_at, r.id) > (${treeOrder}, ${createdAt}, ${decoded.id})`,
          );
        }
        const rows = await query.select(["r.id", "r.tree_order", "r.created_at"])
          .select(({ exists, selectFrom }) => exists(
            selectFrom("resources as child").select("child.id")
              .whereRef("child.parent_id", "=", "r.id")
              .where("child.library_id", "=", libraryId)
              .where("child.kind", "=", "document")
              .where("child.deleted_at", "is", null),
          ).as("has_children"))
          .orderBy("r.tree_order").orderBy("r.created_at").orderBy("r.id")
          .limit(pageSize + 1).execute();
        const page = rows.slice(0, pageSize);
        if (!page.length) return { items: [], nextCursor: null };
        const access = await accessContext(tx, actor, page.map((r) => r.id));
        const byId = new Map(access.resources.map((r) => [r.id, r]));
        const last = page.at(-1)!;
        return {
          items: page.map((r) => directoryNode(byId.get(r.id)!, access, Boolean(r.has_children))),
          nextCursor: rows.length > pageSize
            ? encodePageCursor(fingerprint, `${last.tree_order}\t${last.created_at}`, last.id)
            : null,
        };
      });
    },

    libraryTreePath(actor: Actor | null, libraryId: string, documentId: string) {
      return readSnapshot(db, async (tx) => {
        await requireLibrary(tx, actor, libraryId);
        const access = await authorize(tx, actor, documentId);
        const byId = new Map(access.resources.map((r) => [r.id, r]));
        const leaf = access.resource;
        const leafChildren = await liveLibraryDocuments(tx, libraryId)
          .select("r.id").where("r.parent_id", "=", leaf.id).executeTakeFirst();
        const items: LibraryTreeNode[] = [];
        const seen = new Set<string>();
        let current: Resource | undefined = leaf;
        while (current) {
          if (current.kind !== "document" || current.library_id !== libraryId ||
              current.deleted_at || seen.has(current.id))
            fail(404, "目录路径不存在");
          seen.add(current.id);
          items.push(directoryNode(current, access, items.length > 0 || !!leafChildren));
          if (!current.parent_id) return { items: items.reverse() };
          current = byId.get(current.parent_id);
        }
        fail(404, "目录路径不存在");
      });
    },

    libraryTreeEntry(actor: Actor | null, libraryId: string, languageTag: string) {
      return readSnapshot(db, async (tx) => {
        await requireLibrary(tx, actor, libraryId);
        const readable = liveLibraryDocuments(tx, libraryId)
          .where(accessibleQuery(sql.ref("r.id"), actor))
          .select(["r.id", "r.title", "r.parent_id"]);
        const roots = await tx.with("readable", () => readable)
          .selectFrom("readable as node")
          .leftJoin("readable as parent", "parent.id", "node.parent_id")
          .where("parent.id", "is", null)
          .select(["node.id", "node.title"])
          .execute();
        const collator = new Intl.Collator(languageTag);
        const first = roots.reduce<(typeof roots)[number] | undefined>((best, node) => {
          if (!best) return node;
          const compare = collator.compare(node.title, best.title) || node.id.localeCompare(best.id);
          return compare < 0 ? node : best;
        }, undefined);
        return { id: first?.id ?? null };
      });
    },
  };
}
