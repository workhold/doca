import type {
  SearchProjection,
  SearchSource,
  SearchSourceDescriptor,
} from "@smartdoca/search-host";
import { readSnapshot, transact, type DB } from "@db/index.js";
import { activeActor } from "@core/modules/access/queries.js";
import { folderInSearch } from "@core/modules/discovery/catalog.js";
import {
  documentRecords,
  fileRecords,
  type ChunkRecord,
} from "@core/modules/discovery/search-acl.js";
import {
  searchExcerpt,
  textMatches,
  queryCoverage,
  textMentionsTopic,
} from "@core/modules/discovery/search-excerpts.js";
import {
  buildKnowledgeChunks,
  readerTokensFor,
  rebuildKnowledge,
  upsertKnowledgeChunks,
  type KnowledgeChunk,
} from "@core/modules/knowledge/service.js";
import {
  filePolicyGroup,
  fileSearchGroups,
  scopedDocuments,
  type SearchQueryContext,
} from "./sources.js";

export const chunkSearchSource = {
  pluginId: "doca.documents",
  sourceId: "chunks",
  schemaVersion: 1,
  renderer: { kind: "chunk-search-result", version: 1 },
} as const satisfies SearchSourceDescriptor;

type ChunkContext = Extract<SearchQueryContext, { kind: "chunks" }>;
type SourceKind = ChunkContext["sourceKind"];
type Options = { documents?: boolean; files?: boolean };

export interface ChunkProjection extends SearchProjection {
  metadata: {
    title: string;
    source_kind: SourceKind;
    source_id: string;
    parent_key: string;
    reader_ids: string[];
    acl_hash: string;
    content_hash: string;
    vector_fingerprint: string | null;
    owner_id: string;
    format: string;
    library_id: string | null;
    updated_at_ts: number;
    anchor: string;
    heading: string;
    ordinal: number;
  };
}

function projection(
  kind: SourceKind,
  record: ChunkRecord,
  chunk: KnowledgeChunk,
  vectorFingerprint: string | null,
): ChunkProjection {
  return {
    id: chunk.id,
    text: chunk.text,
    metadata: {
      title: chunk.title,
      source_kind: kind,
      source_id: record.id,
      parent_key: chunk.parentKey,
      reader_ids: chunk.readerIds,
      acl_hash: chunk.aclHash,
      content_hash: chunk.hash,
      vector_fingerprint: vectorFingerprint,
      owner_id: record.ownerId,
      format: chunk.format,
      library_id: chunk.libraryId,
      updated_at_ts: Date.parse(record.updatedAt),
      anchor: chunk.anchor,
      heading: chunk.heading,
      ordinal: chunk.ordinal,
    },
  };
}

async function recordsFor(
  db: DB,
  kind: SourceKind,
  ids: readonly string[],
  removeMissingSource = false,
) {
  const records =
    kind === "document"
      ? await documentRecords(db, ids)
      : await fileRecords(db, ids);
  // Single-source invalidation uses the knowledge module's own cleanup path.
  // Policy-only search exclusions must not delete existing knowledge.
  if (removeMissingSource && !records.size)
    await rebuildKnowledge(db, kind, ids[0]!);
  if (kind === "document" || !records.size) return records;
  const groups = await fileSearchGroups(db);
  for (const [id, record] of records)
    if (!groups.has(filePolicyGroup(record.file!.mime))) records.delete(id);
  return records;
}

/** Persist only changed canonical chunks. An index rebuild must not run the
 * knowledge graph's per-source similarity workflow for the entire workspace. */
async function projectBatch(
  db: DB,
  kind: SourceKind,
  ids: readonly string[],
  removeMissingSource = false,
) {
  return transact(db, async (tx) => {
    const records = await recordsFor(tx, kind, ids, removeMissingSource);
    if (!records.size) return [];
    const previous = await tx
      .selectFrom("knowledge_chunks")
      .select([
        "id",
        "title",
        "content_hash",
        "acl_hash",
        "parent_key",
        "anchor",
        "heading",
        "ordinal",
        "format",
        "library_id",
        "vector_fingerprint",
      ])
      .where("source_kind", "=", kind)
      .where("source_id", "in", [...records.keys()])
      .execute();
    const byId = new Map(previous.map((row) => [row.id, row]));
    const changed: KnowledgeChunk[] = [];
    const result: ChunkProjection[] = [];
    for (const id of ids) {
      const record = records.get(id);
      if (!record) continue;
      for (const chunk of buildKnowledgeChunks(kind, record)) {
        const old = byId.get(chunk.id);
        byId.delete(chunk.id);
        if (
          !old ||
          old.content_hash !== chunk.hash ||
          old.acl_hash !== chunk.aclHash ||
          old.title !== chunk.title ||
          old.parent_key !== chunk.parentKey ||
          old.format !== chunk.format ||
          old.library_id !== chunk.libraryId ||
          old.heading !== chunk.heading ||
          old.anchor !== chunk.anchor ||
          old.ordinal !== chunk.ordinal
        )
          changed.push(chunk);
        result.push(
          projection(
            kind,
            record,
            chunk,
            old?.content_hash === chunk.hash ? old.vector_fingerprint : null,
          ),
        );
      }
    }
    await upsertKnowledgeChunks(tx, changed);
    if (byId.size)
      await tx
        .deleteFrom("knowledge_chunks")
        .where("id", "in", [...byId.keys()])
        .execute();
    return result;
  });
}

export function chunkProjectionsForSource(
  db: DB,
  kind: SourceKind,
  id: string,
) {
  return projectBatch(db, kind, [id], true);
}

export async function* allChunkProjections(
  db: DB,
  options: Options = {},
): AsyncGenerator<ChunkProjection[]> {
  for (const kind of ["document", "file"] as const) {
    if ((kind === "document" ? options.documents : options.files) === false)
      continue;
    let cursor = "";
    for (;;) {
      const ids =
        kind === "document"
          ? await db
              .selectFrom("resources")
              .select("id")
              .where("kind", "=", "document")
              .where("purged_at", "is", null)
              .where("deleted_at", "is", null)
              .where("id", ">", cursor)
              .orderBy("id")
              .limit(100)
              .execute()
          : await db
              .selectFrom("file_items")
              .select("id")
              .where("deleted_at", "is", null)
              .where("id", ">", cursor)
              .orderBy("id")
              .limit(16)
              .execute();
      if (!ids.length) break;
      cursor = ids.at(-1)!.id;
      const rows = await projectBatch(
        db,
        kind,
        ids.map((row) => row.id),
      );
      for (let i = 0; i < rows.length; i += 100) yield rows.slice(i, i + 100);
    }
  }
}

/** Indexer callbacks already persisted these chunks. Re-read current readers
 * and refuse stale body IDs without triggering a recursive knowledge rebuild. */
export async function chunkProjectionsForIds(db: DB, ids: readonly string[]) {
  const result: ChunkProjection[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const read = async (tx: DB) => {
      const rows = await tx
        .selectFrom("knowledge_chunks")
        .select([
          "id",
          "source_kind",
          "source_id",
          "content_hash",
          "vector_fingerprint",
        ])
        .where("id", "in", batch)
        .execute();
      const byId = new Map<string, ChunkProjection>();
      const indexed = new Map(rows.map((row) => [row.id, row]));
      for (const kind of ["document", "file"] as const) {
        const sources = [
          ...new Set(
            rows
              .filter((row) => row.source_kind === kind)
              .map((row) => row.source_id),
          ),
        ];
        if (!sources.length) continue;
        const records = await recordsFor(tx, kind, sources);
        for (const record of records.values()) {
          for (const chunk of buildKnowledgeChunks(kind, record)) {
            const row = indexed.get(chunk.id);
            if (row?.content_hash === chunk.hash && row.source_id === record.id)
              byId.set(
                chunk.id,
                projection(kind, record, chunk, row.vector_fingerprint),
              );
          }
        }
      }
      return byId;
    };
    const current = db.isTransaction
      ? await read(db)
      : await readSnapshot(db, read);
    for (const id of batch) if (current.has(id)) result.push(current.get(id)!);
  }
  return result;
}

function sourceSet(context: ChunkContext) {
  return context.sourceKind === "document"
    ? context.scoped?.matchedIds
    : context.allowedFileIds;
}

function filters(context: ChunkContext) {
  const { sourceKind, actor, scoped, fileScope } = context;
  const clauses = [
    `source_kind = ${JSON.stringify(sourceKind)}`,
    `reader_ids IN ${JSON.stringify(readerTokensFor(actor.id))}`,
  ];
  // Explicit caller scopes must be applied before distinct chooses a file copy.
  const selected = sourceSet(context);
  if (selected?.length)
    clauses.push(`source_id IN ${JSON.stringify(selected)}`);
  const document = sourceKind === "document";
  const format = document ? scoped?.format : undefined;
  const owners = document ? scoped?.ownerIds : fileScope?.ownerIds;
  const libraries = document
    ? (scoped?.libraryIds ??
      (scoped?.libraryId ? [scoped.libraryId] : undefined))
    : fileScope?.libraryIds;
  const location = document ? scoped?.location : fileScope?.location;
  if (format) clauses.push(`format = ${JSON.stringify(format)}`);
  const scope = fileScope?.scope ?? scoped?.scope;
  if (!document && (scope === "owned" || scope === "shared"))
    clauses.push(
      `owner_id ${scope === "owned" ? "=" : "!="} ${JSON.stringify(actor.id)}`,
    );
  if (owners?.length) clauses.push(`owner_id IN ${JSON.stringify(owners)}`);
  if (libraries?.length)
    clauses.push(`library_id IN ${JSON.stringify(libraries)}`);
  if (location === "personal") clauses.push("library_id IS NULL");
  if (location === "library") clauses.push("library_id IS NOT NULL");
  return clauses;
}

type DocumentItem = Awaited<ReturnType<typeof scopedDocuments>>[number];
function documentValue(
  item: DocumentItem,
  body: string,
  query: string,
  chunk: KnowledgeChunk,
) {
  const text = item.title + "\n" + body;
  return {
    ...item,
    ...searchExcerpt(body, query, 180),
    titleMatches: textMatches(item.title, query),
    searchCoverage: queryCoverage(text, query),
    searchRelevant: textMentionsTopic(text, query),
    matchedAnchor: chunk.anchor,
    matchedHeading: chunk.heading,
  };
}
export type ChunkDocumentResult = ReturnType<typeof documentValue>;
export type ChunkFileResult = {
  fileId: string;
  fileIds: string[];
  objectId: string;
  matchedAnchor: string;
  matchedHeading: string;
};

async function visibleFiles(tx: DB, context: ChunkContext, ids: string[]) {
  const { actor, fileScope } = context;
  const scope = fileScope?.scope ?? context.scoped?.scope;
  const rows = await tx
    .selectFrom("file_items as f")
    .leftJoin("resources as r", (join) =>
      join
        .onRef("r.id", "=", "f.parent_id")
        .on("f.parent_type", "=", "document"),
    )
    .select([
      "f.id",
      "f.parent_id",
      "f.parent_type",
      "f.owner_id",
      "r.library_id",
    ])
    .where("f.id", "in", ids)
    .where("f.deleted_at", "is", null)
    .execute();
  const filtered = rows.filter((item) => {
    if (scope === "owned" && item.owner_id !== actor.id) return false;
    if (scope === "shared" && item.owner_id === actor.id) return false;
    if (
      fileScope?.ownerIds?.length &&
      !fileScope.ownerIds.includes(item.owner_id)
    )
      return false;
    if (
      fileScope?.libraryIds?.length &&
      (!item.library_id || !fileScope.libraryIds.includes(item.library_id))
    )
      return false;
    if (fileScope?.location === "personal" && item.library_id) return false;
    if (fileScope?.location === "library" && !item.library_id) return false;
    return true;
  });
  const parents = [
    ...new Set(
      filtered
        .filter((item) => item.parent_type === "document")
        .map((item) => item.parent_id),
    ),
  ];
  const visible = new Set(
    parents.length
      ? (await scopedDocuments(tx, actor, { scope }, parents))
          .filter((item) => item.role !== "none")
          .map((item) => item.id)
      : [],
  );
  const folders = new Map<string, boolean>();
  const result: string[] = [];
  for (const item of filtered) {
    if (item.parent_type === "document") {
      if (!visible.has(item.parent_id)) continue;
    } else if (item.parent_type === "folder") {
      if (!folders.has(item.parent_id)) {
        try {
          folders.set(
            item.parent_id,
            await folderInSearch(tx, actor, item.parent_id, scope),
          );
        } catch (error) {
          if (![403, 404].includes((error as { status?: number }).status ?? 0))
            throw error;
          folders.set(item.parent_id, false);
        }
      }
      if (!folders.get(item.parent_id)) continue;
    } else if (scope === "public" || actor.id !== item.owner_id) continue;
    result.push(item.id);
  }
  return result;
}

/** Authorize the concrete document or file copy, then load its current text.
 * All callers hold the same snapshot through authorization and projection. */
export async function authorizedChunkRecords(
  tx: DB,
  context: ChunkContext,
  sources: string[],
) {
  const { sourceKind: kind, actor } = context;
  const docs = new Map<string, DocumentItem>();
  if (kind === "document") {
    const items = await scopedDocuments(
      tx,
      actor,
      { ...context.scoped, includeAncestors: false },
      sources,
    );
    for (const item of items) if (item.role !== "none") docs.set(item.id, item);
  }
  const visible =
    kind === "document"
      ? [...docs.keys()]
      : await visibleFiles(tx, context, sources);
  return { docs, records: await recordsFor(tx, kind, visible) };
}

export type ChunkMatch = Pick<KnowledgeChunk, "sourceId" | "hash">;

async function resolveChunks(
  db: DB,
  context: ChunkContext,
  ids: readonly string[],
  hydrate: boolean,
) {
  const results = new Map<
    string,
    ChunkDocumentResult | ChunkFileResult | ChunkMatch | null
  >();
  if (
    !ids.length ||
    context.scoped?.scope === "trash" ||
    context.fileScope?.scope === "trash"
  )
    return results;
  const { sourceKind: kind, actor } = context;
  const selected = sourceSet(context);
  const allowed = selected ? new Set(selected) : undefined;
  return readSnapshot(db, async (tx) => {
    await activeActor(tx, actor);
    for (let i = 0; i < ids.length; i += 100) {
      const rows = await tx
        .selectFrom("knowledge_chunks")
        .select(["id", "source_id", "ordinal", "content_hash"])
        .where("source_kind", "=", kind)
        .where("id", "in", ids.slice(i, i + 100))
        .execute();
      const sources = [...new Set(rows.map((row) => row.source_id))].filter(
        (id) => !allowed || allowed.has(id),
      );
      if (!sources.length) continue;
      const { docs, records } = await authorizedChunkRecords(
        tx,
        context,
        sources,
      );
      const chunks = new Map<string, KnowledgeChunk[]>();
      for (const row of rows) {
        const record = records.get(row.source_id);
        if (!record) continue;
        if (!hydrate) {
          results.set(row.id, null);
          continue;
        }
        let pieces = chunks.get(row.source_id);
        if (!pieces) {
          pieces = buildKnowledgeChunks(kind, record);
          chunks.set(row.source_id, pieces);
        }
        const chunk = pieces[row.ordinal];
        if (!chunk || chunk.id !== row.id || chunk.hash !== row.content_hash)
          continue;
        if (context.chunkResults) {
          results.set(row.id, { sourceId: chunk.sourceId, hash: chunk.hash });
          continue;
        }
        if (record.file)
          results.set(row.id, {
            fileId: record.id,
            fileIds: [record.id],
            objectId: record.file.objectId,
            matchedAnchor: chunk.anchor,
            matchedHeading: chunk.heading,
          });
        else {
          const value = documentValue(
            docs.get(record.id)!,
            record.text,
            context.highlight ?? context.retrievalQuery,
            chunk,
          );
          // Hybrid results can be synonyms. Only keyword searches require literal evidence.
          if (context.vector || value.searchRelevant)
            results.set(row.id, value);
        }
      }
    }
    return results;
  });
}

export function createChunkSource(
  db: DB,
  options: Options = {},
): SearchSource<SearchQueryContext> {
  const applicable = (context: SearchQueryContext): context is ChunkContext =>
    context.kind === "chunks" &&
    (context.sourceKind === "document" ? options.documents : options.files) !==
      false;
  return {
    descriptor: chunkSearchSource,
    prepareQuery({ context }) {
      if (!applicable(context) || sourceSet(context)?.length === 0) return null;
      // Only the host knows whether the file's folder or document is in
      // the public or personal catalogue. Keep each copy until this check.
      const scope = context.fileScope?.scope ?? context.scoped?.scope;
      const perCopy =
        context.sourceKind === "file" &&
        (scope === "public" || scope === "personal");
      return {
        query: context.retrievalQuery,
        filter: filters(context),
        distinct: context.chunkResults
          ? undefined
          : perCopy
            ? "source_id"
            : "parent_key",
        vector: context.vector,
        semantic: !!context.vector,
        rankingScoreThreshold: context.vector ? context.minScore : undefined,
        limit: context.limit ?? 100,
        overfetch: true,
      };
    },
    async authorize({ context, candidateIds }) {
      if (!applicable(context)) return [];
      const allowed = await resolveChunks(db, context, candidateIds, false);
      return candidateIds.filter((id) => allowed.has(id));
    },
    async hydrate({ context, ids }) {
      if (!applicable(context)) return new Map();
      return resolveChunks(db, context, ids, true);
    },
    projections() {
      return allChunkProjections(db, options);
    },
  };
}
