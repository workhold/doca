import type { DB, Schema } from "@db/index.js";
import type {
  CreationResourceCard,
  ResourceFilter,
} from "@smartdoca/plugin-contracts";
import type { TemplateProvider } from "@smartdoca/plugin-sdk/creation-resources";
import {
  documentTemplateType,
  nativeTemplateType,
} from "../creation-resources/document-template.js";
import { fail } from "../../shared/errors.js";
import { TEMPLATE_FORMATS } from "./content.js";

type Row = Schema["local_templates"];
const tag = (value: string) => "doca.templates.category." + value;
export function libraryProvider(
  db: DB,
  state: "personal" | "published",
): TemplateProvider {
  const personal = state === "personal";
  const id = personal ? "doca.templates.personal" : "doca.templates.system";
  const visible = (owner: string) => {
    let q = db.selectFrom("local_templates").where("state", "=", state);
    if (personal) q = q.where("owner_id", "=", owner);
    return q;
  };
  function filtered(owner: string, f: ResourceFilter) {
    const formats = TEMPLATE_FORMATS.filter(
      (format) =>
        (!f.contract ||
          (f.contract.id === documentTemplateType(format).id &&
            f.contract.version === 1)) &&
        (!f.contentType ||
          (f.contentType.id === nativeTemplateType(format).id &&
            f.contentType.version === nativeTemplateType(format).version)),
    );
    if (
      !formats.length ||
      f.tags?.some((t) => !t.startsWith(tag("")) || t === tag(""))
    )
      return visible(owner).where("id", "=", "");
    let q = visible(owner).where("format", "in", formats);
    for (const t of f.tags ?? [])
      q = q.where("category", "=", t.slice(tag("").length));
    return q;
  }
  function card(
    r: Pick<
      Row,
      | "id"
      | "title"
      | "summary"
      | "preview"
      | "category"
      | "updated_at"
      | "revision"
      | "format"
    >,
  ): CreationResourceCard {
    return {
      ref: { providerId: id, id: r.id, revision: String(r.revision) },
      title: r.title,
      summary: r.summary,
      preview: r.preview,
      tags: r.category ? [tag(r.category)] : [],
      updatedAt: r.updated_at,
      contract: documentTemplateType(r.format),
      contentType: nativeTemplateType(r.format),
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      license: "",
    };
  }
  const fields = [
    "id",
    "title",
    "summary",
    "category",
    "format",
    "updated_at",
    "revision",
  ] as const;
  return {
    id,
    pluginId: "doca.templates",
    version: 1,
    title: personal
      ? { zh: "我的模板", en: "My templates" }
      : { zh: "系统模板", en: "System templates" },
    contracts: TEMPLATE_FORMATS.map(documentTemplateType),
    contentTypes: TEMPLATE_FORMATS.map(nativeTemplateType),
    sorts: ["updated", "name"],
    async tags(c, f) {
      const rows = await filtered(c.principal.id, f)
        .select("category")
        .where("category", "!=", "")
        .distinct()
        .limit(100)
        .execute();
      return rows.map(({ category }) => ({
        id: tag(category),
        title: { zh: category, en: category },
      }));
    },
    async search(c, f) {
      const offset = Number(f.cursor),
        query = f.query?.trim().toLocaleLowerCase();
      // Match the registry's JS collation independently of the SQL database.
      const base = filtered(c.principal.id, f);
      if (!query && f.sort !== "name") {
        const rows = await base
          .select([...fields, "preview"])
          .orderBy("updated_at", "desc")
          .orderBy("id")
          .offset(offset)
          .limit(f.limit + 1)
          .execute();
        return {
          items: rows.slice(0, f.limit).map(card),
          nextCursor: rows.length > f.limit ? String(offset + f.limit) : null,
        };
      }
      const index = (await base.select(fields).execute())
        .filter(
          (r) =>
            !query ||
            [r.title, r.summary, r.category].some((v) =>
              v.toLocaleLowerCase().includes(query),
            ),
        )
        .sort(
          (a, b) =>
            (f.sort === "name"
              ? a.title.localeCompare(b.title)
              : b.updated_at.localeCompare(a.updated_at)) ||
            a.id.localeCompare(b.id),
        );
      const page = index.slice(offset, offset + f.limit);
      if (!page.length) return { items: [], nextCursor: null };
      const previews = await base
        .select([...fields, "preview"])
        .where(
          "id",
          "in",
          page.map((r) => r.id),
        )
        .execute();
      const items = page
        .map(
          (r) =>
            previews.find((p) => p.id === r.id && p.revision === r.revision) ??
            fail(409, "Template changed"),
        )
        .map(card);
      return {
        items,
        nextCursor:
          index.length > offset + f.limit ? String(offset + f.limit) : null,
      };
    },
    async describe(c, ref) {
      const row = await visible(c.principal.id)
        .select([...fields, "preview"])
        .where("id", "=", ref.id)
        .executeTakeFirst();
      return row && String(row.revision) === ref.revision ? card(row) : null;
    },
    async read(c, { ref }) {
      const row = await visible(c.principal.id)
        .select(["revision", "format", "content"])
        .where("id", "=", ref.id)
        .executeTakeFirst();
      if (!row || String(row.revision) !== ref.revision)
        fail(409, "Template unavailable");
      return {
        contract: documentTemplateType(row.format),
        contentType: nativeTemplateType(row.format),
        content: JSON.parse(row.content),
        assets: [],
      };
    },
  };
}
