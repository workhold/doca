import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { readSnapshot, transact, type DB } from "@db/index.js";
import { authorize, activeActor } from "@core/modules/access/queries.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { createPublicDocumentReads } from "@core/modules/documents/public-read.js";
import { validateImport } from "@core/modules/documents/import.js";
import { resourceRequest } from "@core/modules/creation-resources/document-template.js";
import { assertTemplateContent } from "@core/modules/templates/templates.js";
import { fail } from "@core/shared/errors.js";
import {
  definition,
  format,
  prepare,
  fresh,
  update,
  sourceId,
  applyPack,
  packSchema,
  language,
  knownTemplates,
  checkAdmin,
  exportIdentity,
  type Row,
} from "../services/template-pack.js";
import { initialLanguages } from "../services/template-origins.js";
import { createOfficialTemplates } from "../services/official-templates.js";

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
type Auth = (req: FastifyRequest) => Actor;
const now = () => new Date().toISOString();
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
export function registerTemplateLibrary(
  api: FastifyInstance,
  db: DB,
  authenticated: Auth,
  admin: Auth,
  options?: { fetch?: typeof fetch },
) {
  const root = "/api/v1/template-library/";
  const official = createOfficialTemplates(db, options?.fetch);
  let timer: ReturnType<typeof setInterval> | undefined;
  let monitoring: Promise<void> | undefined;
  function monitor() {
    monitoring ??= official
      .monitor()
      .catch(() => api.log.warn("Template check unavailable"))
      .finally(() => {
        monitoring = undefined;
      });
  }
  if (options)
    api.addHook("onReady", async () => {
      monitor();
      timer = setInterval(monitor, 60000);
      timer.unref();
    });
  api.addHook("preClose", async () => {
    clearInterval(timer);
    await official.close();
    await monitoring;
  });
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
    const sources =
      page.length && input.scope === "system"
        ? await db
            .selectFrom("template_sources")
            .select(["template_id", "source_id", "edition", "locale"])
            .where(
              "template_id",
              "in",
              page.map((r) => r.id),
            )
            .execute()
        : [];
    for (const source of sources)
      source.locale ??= initialLanguages.get(source.source_id) ?? null;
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
          source: sources.find((s) => s.template_id === row.id),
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
    const actor = authenticated(req);
    const ref = version.parse(req.body);
    return readSnapshot(db, async (tx) => {
      const row = await access(tx, actor, ref);
      const content = JSON.parse(row.content);
      if (row.state === "personal" || row.state === "submission")
        return { content };
      const source = await tx
        .selectFrom("template_sources")
        .selectAll()
        .where("template_id", "=", row.id)
        .executeTakeFirst();
      return { content, identity: exportIdentity(row, source) };
    });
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
  function parse<T>(schema: z.ZodType<T>, body: unknown) {
    const result = schema.safeParse(body);
    if (!result.success) fail(400, "invalid_template_pack");
    return result.data;
  }
  const importLanguage = (req: FastifyRequest) =>
    parse(z.strictObject({ locale: language }), req.query).locale;
  const confirmations = z
    .array(z.string().regex(/^[0-9a-f]{64}$/))
    .min(1)
    .max(50);
  api.post(root + "import", { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const actor = admin(req);
    return applyPack(
      db,
      actor,
      parse(packSchema, req.body),
      [],
      importLanguage(req),
    );
  });
  api.post(
    root + "import/confirm",
    { bodyLimit: 8 * 1024 * 1024 + 4096 },
    async (req) => {
      const actor = admin(req);
      const { pack, approved } = parse(
        z.strictObject({ pack: packSchema, approved: confirmations }),
        req.body,
      );
      if (Buffer.byteLength(JSON.stringify(pack)) > 8 * 1024 * 1024)
        fail(413, "invalid_template_content");
      return applyPack(db, actor, pack, approved, importLanguage(req));
    },
  );
  api.post(root + "link", async (req) => {
    const actor = admin(req);
    const { ref, id, locale } = parse(
      z.strictObject({ ref: version, id: sourceId, locale: language }),
      req.body,
    );
    return transact(db, async (tx) => {
      await checkAdmin(tx, actor);
      const row = await access(tx, actor, ref);
      if (row.state === "personal" || row.state === "submission")
        fail(400, "invalid_template_target");
      if (
        await tx
          .selectFrom("local_templates")
          .select("id")
          .where("id", "=", id)
          .executeTakeFirst()
      )
        fail(409, "template_changed");
      const known = (await knownTemplates(tx)).get(id);
      if (known && known.locale !== locale)
        fail(400, "template_language_mismatch");
      if (known?.format && known.format !== row.format)
        fail(400, "invalid_template_target");
      const result = await tx
        .insertInto("template_sources")
        .values({
          source_id: id,
          locale,
          template_id: row.id,
          edition: 0,
          digest: null,
        })
        .onConflict((c) => c.doNothing())
        .executeTakeFirst();
      if (!result.numInsertedOrUpdatedRows) fail(409, "template_changed");
      return { ok: true };
    });
  });
  api.post(root + "official/status", async (req) => {
    admin(req);
    const { force, locale } = parse(
      z.strictObject({ force: z.boolean(), locale: language }),
      req.body,
    );
    return official.status(locale, force);
  });
  api.post(root + "official/download", async (req) => {
    const actor = admin(req);
    const { approved, locale } = parse(
      z.strictObject({ approved: confirmations.optional(), locale: language }),
      req.body,
    );
    return applyPack(
      db,
      actor,
      await official.download(locale),
      approved ?? [],
      locale,
    );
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
