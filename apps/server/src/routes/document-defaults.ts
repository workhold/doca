import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DB } from "@db/index.js";
import { transact } from "@db/transactions.js";
import { fail } from "@core/shared/errors.js";
import { securityAudit } from "@core/modules/identity/accounts.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import {
  createTemplatesService,
  resourceRefSchema,
  templateProviderGuard,
} from "@core/modules/creation-resources/service.js";
import {
  documentTemplateType,
  nativeTemplateType,
  resourceRequest,
} from "@core/modules/creation-resources/document-template.js";

const settingsId = "document-template-defaults";
const formatSchema = z.enum(["rich_text", "spreadsheet", "presentation"]);
type Format = z.infer<typeof formatSchema>;
const configSchema = z
  .object({
    rich_text: resourceRefSchema.nullable(),
    spreadsheet: resourceRefSchema.nullable(),
    presentation: resourceRefSchema.nullable(),
  })
  .strict();
const lookup = z
  .object({
    format: formatSchema,
    revision: z.number().int().nonnegative(),
  })
  .strict();
const update = lookup.extend({ ref: resourceRefSchema.nullable() });

async function read(db: DB) {
  const row = await db
    .selectFrom("account_settings")
    .select(["revision", "config"])
    .where("id", "=", settingsId)
    .executeTakeFirst();
  if (!row)
    return {
      revision: 0,
      config: { rich_text: null, spreadsheet: null, presentation: null },
    };
  return {
    revision: row.revision,
    config: configSchema.parse(JSON.parse(row.config)),
  };
}

export function registerDocumentDefaults(
  api: FastifyInstance,
  db: DB,
  auth: (req: FastifyRequest) => Actor,
  admin: (req: FastifyRequest) => Actor,
) {
  const templates = createTemplatesService(db);
  async function resolve(
    actor: Actor,
    format: Format,
    ref: z.infer<typeof resourceRefSchema>,
  ) {
    const card = await templates.describe(resourceRequest(actor), ref);
    const contract = documentTemplateType(format);
    const content = nativeTemplateType(format);
    if (
      card.contract.id !== contract.id ||
      card.contract.version !== contract.version ||
      card.contentType.id !== content.id ||
      card.contentType.version !== content.version ||
      card.parameters.required?.length ||
      Object.keys(card.parameters.properties ?? {}).length
    )
      fail(400, "Template cannot be used as a document default");
    return card.title;
  }

  api.get("/api/v1/admin/document-defaults", async (req, reply) => {
    const actor = admin(req);
    reply.header("Cache-Control", "no-store");
    const { config, revision } = await read(db);
    const titles: Partial<Record<Format, string | null>> = {};
    await Promise.all(
      formatSchema.options.map(async (format) => {
        const ref = config[format];
        if (ref)
          titles[format] = await resolve(actor, format, ref).catch(() => null);
      }),
    );
    return { revision, titles };
  });

  api.put("/api/v1/admin/document-defaults", async (req) => {
    const actor = admin(req);
    const input = update.safeParse(req.body);
    if (!input.success) fail(400, "Invalid document default");
    const { format, ref, revision } = input.data;
    const guard = ref && templateProviderGuard(db, ref.providerId);
    if (ref) await resolve(actor, format, ref);
    return transact(db, async (tx) => {
      guard?.();
      const current = await read(tx);
      if (current.revision !== revision) fail(409, "Document defaults changed");
      const values = {
        config: JSON.stringify({ ...current.config, [format]: ref }),
        revision: revision + 1,
      };
      const saved =
        revision === 0
          ? (
              await tx
                .insertInto("account_settings")
                .values({ id: settingsId, ...values })
                .onConflict((oc) => oc.column("id").doNothing())
                .executeTakeFirst()
            ).numInsertedOrUpdatedRows
          : (
              await tx
                .updateTable("account_settings")
                .set(values)
                .where("id", "=", settingsId)
                .where("revision", "=", revision)
                .executeTakeFirst()
            ).numUpdatedRows;
      if (!saved) fail(409, "Document defaults changed");
      await securityAudit(tx, actor.id, null, "site.document_default_updated", {
        format,
        reset: ref === null,
        revision: values.revision,
      });
      return { revision: values.revision };
    });
  });

  // Opening the create menu never contacts a provider or exposes template metadata.
  api.get("/api/v1/document-defaults", async (req, reply) => {
    auth(req);
    reply.header("Cache-Control", "no-store");
    const { config, revision } = await read(db);
    return {
      revision,
      formats: formatSchema.options.filter((format) => config[format]),
    };
  });

  api.post("/api/v1/document-defaults/resolve", async (req, reply) => {
    const actor = auth(req);
    reply.header("Cache-Control", "no-store");
    const input = lookup.safeParse(req.body);
    if (!input.success) fail(400, "Invalid document default");
    const { format, revision } = input.data;
    const current = await read(db);
    const ref = current.config[format];
    if (revision !== current.revision || !ref)
      fail(409, "Document defaults changed");
    const title = await resolve(actor, format, ref).catch(() =>
      fail(404, "Default unavailable"),
    );
    return { title, template: { ref, parameters: {} } };
  });
}
