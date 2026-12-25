import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { readSnapshot, transact, type DB, type Schema } from "@db/index.js";
import { authorize, activeActor } from "@core/modules/access/queries.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { createPublicDocumentReads } from "@core/modules/documents/public-read.js";
import { validateImport } from "@core/modules/documents/import.js";
import { resourceRequest } from "@core/modules/creation-resources/document-template.js";
import {
  assertTemplateContent,
  TEMPLATE_FORMATS,
} from "@core/modules/templates/templates.js";
import { fail } from "@core/shared/errors.js";
import { templatePreview } from "../services/template-preview.js";

const format = z.enum(TEMPLATE_FORMATS);
const definition = z
  .object({
    title: z.string().trim().min(1).max(160),
    format,
    category: z.string().trim().max(60),
    summary: z.string().trim().max(500),
    content: z.unknown(),
  })
  .strict();
const version = z
  .object({ id: z.string().uuid(), revision: z.number().int().positive() })
  .strict();
const listInput = z
  .object({
    scope: z.enum(["personal", "system", "reviews"]),
    format: format.optional(),
    offset: z.number().int().min(0).max(1000000).default(0),
    query: z.string().trim().max(160).default(""),
  })
  .strict();
const metadata = [
  "id",
  "revision",
  "owner_id",
  "format",
  "state",
  "title",
  "category",
  "summary",
  "updated_at",
  "preview",
] as const;
type Row = Schema["local_templates"];
type Auth = (req: FastifyRequest) => Actor;
const now = () => new Date().toISOString();
async function prepare(def: z.infer<typeof definition>) {
  validateImport(def.content);
  await assertTemplateContent(def.format, def.content);
  const content = JSON.stringify(def.content);
  if (Buffer.byteLength(content) > 760 * 1024 || content.includes("material:"))
    fail(400, "invalid_template_content");
  return {
    ...def,
    content,
    preview: templatePreview(def.format, def.title, def.content),
  };
}
function fresh(
  owner_id: string,
  state: Row["state"],
  fields: Awaited<ReturnType<typeof prepare>>,
): Row {
  return {
    ...fields,
    id: randomUUID(),
    owner_id,
    state,
    revision: 1,
    updated_at: now(),
  };
}
const system = ["published", "draft", "archived"] as const;
async function access(db: DB, actor: Actor, ref: z.infer<typeof version>) {
  const row = await db
    .selectFrom("local_templates")
    .selectAll()
    .where("id", "=", ref.id)
    .executeTakeFirst();
  if (
    !row ||
    row.state === "removed" ||
    (row.state === "personal" ? row.owner_id !== actor.id : !actor.admin)
  )
    fail(404, "template_unavailable");
  if (row.revision !== ref.revision) fail(409, "template_changed");
  return row;
}
async function update(db: DB, row: Row, values: Partial<Row>) {
  const result = await db
    .updateTable("local_templates")
    .set({ ...values, revision: row.revision + 1, updated_at: now() })
    .where("id", "=", row.id)
    .where("revision", "=", row.revision)
    .where("state", "=", row.state)
    .executeTakeFirst();
  if (!result.numUpdatedRows) fail(409, "template_changed");
}
export function registerTemplateLibrary(
  api: FastifyInstance,
  db: DB,
  authenticated: Auth,
  admin: Auth,
) {
  const root = "/api/v1/template-library/";
  api.post(root + "snapshot", async (req) => {
    const a = authenticated(req);
    const { id } = z.object({ id: z.string().uuid() }).strict().parse(req.body);
    return readSnapshot(db, async (tx) => {
      const { resource } = await authorize(tx, a, id, "edit_content");
      const snapshot = await createPublicDocumentReads(tx).readSnapshot(
        resourceRequest(a),
        { documentId: id },
      );
      if (snapshot.assets.length) fail(400, "template_assets_unsupported");
      const def = definition.parse({
        format: snapshot.format,
        title: resource.title,
        category: "",
        summary: "",
        content: snapshot.content,
      });
      await assertTemplateContent(def.format, def.content);
      validateImport(def.content);
      return def;
    });
  });
  api.post(root + "list", async (req) => {
    const a = authenticated(req);
    const input = listInput.parse(req.body);
    if (input.scope !== "personal") admin(req);
    let q = db.selectFrom("local_templates");
    if (input.scope === "personal")
      q = q.where("state", "=", "personal").where("owner_id", "=", a.id);
    else if (input.scope === "reviews") q = q.where("state", "=", "submission");
    else q = q.where("state", "in", system);
    if (input.format) q = q.where("format", "=", input.format);
    if (input.query) q = q.where("title", "like", "%" + input.query + "%");
    const rows = await q
      .select(metadata)
      .orderBy("updated_at", "desc")
      .orderBy("id")
      .offset(input.offset)
      .limit(13)
      .execute();
    const page = rows.slice(0, 12);
    const reviews =
      page.length && input.scope !== "system"
        ? await db
            .selectFrom("template_reviews")
            .where(
              input.scope === "personal" ? "template_id" : "id",
              "in",
              page.map((r) => r.id),
            )
            .selectAll()
            .orderBy("revision", "desc")
            .execute()
        : [];
    const authors =
      page.length && input.scope === "reviews"
        ? await db
            .selectFrom("users")
            .select(["id", "display_name"])
            .where(
              "id",
              "in",
              page.map((r) => r.owner_id),
            )
            .execute()
        : [];
    return {
      more: rows.length > 12,
      items: page.map((row) => {
        const review = reviews.find((r) =>
          input.scope === "personal"
            ? r.template_id === row.id
            : r.id === row.id,
        );
        return {
          ...row,
          author: authors.find((u) => u.id === row.owner_id)?.display_name,
          review: review && {
            state: review.state,
            reason: review.reason,
            revision: review.revision,
          },
        };
      }),
    };
  });
  api.post(root + "read", async (req) => {
    const row = await access(db, authenticated(req), version.parse(req.body));
    return { content: JSON.parse(row.content) };
  });
  api.post(root + "save", { bodyLimit: 1024 * 1024 }, async (req) => {
    const a = authenticated(req);
    const { scope, template, ref } = z
      .object({
        scope: z.enum(["personal", "system"]),
        template: definition,
        ref: version.optional(),
      })
      .strict()
      .parse(req.body);
    if (scope === "system") admin(req);
    const fields = await prepare(template);
    const state = scope === "personal" ? "personal" : "draft";
    return transact(db, async (tx) => {
      await activeActor(tx, a);
      if (ref) {
        const row = await access(tx, a, ref);
        if (
          row.format !== fields.format ||
          row.state === "submission" ||
          (state === "personal") !== (row.state === "personal")
        )
          fail(400, "invalid_template_target");
        await update(tx, row, { ...fields, state });
        return { id: row.id };
      }
      const row = fresh(a.id, state, fields);
      await tx.insertInto("local_templates").values(row).execute();
      return { id: row.id };
    });
  });
  api.post(root + "import", { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const a = admin(req);
    const input = z
      .object({
        version: z.literal(1),
        templates: z.array(definition).min(1).max(50),
      })
      .strict()
      .parse(req.body);
    const rows: Row[] = [];
    for (const def of input.templates)
      rows.push(fresh(a.id, "draft", await prepare(def)));
    await transact(db, async (tx) => {
      await tx.insertInto("local_templates").values(rows).execute();
    });
    return { count: rows.length };
  });
  api.post(root + "action", async (req) => {
    const a = authenticated(req);
    const { action, ref, reason } = z
      .object({
        action: z.enum([
          "submit",
          "publish",
          "archive",
          "remove",
          "approve",
          "reject",
          "copy",
        ]),
        ref: version,
        reason: z.string().trim().max(500).default(""),
      })
      .strict()
      .parse(req.body);
    if (["approve", "reject", "publish", "archive"].includes(action))
      admin(req);
    return transact(db, async (tx) => {
      await activeActor(tx, a);
      const row = await access(tx, a, ref);
      const insert = async (state: Row["state"]) => {
        const item = {
          ...row,
          id: randomUUID(),
          state,
          revision: 1,
          updated_at: now(),
        };
        await tx.insertInto("local_templates").values(item).execute();
        return item.id;
      };
      if (row.state === "submission") {
        if (action !== "approve" && action !== "reject")
          fail(400, "invalid_template_action");
        if (action === "reject" && !reason) fail(400, "review_reason_required");
        const review = await tx
          .updateTable("template_reviews")
          .where("id", "=", row.id)
          .where("state", "=", "pending")
          .set({
            state: action === "approve" ? "approved" : "rejected",
            reviewer_id: a.id,
            reason,
            reviewed_at: now(),
          })
          .executeTakeFirst();
        if (!review.numUpdatedRows) fail(409, "template_changed");
        if (action === "approve") await insert("published");
      } else if (action === "submit" && row.state === "personal") {
        const prior = await tx
          .selectFrom("template_reviews")
          .select(["state", "revision"])
          .where("template_id", "=", row.id)
          .orderBy("revision", "desc")
          .executeTakeFirst();
        if (
          prior &&
          (prior.state === "pending" ||
            (prior.state === "approved" && prior.revision === row.revision))
        )
          fail(409, "template_already_submitted");
        await update(tx, row, {});
        const id = await insert("submission");
        await tx
          .insertInto("template_reviews")
          .values({
            id,
            template_id: row.id,
            state: "pending",
            reason: "",
            revision: row.revision + 1,
            submitted_at: now(),
            reviewer_id: null,
            reviewed_at: null,
          })
          .execute();
      } else if (action === "copy")
        await insert(row.state === "personal" ? "personal" : "draft");
      else if (action === "remove") await update(tx, row, { state: "removed" });
      else if (action === "archive" && row.state === "published")
        await update(tx, row, { state: "archived" });
      else if (
        action === "publish" &&
        (row.state === "draft" || row.state === "archived")
      )
        await update(tx, row, { state: "published" });
      else fail(400, "invalid_template_action");
      return { ok: true };
    });
  });
}
