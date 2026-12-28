import { z } from "zod";
import type { DB } from "@db/index.js";
import { fail } from "@core/shared/errors.js";
import { createContent } from "@core/workflows/resources.js";
import { documentSearchScopes } from "@core/modules/discovery/search-intent.js";
import { documentFormats } from "@core/modules/ai/edit-schema.js";
import { documentReadPayload } from "@core/modules/ai/document-read.js";
import { withRagAccess } from "../rag/access.js";
import type { RagInput, RagService, RagChunk } from "../rag/contract.js";
import {
  aiSearchHit,
  checkJob,
  checkScope,
  readAIDocument,
  type ToolContext,
} from "@core/workflows/ai-documents.js";

// Both retrieval paths narrow before pagination. An empty selection denies all.
async function scopedDocumentIds(db: DB, ctx: ToolContext) {
  const ids = ctx.allowedResources;
  if (!ids || !ids.length) return ids;
  const rows = await db
    .selectFrom("resources")
    .select("id")
    .where("kind", "=", "document")
    .where((eb) =>
      eb.or([
        eb("id", "in", ids),
        ...(!ctx.exactResources ? [eb("library_id", "in", ids)] : []),
      ]),
    )
    .execute();
  return rows.map((row) => row.id);
}

export async function retrieveForAssistant(
  db: DB,
  ctx: ToolContext,
  input: RagInput,
  rag?: RagService,
) {
  return withRagAccess(db, ctx.actor, "rag_retrieve", async () => {
    await checkJob(db, ctx);
    const documentIds = await scopedDocumentIds(db, ctx);
    if (documentIds && (!documentIds.length || input.sourceKind === "file"))
      return { items: [] };
    if (!rag)
      fail(503, "检索索引暂未就绪，请稍后重试", { code: "rag_unavailable" });
    // A user may still be able to read a document that left a selected library.
    const checkSelection = async (items: RagChunk[]) => {
      if (documentIds) {
        const checked = new Set<string>();
        for (const item of items) {
          if (item.sourceKind !== "document")
            fail(403, "文件不在本次授权范围内");
          if (checked.has(item.sourceId)) continue;
          await checkScope(db, ctx, item.sourceId);
          checked.add(item.sourceId);
        }
      }
      await checkJob(db, ctx);
    };
    const result = await rag.retrieve(
      ctx.actor,
      input,
      documentIds ? { documentIds, fileIds: [] } : undefined,
      { beforeSharing: checkSelection, jobId: ctx.jobId },
    );
    await checkSelection(result.items);
    return result;
  });
}

export async function outlineForAssistant(
  db: DB,
  ctx: ToolContext,
  resourceId: string,
) {
  return withRagAccess(db, ctx.actor, "document_outline", async () => {
    const { resource, value, seq, epochId } = await readAIDocument(
      db,
      ctx,
      resourceId,
    );
    if (resource.kind !== "document") fail(404, "文档不存在");
    const { title, format } = resource;
    const { outline } = documentReadPayload(format, value, { view: "outline" });
    await checkScope(db, ctx, resourceId);
    return {
      resourceId,
      title,
      format,
      seq,
      epochId,
      view: "outline" as const,
      outline,
    };
  });
}

export const knowledgeSearchInput = z.object({
  query: z.string().trim().min(1).max(500),
  mode: z.enum(["auto", "keyword", "ai"]).default("auto"),
  libraryId: z.string().uuid().optional(),
  format: z.enum(documentFormats).optional(),
  scope: z.enum(documentSearchScopes).optional(),
  ownerIds: z.array(z.string().uuid()).min(1).max(10)
    .refine((ids) => new Set(ids).size === ids.length).optional(),
  offset: z.number().int().min(0).max(100000).default(0),
});

export async function searchKnowledge(
  db: DB,
  ctx: ToolContext,
  input: z.input<typeof knowledgeSearchInput>,
  search?: (actor: any, query: any) => Promise<any>,
) {
  if (input.libraryId) await checkScope(db, ctx, input.libraryId);
  const matchedIds = await scopedDocumentIds(db, ctx);
  if (!search && input.mode === "ai")
    fail(503, "语义搜索尚未配置，请使用关键词搜索");
  const topic = input.query.trim();
  const query = {
    q: topic,
    kind: "document" as const,
    format: input.format,
    scope: input.scope,
    ownerIds: input.ownerIds,
    mode: input.mode ?? "auto",
    libraryIds: input.libraryId ? [input.libraryId] : undefined,
    offset: input.offset ?? 0,
    matchedIds,
  };
  const page = await (search ?? createContent(db).list)(ctx.actor, query);
  const items = [];
  for (const r of page.items) {
    try {
      items.push(await aiSearchHit(db, ctx, r.id, topic));
    } catch (error) {
      if (![403, 404].includes((error as { status?: number }).status ?? 0))
        throw error;
    }
  }
  return {
    items,
    // Tool callers paginate by offset, including when the database returns a cursor.
    nextOffset: page.nextOffset ?? (page.nextCursor ? query.offset + page.items.length : null),
    engine: page.engine ?? "database",
    mode: page.mode ?? "keyword",
    notice:
      page.notice ?? (!search ? "未配置搜索服务，已使用关键词搜索" : undefined),
  };
}
