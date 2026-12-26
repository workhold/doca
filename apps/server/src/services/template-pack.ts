import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { locales, type Locale } from "@doca/i18n";
import { initialLanguages } from "./template-origins.js";
import { transact, type DB, type Schema } from "@db/index.js";
import { fail } from "@core/shared/errors.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { validateImport } from "@core/modules/documents/import.js";
import {
  assertTemplateContent,
  TEMPLATE_FORMATS,
} from "@core/modules/templates/templates.js";
import { templatePreview } from "./template-preview.js";

export const format = z.enum(TEMPLATE_FORMATS);
export const definition = z
  .object({
    title: z.string().trim().min(1).max(160),
    format,
    category: z.string().trim().max(60),
    summary: z.string().trim().max(500),
    content: z.unknown(),
  })
  .strict();
export type Row = Schema["local_templates"];

const now = () => new Date().toISOString();
export async function prepare(def: z.infer<typeof definition>) {
  validateImport(def.content);
  await assertTemplateContent(def.format, def.content);
  const content = JSON.stringify(def.content);
  if (Buffer.byteLength(content) > 760 * 1024 || content.includes("material:"))
    fail(400, "invalid_template_content");
  return {
    ...def,
    content,
    preview: templatePreview(def.format, def.title, def.content, def.category),
  };
}
export function fresh(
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
export async function update(db: DB, row: Row, values: Partial<Row>) {
  const result = await db
    .updateTable("local_templates")
    .set({ ...values, revision: row.revision + 1, updated_at: now() })
    .where("id", "=", row.id)
    .where("revision", "=", row.revision)
    .where("state", "=", row.state)
    .executeTakeFirst();
  if (!result.numUpdatedRows) fail(409, "template_changed");
}

export const sourceId = z.uuidv4().toLowerCase();
const identity = {
  id: sourceId,
  edition: z.number().int().positive().max(2147483647),
};
const distinct = (items: { id: string }[]) =>
  new Set(items.map((t) => t.id)).size === items.length;
export const packSchema = z.strictObject({
  version: z.literal(2),
  templates: z
    .array(definition.extend(identity))
    .min(1)
    .max(50)
    .refine(distinct),
});
export const manifestSchema = z.strictObject({
  version: z.literal(2),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  templates: z
    .array(
      z.strictObject({ ...identity, format, title: definition.shape.title }),
    )
    .min(1)
    .max(50)
    .refine(distinct),
});
export const language = z.enum(locales);
export const releaseSchema = manifestSchema
  .extend({
    locale: language,
    tag: z.string().max(50),
  })
  .refine(
    (m) =>
      m.tag.startsWith(m.locale + "-v") &&
      /^2\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(m.tag.slice(m.locale.length + 2)),
  );
export const cacheId = (locale: Locale) => "official:" + locale;

export async function knownTemplates(db: DB) {
  const checks = await db
    .selectFrom("template_checks")
    .select(["id", "manifest"])
    .where("id", "in", locales.map(cacheId))
    .execute();
  const known = new Map<string, { locale: Locale; format?: string }>();
  for (const [id, locale] of initialLanguages) known.set(id, { locale });
  for (const row of checks) {
    if (!row.manifest) continue;
    const index = releaseSchema.parse(JSON.parse(row.manifest));
    if (row.id !== cacheId(index.locale)) fail(409, "invalid_template_pack");
    for (const { id, format } of index.templates) {
      const prev = known.get(id);
      if (prev && prev.locale !== index.locale)
        fail(409, "invalid_template_pack");
      known.set(id, { locale: index.locale, format });
    }
  }
  return known;
}

const hash = (values: unknown[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
function digest({
  format,
  title,
  category,
  summary,
  content,
}: Pick<Row, "format" | "title" | "category" | "summary" | "content">) {
  return hash([format, title, category, summary, content]);
}
export async function checkAdmin(db: DB, actor: Actor) {
  const user = await db
    .selectFrom("users")
    .select(["admin", "status"])
    .where("id", "=", actor.id)
    .executeTakeFirst();
  if (!user?.admin || user.status !== "active") fail(403, "admin_required");
}

// A customized copy is exported as the local author's own edition. It cannot
// impersonate a newer upstream release or suppress future upstream updates.
export function exportIdentity(row: Row, source?: Schema["template_sources"]) {
  return source && source.digest === digest(row)
    ? { id: source.source_id, edition: source.edition }
    : { id: row.id, edition: row.revision };
}

export async function applyPack(
  db: DB,
  actor: Actor,
  pack: z.infer<typeof packSchema>,
  approved: string[],
  locale: Locale,
) {
  const entries: {
    id: string;
    edition: number;
    fields: Awaited<ReturnType<typeof prepare>>;
    checksum: string;
  }[] = [];
  for (const { id, edition, ...definition } of pack.templates) {
    const fields = await prepare(definition);
    entries.push({ id, edition, fields, checksum: digest(fields) });
  }
  return transact(db, async (tx) => {
    await checkAdmin(tx, actor);
    const known = await knownTemplates(tx);
    const ids = entries.map((e) => e.id);
    const sources = await tx
      .selectFrom("template_sources")
      .selectAll()
      .where("source_id", "in", ids)
      .execute();
    const rows = await tx
      .selectFrom("local_templates")
      .selectAll()
      .where("id", "in", [...ids, ...sources.map((s) => s.template_id)])
      .where("state", "in", ["published", "draft", "archived", "removed"])
      .execute();
    const conflicts = [];
    const writes: (() => Promise<void>)[] = [];
    let added = 0,
      updated = 0;
    for (const { id, edition, fields, checksum } of entries) {
      const source = sources.find((s) => s.source_id === id);
      const origin = known.get(id);
      if (
        (source?.locale && source.locale !== locale) ||
        (origin && origin.locale !== locale) ||
        (origin?.format && origin.format !== fields.format)
      )
        fail(400, "template_language_mismatch");
      const row = rows.find((r) => r.id === (source?.template_id ?? id));
      if (source && !row) fail(409, "template_changed");
      if (row) {
        if (row.state === "removed") continue;
        if (row.format !== fields.format) fail(400, "invalid_template_target");
        if (edition <= (source?.edition ?? row.revision)) continue;
        if (
          !source &&
          (await tx
            .selectFrom("template_sources")
            .select("source_id")
            .where("template_id", "=", row.id)
            .executeTakeFirst())
        )
          fail(409, "template_changed");
        if (!source || source.digest !== digest(row)) {
          const token = hash([
            locale,
            row.id,
            row.revision,
            id,
            edition,
            checksum,
          ]);
          conflicts.push({ id, title: row.title, token });
        }
        updated++;
      } else added++;
      writes.push(async () => {
        const item = row ?? fresh(actor.id, "draft", fields);
        if (row) await update(tx, row, fields);
        else await tx.insertInto("local_templates").values(item).execute();
        if (source) {
          const result = await tx
            .updateTable("template_sources")
            .set({ edition, digest: checksum, locale })
            .where("source_id", "=", id)
            .where("edition", "=", source.edition)
            .executeTakeFirst();
          if (!result.numUpdatedRows) fail(409, "template_changed");
        } else {
          const result = await tx
            .insertInto("template_sources")
            .values({
              source_id: id,
              locale,
              template_id: item.id,
              edition,
              digest: checksum,
            })
            .onConflict((c) => c.doNothing())
            .executeTakeFirst();
          if (!result.numInsertedOrUpdatedRows) fail(409, "template_changed");
        }
      });
    }
    if (
      approved.length &&
      (approved.length !== conflicts.length ||
        conflicts.some((c) => !approved.includes(c.token)))
    )
      fail(409, "template_changed");
    if (conflicts.length && !approved.length) return { conflicts };
    for (const write of writes) await write();
    return {
      added,
      updated,
      skipped: entries.length - writes.length,
      count: writes.length,
    };
  });
}
