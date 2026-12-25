import { getMarkdownText } from "@smartdoca/markdown";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { sql } from "kysely";
import type { DB } from "@db/index.js";
import { readSnapshot, transact } from "@db/transactions.js";
import { b64, restoreDocument } from "@core/modules/collaboration/documents.js";
import { restoreMarkdown } from "@core/modules/documents/codecs/markdown.js";
import { restoreSurface } from "@core/modules/documents/codecs/surfaces.js";
import {
  createResourceRunner,
  descendants,
  update,
  check,
} from "@core/modules/resources/context.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import {
  cursorFingerprint,
  decodePageCursor,
  encodePageCursor,
} from "@core/shared/cursor.js";
import { fail } from "@core/shared/errors.js";
import {
  createStorage,
  storageConfigForProfile,
  type StorageRuntime,
} from "../adapters/storage.js";
import { sendFileContent } from "../services/file-content.js";

const uuid = Type.String({ format: "uuid" });
const resourceParams = Type.Object({ id: uuid });
const administration = { tags: ["Administration"] };

const timestamp = Type.Optional(
  Type.String({ format: "date-time", maxLength: 40 }),
);
const listQuery = Type.Object(
  {
    kind: Type.Union([Type.Literal("library"), Type.Literal("document")]),
    q: Type.Optional(Type.String({ maxLength: 160 })),
    author: Type.Optional(Type.String({ maxLength: 160 })),
    format: Type.Optional(
      Type.Union([
        Type.Literal("rich_text"),
        Type.Literal("markdown"),
        Type.Literal("spreadsheet"),
        Type.Literal("presentation"),
        Type.Literal("canvas"),
      ]),
    ),
    createdFrom: timestamp,
    createdBefore: timestamp,
    updatedFrom: timestamp,
    updatedBefore: timestamp,
    sort: Type.Optional(
      Type.Union([
        Type.Literal("title"),
        Type.Literal("created_at"),
        Type.Literal("updated_at"),
      ]),
    ),
    order: Type.Optional(
      Type.Union([Type.Literal("asc"), Type.Literal("desc")]),
    ),
    libraryId: Type.Optional(uuid),
    parentId: Type.Optional(uuid),
    scope: Type.Optional(
      Type.Union([Type.Literal("allDocuments"), Type.Literal("books")]),
    ),
    status: Type.Optional(
      Type.Union([
        Type.Literal("active"),
        Type.Literal("trash"),
        Type.Literal("deleted"),
        Type.Literal("all"),
      ]),
    ),
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 1024 })),
  },
  { additionalProperties: false },
);

function literalPattern(value: string) {
  return "%" + value.replace(/[!%_]/g, "!$&") + "%";
}

function timeRange(start?: string, end?: string) {
  const from = start ? Date.parse(start) : undefined;
  const before = end ? Date.parse(end) : undefined;
  if (
    Number.isNaN(from) ||
    Number.isNaN(before) ||
    (from !== undefined && before !== undefined && from >= before)
  )
    fail(400, "invalid_admin_date_range", { code: "invalid_admin_date_range" });
  return {
    from: from === undefined ? undefined : new Date(from).toISOString(),
    before: before === undefined ? undefined : new Date(before).toISOString(),
  };
}

// A live page in a non-live library is inconsistent and must not be previewed.
// Book results are never normal documents, even in the administrator view.
function adminResources(db: DB, books = false) {
  return db
    .selectFrom("resources as r")
    .leftJoin("resources as library", "library.id", "r.library_id")
    .leftJoin("knowledge_books as book", "book.id", "r.id")
    .where("book.id", books ? "is not" : "is", null)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("knowledge_books as parentBook")
            .select("parentBook.id")
            .whereRef("parentBook.id", "=", "r.library_id"),
        ),
      ),
    )
    .where((eb) =>
      eb.or([
        eb("r.library_id", "is", null),
        eb.and([
          eb("library.id", "is not", null),
          eb.or([
            eb("library.deleted_at", "is", null),
            eb("r.deleted_at", "is not", null),
          ]),
        ]),
      ]),
    );
}

async function requireCurrentAdmin(db: DB, actor: Actor) {
  const user = await db
    .selectFrom("users")
    .select("admin")
    .where("id", "=", actor.id)
    .where("status", "=", "active")
    .executeTakeFirst();
  if (!user) fail(401, "登录已失效");
  if (!user.admin) fail(403, "需要系统管理员权限");
}

async function currentDocument(db: DB, id: string) {
  const doc = await adminResources(db)
    .select(["r.id", "r.owner_id", "r.title", "r.format"])
    .where("r.kind", "=", "document")
    .where("r.id", "=", id)
    .executeTakeFirst();
  if (!doc) fail(404, "文档不存在");
  return doc;
}

async function preview(
  db: DB,
  doc: Awaited<ReturnType<typeof currentDocument>>,
) {
  const saved = await db
    .selectFrom("document_states")
    .select("resource_id")
    .where("resource_id", "=", doc.id)
    .executeTakeFirst();
  if (!saved) return { format: "empty" as const };
  if (doc.format === "rich_text") {
    const loaded = await restoreDocument(db, doc.id);
    try {
      return { format: doc.format, value: loaded.runtime.getValue() };
    } finally {
      loaded.destroy();
    }
  }
  if (doc.format === "markdown") {
    const loaded = await restoreMarkdown(db, doc.id);
    try {
      return {
        format: doc.format,
        markdown: getMarkdownText(loaded.doc).toString(),
      };
    } finally {
      loaded.destroy();
    }
  }
  if (
    doc.format === "spreadsheet" ||
    doc.format === "canvas" ||
    doc.format === "presentation"
  ) {
    const { epochId, baseline, update } = await restoreSurface(
      db,
      doc.id,
      doc.format,
    );
    return {
      format: doc.format,
      surface: { format: doc.format, epochId, baseline, update: b64(update) },
    };
  }
  fail(409, "admin_document_preview_unsupported", {
    code: "admin_document_preview_unsupported",
  });
}

export function registerAdminDocumentView(
  api: FastifyInstance,
  db: DB,
  admin: (request: FastifyRequest) => Actor,
  runtime: StorageRuntime,
) {
  const storage = createStorage(runtime);
  api.get<{ Querystring: Static<typeof listQuery> }>(
    "/api/v1/admin/document-resources",
    {
      schema: {
        ...administration,
        summary:
          "Search documents, knowledge bases and knowledge books for administration",
        querystring: listQuery,
      },
    },
    async (req, reply) => {
      const actor = admin(req);
      const {
        kind,
        libraryId,
        parentId,
        cursor,
        format,
        scope,
        status = "active",
        sort = "title",
        order = "asc",
      } = req.query;
      if (
        (parentId && !libraryId) ||
        ((libraryId || format || scope === "allDocuments") &&
          kind !== "document") ||
        (scope === "books" && kind !== "library") ||
        (scope && libraryId)
      )
        fail(400, "invalid_admin_document_directory", {
          code: "invalid_admin_document_directory",
        });
      const q = req.query.q?.trim().toLowerCase() ?? "";
      const author = req.query.author?.trim().toLowerCase() ?? "";
      const created = timeRange(req.query.createdFrom, req.query.createdBefore);
      const updated = timeRange(req.query.updatedFrom, req.query.updatedBefore);
      const sortColumn = `r.${sort}` as const;
      const fingerprint = cursorFingerprint({
        actor: actor.id,
        kind,
        q,
        libraryId,
        parentId,
        author,
        created,
        updated,
        sort,
        order,
        scope,
        status,
        format,
      });
      const after = cursor ? decodePageCursor(cursor, fingerprint) : null;
      const authorPattern = literalPattern(author);
      const limit = 50;
      const result = await readSnapshot(db, async (tx) => {
        await requireCurrentAdmin(tx, actor);
        const rows = await adminResources(tx, scope === "books")
          .innerJoin("users as owner", "owner.id", "r.owner_id")
          .select([
            "r.id",
            "r.title",
            "r.format",
            "r.kind",
            "r.created_at",
            "r.version",
            sql<
              "active" | "trash" | "deleted"
            >`case when r.purged_at is not null then 'deleted' when r.deleted_at is not null then 'trash' else 'active' end`.as(
              "status",
            ),
            "r.updated_at",
            sql<string>`coalesce(nullif(owner.display_name, ''), owner.public_id, owner.login)`.as(
              "ownerName",
            ),
          ])
          .select((eb) =>
            eb
              .exists(
                eb
                  .selectFrom("resources as child")
                  .select("child.id")
                  .whereRef("child.library_id", "=", "r.library_id")
                  .whereRef("child.parent_id", "=", "r.id")
                  .$if(status === "active", (q) =>
                    q.where("child.deleted_at", "is", null),
                  ),
              )
              .as("hasChildren"),
          )
          .where("r.kind", "=", kind)
          .$if(status === "active", (q) => q.where("r.deleted_at", "is", null))
          .$if(status === "trash", (q) =>
            q
              .where("r.deleted_at", "is not", null)
              .where("r.purged_at", "is", null),
          )
          .$if(status === "deleted", (q) =>
            q.where("r.purged_at", "is not", null),
          )
          .$if(scope !== "allDocuments", (query) =>
            query.where(
              "r.library_id",
              libraryId ? "=" : "is",
              libraryId ?? null,
            ),
          )
          .$if(!!libraryId, (query) =>
            query.where("r.parent_id", parentId ? "=" : "is", parentId ?? null),
          )
          .$if(!!q, (query) =>
            query.where(
              sql<boolean>`lower(r.title) like ${literalPattern(q)} escape '!'`,
            ),
          )
          .$if(!!author, (query) =>
            query.where(sql<boolean>`(
            lower(owner.display_name) like ${authorPattern} escape '!' or
            lower(owner.public_id) like ${authorPattern} escape '!' or
            lower(owner.login) like ${authorPattern} escape '!'
          )`),
          )
          .$if(!!format, (query) => query.where("r.format", "=", format!))
          .$if(!!created.from, (query) =>
            query.where("r.created_at", ">=", created.from!),
          )
          .$if(!!created.before, (query) =>
            query.where("r.created_at", "<", created.before!),
          )
          .$if(!!updated.from, (query) =>
            query.where("r.updated_at", ">=", updated.from!),
          )
          .$if(!!updated.before, (query) =>
            query.where("r.updated_at", "<", updated.before!),
          )
          .$if(!!after, (query) =>
            query.where((eb) =>
              eb.or([
                eb(sortColumn, order === "asc" ? ">" : "<", after!.value),
                eb.and([
                  eb(sortColumn, "=", after!.value),
                  eb("r.id", ">", after!.id),
                ]),
              ]),
            ),
          )
          .orderBy(sortColumn, order)
          .orderBy("r.id")
          .limit(limit + 1)
          .execute();
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        return {
          items: page.map(({ hasChildren, ...row }) => ({
            ...row,
            hasChildren: Boolean(hasChildren),
          })),
          nextCursor:
            rows.length > limit && last
              ? encodePageCursor(fingerprint, last[sort], last.id)
              : null,
        };
      });
      reply.header("Cache-Control", "private, no-store");
      return result;
    },
  );
  const run = createResourceRunner(db);
  api.post<{ Params: { id: string }; Body: { version: number } }>(
    "/api/v1/admin/document-resources/:id/restore",
    {
      schema: {
        ...administration,
        summary:
          "Return a retained resource and same-batch descendants to trash",
        params: resourceParams,
        body: Type.Object(
          { version: Type.Integer({ minimum: 1 }) },
          { additionalProperties: false },
        ),
      },
    },
    async (req, reply) => {
      const actor = admin(req);
      const { id } = req.params;
      reply.header("Cache-Control", "private, no-store");
      return run(actor, [id], [id], async (ctx) => {
        await requireCurrentAdmin(ctx.tx, actor);
        const root = ctx.resources.find((row) => row.id === id);
        if (!root) fail(404, "内容不存在");
        check(root, req.body.version);
        if (!root.purged_at || !root.deleted_at)
          fail(409, "admin_resource_changed", {
            code: "admin_resource_changed",
          });
        const parent = ctx.resources.find(
          (row) => row.id === (root.parent_id ?? root.library_id),
        );
        if (parent?.purged_at)
          fail(409, "admin_restore_parent", { code: "admin_restore_parent" });
        const targets = descendants(ctx, root).filter(
          (row) =>
            row.purged_at &&
            row.deleted_at &&
            (row.id === id ||
              (root.delete_batch && row.delete_batch === root.delete_batch)),
        );
        for (const row of targets) await update(ctx, row, { purged_at: null });
        await securityAudit(
          ctx.tx,
          actor.id,
          root.owner_id,
          "admin.resource_returned_to_trash",
          {
            resourceId: id,
            resourceIds: targets.map((row) => row.id),
          },
        );
        return { ok: true, count: targets.length };
      });
    },
  );
  api.get<{ Params: { id: string } }>(
    "/api/v1/admin/document-resources/:id/preview",
    {
      schema: {
        ...administration,
        summary: "Read the current document for administration",
        params: resourceParams,
      },
    },
    async (req, reply) => {
      const actor = admin(req);
      const result = await transact(db, async (tx) => {
        await requireCurrentAdmin(tx, actor);
        const doc = await currentDocument(tx, req.params.id);
        const body = await preview(tx, doc);
        await securityAudit(
          tx,
          actor.id,
          doc.owner_id,
          "admin.document_viewed",
          { resourceId: doc.id },
        );
        return { ...body, id: doc.id, title: doc.title };
      });
      reply.header("Cache-Control", "private, no-store");
      return result;
    },
  );
  api.get<{
    Params: { id: string; assetId: string };
    Querystring: { download?: "1" };
  }>(
    "/api/v1/admin/document-resources/:id/assets/:assetId",
    {
      schema: {
        ...administration,
        summary:
          "Read an attachment bound to a current document for administration",
        params: Type.Object({ id: uuid, assetId: uuid }),
        querystring: Type.Object(
          { download: Type.Optional(Type.Literal("1")) },
          { additionalProperties: false },
        ),
      },
    },
    async (req, reply) => {
      const actor = admin(req);
      const { asset, profile } = await transact(db, async (tx) => {
        await requireCurrentAdmin(tx, actor);
        const doc = await currentDocument(tx, req.params.id);
        const asset = await tx
          .selectFrom("assets")
          .selectAll()
          .where("id", "=", req.params.assetId)
          .where("resource_id", "=", doc.id)
          .where("purpose", "=", "attachment")
          .where("deleted_at", "is", null)
          .executeTakeFirst();
        if (!asset) fail(404, "文件不存在");
        const profile = await tx
          .selectFrom("storage_profiles")
          .selectAll()
          .where("id", "=", asset.profile_id)
          .executeTakeFirstOrThrow();
        await securityAudit(
          tx,
          actor.id,
          doc.owner_id,
          "admin.document_asset_viewed",
          {
            resourceId: doc.id,
            assetId: asset.id,
          },
        );
        return { asset, profile };
      });
      reply.header("Cache-Control", "private, no-store");
      return sendFileContent(
        req,
        reply,
        storage,
        storageConfigForProfile(runtime, profile),
        asset,
        req.query.download === "1",
      );
    },
  );
}
