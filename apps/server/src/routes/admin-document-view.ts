import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type } from "@sinclair/typebox";
import { sql } from "kysely";
import type { DB } from "@db/index.js";
import { readSnapshot, transact } from "@db/transactions.js";
import { b64, restoreDocument } from "@core/modules/collaboration/documents.js";
import { restoreMarkdown } from "@core/modules/documents/codecs/markdown.js";
import { restoreSurface } from "@core/modules/documents/codecs/surfaces.js";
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

/** Eligible resources are in the live document workspace. */
function currentResources(db: DB) {
  return db
    .selectFrom("resources as r")
    .leftJoin("resources as library", "library.id", "r.library_id")
    .where("r.deleted_at", "is", null)
    .where((eb) =>
      eb.or([
        eb("r.library_id", "is", null),
        eb.and([
          eb("library.id", "is not", null),
          eb("library.deleted_at", "is", null),
        ]),
      ]),
    )
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom("knowledge_books as book")
            .select("book.id")
            .where((nested) =>
              nested.or([
                nested("book.id", "=", nested.ref("r.id")),
                nested("book.id", "=", nested.ref("r.library_id")),
              ]),
            ),
        ),
      ),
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
  const doc = await currentResources(db)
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
        markdown: loaded.doc.getText("markdown").toString(),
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
  api.get<{
    Querystring: {
      kind: "library" | "document";
      q?: string;
      libraryId?: string;
      parentId?: string;
      cursor?: string;
    };
  }>(
    "/api/v1/admin/document-resources",
    {
      schema: {
        ...administration,
        summary:
          "List current knowledge bases and documents for administration",
        querystring: Type.Object(
          {
            kind: Type.Union([
              Type.Literal("library"),
              Type.Literal("document"),
            ]),
            q: Type.Optional(Type.String({ maxLength: 160 })),
            libraryId: Type.Optional(uuid),
            parentId: Type.Optional(uuid),
            cursor: Type.Optional(
              Type.String({ minLength: 1, maxLength: 1024 }),
            ),
          },
          { additionalProperties: false },
        ),
      },
    },
    async (req, reply) => {
      const actor = admin(req);
      const { kind, libraryId, parentId, cursor } = req.query;
      if ((parentId && !libraryId) || (libraryId && kind !== "document"))
        fail(400, "invalid_admin_document_directory", {
          code: "invalid_admin_document_directory",
        });
      const q = req.query.q?.trim().toLowerCase() ?? "";
      const fingerprint = cursorFingerprint({
        actor: actor.id,
        kind,
        q,
        libraryId,
        parentId,
      });
      const after = cursor ? decodePageCursor(cursor, fingerprint) : null;
      const pattern = "%" + q.replace(/[!%_]/g, "!$&") + "%";
      const limit = 50;
      const result = await readSnapshot(db, async (tx) => {
        await requireCurrentAdmin(tx, actor);
        const rows = await currentResources(tx)
          .innerJoin("users as owner", "owner.id", "r.owner_id")
          .select([
            "r.id",
            "r.title",
            "r.format",
            "r.kind",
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
                  .where("child.deleted_at", "is", null),
              )
              .as("hasChildren"),
          )
          .where("r.kind", "=", kind)
          .where("r.library_id", libraryId ? "=" : "is", libraryId ?? null)
          .$if(!!libraryId, (query) =>
            query.where("r.parent_id", parentId ? "=" : "is", parentId ?? null),
          )
          .$if(!!q, (query) =>
            query.where(
              sql<boolean>`lower(r.title) like ${pattern} escape '!'`,
            ),
          )
          .$if(!!after, (query) =>
            query.where((eb) =>
              eb.or([
                eb("r.title", ">", after!.value),
                eb.and([
                  eb("r.title", "=", after!.value),
                  eb("r.id", ">", after!.id),
                ]),
              ]),
            ),
          )
          .orderBy("r.title")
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
              ? encodePageCursor(fingerprint, last.title, last.id)
              : null,
        };
      });
      reply.header("Cache-Control", "private, no-store");
      return result;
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
