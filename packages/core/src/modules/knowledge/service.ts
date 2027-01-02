import { setImmediate as yieldToIO } from "node:timers/promises";
import { createHash, randomUUID } from "node:crypto";
import { sql } from "kysely";
import { authorize } from "../access/queries.js";
import type { Actor } from "../identity/passwords.js";
import { documentRecords, fileRecords, folderReaderIds, type ChunkRecord } from "../discovery/search-acl.js";
import { authorizeFileFolder, authorizeFileItem } from "../access/file-access.js";
import { enqueueProjection, processProjections } from "../automation/jobs.js";
import { authorizeKnowledgeFile, isRetiredKnowledgeSessionFile, readKnowledgeSessionFolder } from "./file-folders.js";
import { AppError } from "../../shared/errors.js";
import {
  chunkText,
  type ChunkFormat,
} from "../discovery/chunking.js";

import type { DB, Schema } from "../../../../db/src/index.js";

export type KnowledgeKind = "document" | "file" | "folder" | "library";
const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });
const stopWords = new Set([
  "文件", "文档", "内容", "这个", "我们", "可以", "一个", "以及", "the", "and", "with",
  "相关", "文章", "汇总", "说明", "介绍", "进行", "通过", "如果", "没有", "已经", "一种",
  "资料", "问题", "笔记", "notes", "guide", "file",
]);

export type KnowledgeIndexer = {
  recommendations?: {
    enabled(): Promise<boolean>;
    links(actor: Actor, kind: "document" | "file", id: string): Promise<
      Array<Schema["knowledge_links"] & { fromTitle: string; toTitle: string }>
    >;
  };
  replace(
    removed: string[],
    docs: Array<{
      id: string;
      title: string;
      text: string;
      readerIds: string[];
      parentKey?: string;
      format?: ChunkFormat | string;
    }>,
  ): Promise<void>;
  search(
    tokens: string[],
    query: string,
  ): Promise<Array<{ id: string; score: number }> | null>;
};

export function enqueueKnowledge(db: DB, kind: KnowledgeKind, id: string) {
  return enqueueProjection(db, "knowledge", `${kind}:${id}`, { kind, id });
}
/** Rebuild every indexed file below a folder after its effective readers change. */
export async function enqueueKnowledgeForFolder(db: DB, folderId: string) {
  const folderIds = new Set<string>([folderId]);
  let frontier = [folderId];
  for (let depth = 0; frontier.length && depth < 100; depth += 1) {
    const children = await db
      .selectFrom("file_folders")
      .select("id")
      .where("parent_id", "in", frontier)
      .where("deleted_at", "is", null)
      .execute();
    frontier = children
      .map((folder) => folder.id)
      .filter((id) => !folderIds.has(id));
    for (const id of frontier) folderIds.add(id);
  }
  const files = await db
    .selectFrom("file_items")
    .select("id")
    .where("parent_type", "=", "folder")
    .where("parent_id", "in", [...folderIds])
    .where("deleted_at", "is", null)
    .execute();
  for (const file of files) await enqueueKnowledge(db, "file", file.id);
  return files.length;
}

export function splitKnowledgeText(title: string, body: string) {
  return chunkText({ title, text: body }).map(({ ordinal, text, anchor }) => ({
    ordinal,
    text,
    anchor,
  }));
}

export function knowledgeTerms(value: string) {
  const normalized = value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  const terms = new Set<string>();
  for (const part of segmenter.segment(normalized)) {
    const term = part.segment.trim();
    if (part.isWordLike && term.length >= 2 && term.length <= 18 && !stopWords.has(term))
      terms.add(term);
    if (terms.size === 24) return [...terms];
  }
  // Repeated or unsplittable words such as 猫猫 stay one character each, so keep the short phrase itself.
  for (const token of normalized.split(/\s+/))
    if (/^[\p{Script=Han}]{2,8}$/u.test(token) && !stopWords.has(token)) terms.add(token);
  return [...terms].slice(0, 24);
}

export function contentTerms(value: string) {
  return knowledgeTerms(value).filter((term) => !stopWords.has(term));
}

export function matchKnowledge(query: string, text: string) {
  const queryTerms = contentTerms(query);
  if (!queryTerms.length) return null;
  const haystack = text.toLocaleLowerCase();
  const terms = queryTerms.filter((term) => haystack.includes(term));
  if (!terms.length) return null;
  const singleRare = terms.length === 1 && terms[0]!.length >= 4;
  if (queryTerms.length >= 2 && terms.length < 2 && !singleRare) return null;
  const lead = queryTerms.length < 2 || terms.length >= 2;
  return { terms, lead, score: terms.length / queryTerms.length + (lead ? 0.2 : 0) };
}

export function annotateWebSources<T extends { title: string; snippet?: string }>(query: string, sources: T[]) {
  const queryTerms = contentTerms(query);
  return sources.map((source) => {
    const haystack = `${source.title}\n${source.snippet ?? ""}`.toLocaleLowerCase();
    const terms = queryTerms.filter((term) => haystack.includes(term));
    const lead = queryTerms.length < 2 ? terms.length > 0 : terms.length >= 2;
    return { ...source, terms, lead };
  }).sort((left, right) => Number(right.lead) - Number(left.lead) || right.terms.length - left.terms.length);
}

function termsInBoth(terms: string[], right: string) {
  const other = right.toLocaleLowerCase();
  return terms.filter((term) => other.includes(term)).slice(0, 4);
}

function chunkKey(kind: string, sourceId: string, ordinal: number) {
  return `kc_${createHash("sha256").update(`${kind}:${sourceId}:${ordinal}`).digest("hex").slice(0, 32)}`;
}

export function readerTokensFor(userId: string) {
  return [userId, "visibility:authenticated", "visibility:public"];
}

export function canReadChunk(readerIds: string[], userId: string) {
  const tokens = new Set(readerTokensFor(userId));
  return readerIds.some((id) => tokens.has(id));
}

const outsideKnowledgeBooks = sql<boolean>`not (f.parent_type = 'document' and exists (
  select 1 from knowledge_books b where b.id = f.parent_id
))`;

async function currentFileSourceAccess(db: DB, userId: string, kind: string, id: string) {
  const currentActor = await db.selectFrom("users").select(["id", "admin", "display_name"]).where("id", "=", userId).where("status", "=", "active").executeTakeFirst();
  if (!currentActor) return false;
  try {
    if (kind === "document" || kind === "library") {
      const { resource } = await authorize(db, currentActor, id);
      if (resource.kind !== kind) return false;
      return !(await db.selectFrom("knowledge_books").select("id").where("id", "=", id).executeTakeFirst());
    }
    if (kind === "folder") { await authorizeFileFolder(db, currentActor, id); return true; }
    if (kind !== "file") return false;
    await authorizeFileItem(db, currentActor, id);
  } catch (error) { if (error instanceof AppError && [401, 403, 404].includes(error.status)) return false; throw error; }
  const file = await db.selectFrom("file_items as f").select(["parent_type", "parent_id", "metadata", "deleted_at"])
    .where("f.id", "=", id).where(outsideKnowledgeBooks).executeTakeFirst();
  if (!file || file.deleted_at) return false;
  if (isRetiredKnowledgeSessionFile(file.metadata)) return false;
  if (file.parent_type !== "system" || file.parent_id !== "ai" || !readKnowledgeSessionFolder(file.metadata)) return true;
  const actor = await db.selectFrom("users").select(["id", "admin", "display_name"])
    .where("id", "=", userId).where("status", "=", "active").executeTakeFirst();
  if (!actor) return false;
  try { await authorizeKnowledgeFile(db, actor, file); return true; }
  catch (error) {
    if (error instanceof AppError && [401,403,404].includes(error.status)) return false;
    throw error;
  }
}

async function currentFileSources<T extends {source_kind: string; source_id: string}>(db: DB, userId: string, rows: T[]) {
  const decisions = new Map<string, boolean>();
  const visible: T[] = [];
  for (const row of rows) {
    const key = `${row.source_kind}:${row.source_id}`;
    if (!decisions.has(key)) decisions.set(key, await currentFileSourceAccess(db, userId, row.source_kind, row.source_id));
    if (decisions.get(key)) visible.push(row);
  }
  return visible;
}

async function documentReaders(db: DB, id: string) {
  const record = (await documentRecords(db, [id], true)).get(id);
  return { alive: !!record, readers: record?.readers ?? [] };
}

async function folderReaders(db: DB, id: string) {
  return [...((await folderReaderIds(db, [id])).get(id) ?? [])];
}

async function fileRecord(db: DB, id: string) {
  const record = (await fileRecords(db, [id])).get(id);
  return { alive: !!record, readers: record?.readers ?? [] };
}

async function clearSource(db: DB, kind: string, id: string, indexer?: KnowledgeIndexer) {
  const existing = await db.selectFrom("knowledge_chunks").select("id").where("source_kind", "=", kind).where("source_id", "=", id).execute();
  await db.deleteFrom("knowledge_chunks").where("source_kind", "=", kind).where("source_id", "=", id).execute();
  // Similarity can be computed from either endpoint. Keep organization links and feedback.
  await db.deleteFrom("knowledge_links")
    .where("relation", "=", "similar")
    .where((eb) => eb.or([
      eb.and({ from_kind: kind, from_id: id }),
      eb.and({ to_kind: kind, to_id: id }),
    ]))
    .execute();
  if (existing.length) await indexer?.replace(existing.map((row) => row.id), []);
  return { chunks: 0 };
}

const similarityCandidates = 300;
// Semantic pairs keep a stable link ID for hide records. A stored score has
// no reader or index revision and must never stand in for a live ranking.
export const semanticSimilarityReason = "语义相近";

async function rememberSimilar(
  db: DB, kind: string, id: string, title: string, text: string, readers: string[],
  candidateTerms?: Map<string, string[]>,
) {
  const terms = contentTerms(`${title}\n${text}`);
  if (terms.length < 2) return;
  const rows = await db.selectFrom("knowledge_chunks").select(["source_kind", "source_id", "title", "text", "reader_ids"]).orderBy("updated_at", "desc").limit(similarityCandidates).execute();
  const seen = new Set<string>();
  const matches: Array<{ kind: string; id: string; score: number; title: string; shared: string[] }> = [];
  // SQLite can finish a whole batch in microtasks, starving unrelated HTTP requests.
  let sliceStart = performance.now();
  for (const row of rows) {
    if (performance.now() - sliceStart >= 8) {
      await yieldToIO();
      sliceStart = performance.now();
    }
    if (row.source_kind === kind && row.source_id === id) continue;
    const key = `${row.source_kind}:${row.source_id}`;
    if (seen.has(key)) continue;
    const theirReaders = JSON.parse(row.reader_ids) as string[];
    if (!readers.some((reader) => theirReaders.includes(reader) || reader.startsWith("visibility:"))) continue;
    seen.add(key);
    const candidate = `${row.title}\n${row.text}`;
    const shared = termsInBoth(terms, candidate);
    if (shared.length < 2) continue;
    let theirs = candidateTerms?.get(candidate);
    if (!theirs) {
      theirs = contentTerms(candidate);
      if (candidateTerms && candidateTerms.size < similarityCandidates)
        candidateTerms.set(candidate, theirs);
    }
    const score = shared.length / Math.max(new Set([...terms, ...theirs]).size, 1);
    matches.push({ kind: row.source_kind, id: row.source_id, score, title: row.title, shared });
  }
  const now = new Date().toISOString();
  for (const match of matches.sort((a, b) => b.score - a.score).slice(0, 6)) {
    const reason = `共用「${match.shared.join("、")}」`;
    await db
      .insertInto("knowledge_links")
      .values({
        id: randomUUID(),
        from_kind: kind,
        from_id: id,
        to_kind: match.kind,
        to_id: match.id,
        relation: "similar",
        score: Number(match.score.toFixed(3)),
        reason,
        created_at: now,
      })
      .onConflict((oc) => oc.columns(["from_kind", "from_id", "to_kind", "to_id", "relation"]).doUpdateSet({
        score: Number(match.score.toFixed(3)),
        reason,
      }))
      .execute();
  }
}

export function processKnowledgeProjections(db: DB, indexer?: KnowledgeIndexer) {
  // Reuse only text segmentation within this batch. Reader sets are always read afresh.
  const candidateTerms = new Map<string, string[]>();
  return processProjections(db, "knowledge", async (payload) => {
    const kind = String(payload.kind ?? "");
    const id = String(payload.id ?? "");
    if (!kind || !id) return;
    await yieldToIO();
    await rebuildKnowledge(db, kind, id, indexer, candidateTerms);
  });
}

/** One canonical payload for normal knowledge updates and batched search rebuilds. */
export function buildKnowledgeChunks(kind: string, record: ChunkRecord) {
  const id = record.id;
  const pieces = chunkText({ ...record, text: record.text.trim() ? record.text : record.title });
  const aclHash = createHash("sha256").update(JSON.stringify(record.readers)).digest("hex");
  return pieces.map((piece, ordinal) => {
    const chunkId = chunkKey(kind, id, ordinal);
    return {
      id: chunkId,
      kind,
      sourceId: id,
      aclHash,
      ordinal,
      title: record.title.slice(0, 200),
      text: piece.text,
      anchor: piece.anchor,
      readerIds: record.readers,
      libraryId: record.libraryId,
      hash: createHash("sha256").update(piece.text).digest("hex"),
      parentKey: record.parentKey,
      format: piece.format,
      heading: piece.heading,
    };
  });
}

export type KnowledgeChunk = ReturnType<typeof buildKnowledgeChunks>[number];

export async function upsertKnowledgeChunks(db: DB, docs: KnowledgeChunk[]) {
  const now = new Date().toISOString();
  for (let offset = 0; offset < docs.length; offset += 100) {
    await db.insertInto("knowledge_chunks").values(docs.slice(offset, offset + 100).map((doc) => ({
      id: doc.id,
      source_kind: doc.kind,
      source_id: doc.sourceId,
      ordinal: doc.ordinal,
      title: doc.title,
      text: doc.text,
      anchor: doc.anchor,
      content_hash: doc.hash,
      reader_ids: JSON.stringify(doc.readerIds),
      updated_at: now,
      parent_key: doc.parentKey ?? null,
      format: doc.format ?? null,
      library_id: doc.libraryId ?? null,
      heading: doc.heading ?? null,
      acl_hash: doc.aclHash,
      vector_fingerprint: null,
      vector_synced_at: null,
      vector_error: null,
    }))).onConflict((oc) => oc.column("id").doUpdateSet((eb) => ({
      title: eb.ref("excluded.title"),
      text: eb.ref("excluded.text"),
      anchor: eb.ref("excluded.anchor"),
      content_hash: eb.ref("excluded.content_hash"),
      reader_ids: eb.ref("excluded.reader_ids"),
      updated_at: eb.ref("excluded.updated_at"),
      parent_key: eb.ref("excluded.parent_key"),
      format: eb.ref("excluded.format"),
      library_id: eb.ref("excluded.library_id"),
      heading: eb.ref("excluded.heading"),
      acl_hash: eb.ref("excluded.acl_hash"),
      vector_fingerprint: sql`case when knowledge_chunks.content_hash = excluded.content_hash then knowledge_chunks.vector_fingerprint else null end`,
      vector_synced_at: sql`case when knowledge_chunks.content_hash = excluded.content_hash then knowledge_chunks.vector_synced_at else null end`,
      vector_error: sql`case when knowledge_chunks.content_hash = excluded.content_hash then knowledge_chunks.vector_error else null end`,
    }))).execute();
  }
}

export async function rebuildKnowledge(
  db: DB,
  kind: string,
  id: string,
  indexer?: KnowledgeIndexer,
  candidateTerms?: Map<string, string[]>,
) {
  if (kind === "file") {
    const file = await db.selectFrom("file_items").select("metadata").where("id", "=", id).executeTakeFirst();
    if (file && isRetiredKnowledgeSessionFile(file.metadata)) return { chunks: 0 };
  }
  const record = kind === "document"
    ? (await documentRecords(db, [id])).get(id)
    : kind === "file"
      ? (await fileRecords(db, [id])).get(id)
      : undefined;
  if (!record) return clearSource(db, kind, id, indexer);
  const docs = buildKnowledgeChunks(kind, record);
  if (!docs.length) return clearSource(db, kind, id, indexer);
  const existing = await db.selectFrom("knowledge_chunks").select("id").where("source_kind", "=", kind).where("source_id", "=", id).execute();
  const kept = new Set(docs.map((doc) => doc.id));
  const removed = existing.map((row) => row.id).filter((chunkId) => !kept.has(chunkId));
  await upsertKnowledgeChunks(db, docs);
  if (removed.length) await db.deleteFrom("knowledge_chunks").where("id", "in", removed).execute();
  // Semantic links are computed on demand for the requesting reader. A
  // background projection has no reader and must not undo link hides.
  if (!(await indexer?.recommendations?.enabled())) {
    // A semantic pair can become a keyword match under the same link ID.
    // Deleting that ID cascades to every reader's hide. Keep referenced IDs,
    // dropping obsolete evidence until rememberSimilar finds a current match.
    const outgoing = { from_kind: kind, from_id: id, relation: "similar" };
    const hidden = db.selectFrom("knowledge_link_hides").select("link_id");
    await db.deleteFrom("knowledge_links").where((eb) => eb.and(outgoing))
      .where("reason", "!=", semanticSimilarityReason).where("id", "not in", hidden).execute();
    await db.updateTable("knowledge_links").set({ score: 0, reason: "" })
      .where((eb) => eb.and(outgoing)).where("reason", "!=", semanticSimilarityReason)
      .where("id", "in", hidden).execute();
    await rememberSimilar(db, kind, id, record.title, docs.map((doc) => doc.text).join("\n"), record.readers, candidateTerms);
  }
  await indexer?.replace(removed, docs.map((doc) => ({
    id: doc.id,
    title: doc.title,
    text: doc.text,
    readerIds: doc.readerIds,
    parentKey: doc.parentKey,
    format: doc.format,
  })));
  return { chunks: docs.length };
}

function adjusted(score: number, feedback: { judgment: string; query: string } | undefined, query: string) {
  if (!feedback) return score;
  const same = feedback.query.trim().toLocaleLowerCase() === query.trim().toLocaleLowerCase();
  const related = same || contentTerms(feedback.query).some((term) => contentTerms(query).includes(term));
  if (!related) return score;
  if (feedback.judgment === "useful") return score + 0.25;
  if (feedback.judgment === "irrelevant") return score - 0.4;
  return score;
}

type KnowledgeHit = {
  id: string;
  title: string;
  text: string;
  anchor: string;
  sourceKind: string;
  sourceId: string;
  score: number;
  terms: string[];
  lead: boolean;
  hash: string;
};

async function lexicalHits(db: DB, userId: string, query: string, feedback: Map<string, { judgment: string; query: string }>) {
  const pattern = readerTokensFor(userId).map((token) => `%"${token}"%`);
  const rows = await db.selectFrom("knowledge_chunks").selectAll().where((eb) => eb.or(pattern.map((value) => eb("reader_ids", "like", value)))).limit(400).execute();
  return (await currentFileSources(db, userId, rows)).flatMap((row) => {
    if (!canReadChunk(JSON.parse(row.reader_ids), userId)) return [];
    const matched = matchKnowledge(query, `${row.title}\n${row.text}`);
    if (!matched) return [];
    const score = adjusted(matched.score, feedback.get(row.id), query);
    if (score <= 0) return [];
    return [{
      id: row.id,
      title: row.title,
      text: row.text,
      anchor: row.anchor,
      sourceKind: row.source_kind,
      sourceId: row.source_id,
      score,
      terms: matched.terms,
      lead: matched.lead,
      hash: row.content_hash,
    }];
  });
}

async function materializeKnowledgeMatches(db: DB, userId: string, query: string, indexer?: KnowledgeIndexer) {
  if (!contentTerms(query).length) return false;
  let rebuilt = 0;
  const documents = await db
    .selectFrom("resources as r")
    .leftJoin("document_states as s", "s.resource_id", "r.id")
    .select(["r.id", "r.title", "s.text"])
    .where("r.kind", "=", "document")
    .where("r.deleted_at", "is", null)
    .orderBy("r.updated_at", "desc")
    .limit(80)
    .execute();
  for (const document of documents) {
    if (rebuilt >= 8) break;
    if (!matchKnowledge(query, `${document.title}\n${document.text ?? ""}`)) continue;
    const existing = await db.selectFrom("knowledge_chunks").select(["title", "text"]).where("source_kind", "=", "document").where("source_id", "=", document.id).execute();
    if (existing.some((row) => matchKnowledge(query, `${row.title}\n${row.text}`))) continue;
    if (!await currentFileSourceAccess(db, userId, "document", document.id)) continue;
    const record = await documentReaders(db, document.id);
    if (!record.alive || !canReadChunk(record.readers, userId)) continue;
    await rebuildKnowledge(db, "document", document.id, indexer);
    rebuilt += 1;
  }
  const files = await db
    .selectFrom("file_items as f")
    .leftJoin("file_storage_objects as o", "o.id", "f.storage_object_id")
    .select(["f.id", "f.name", "f.ai_description_override", "o.ai_description"])
    .where("f.deleted_at", "is", null)
    .where(outsideKnowledgeBooks)
    .orderBy("f.updated_at", "desc")
    .limit(40)
    .execute();
  for (const file of files) {
    if (rebuilt >= 8) break;
    if (!matchKnowledge(query, `${file.name}\n${file.ai_description_override ?? ""}\n${file.ai_description ?? ""}`)) continue;
    const existing = await db.selectFrom("knowledge_chunks").select(["title", "text"]).where("source_kind", "=", "file").where("source_id", "=", file.id).execute();
    if (existing.some((row) => matchKnowledge(query, `${row.title}\n${row.text}`))) continue;
    if (!await currentFileSourceAccess(db, userId, "file", file.id)) continue;
    const record = await fileRecord(db, file.id);
    if (!record.alive || !canReadChunk(record.readers, userId)) continue;
    await rebuildKnowledge(db, "file", file.id, indexer);
    rebuilt += 1;
  }
  return rebuilt > 0;
}

export async function enqueueMissingKnowledge(db: DB) {
  const present = new Set(
    (await db.selectFrom("knowledge_chunks").select(["source_kind", "source_id"]).execute()).map((row) => `${row.source_kind}:${row.source_id}`),
  );
  let queued = 0;
  const documents = await db
    .selectFrom("resources as r")
    .select("r.id")
    .where("r.kind", "=", "document")
    .where("r.deleted_at", "is", null)
    .where(sql<boolean>`not exists (select 1 from knowledge_books b where b.id = r.id)`)
    .execute();
  for (const document of documents) {
    if (present.has(`document:${document.id}`)) continue;
    await enqueueKnowledge(db, "document", document.id);
    queued += 1;
  }
  const files = await db
    .selectFrom("file_items as f")
    .select(["f.id", "f.metadata"])
    .where("f.deleted_at", "is", null)
    .where(outsideKnowledgeBooks)
    .where(sql<boolean>`(f.parent_type <> 'document' or exists (
      select 1 from resources r where r.id=f.parent_id and r.kind='document' and r.deleted_at is null
    ))`)
    .execute();
  for (const file of files) {
    if (present.has(`file:${file.id}`) || isRetiredKnowledgeSessionFile(file.metadata)) continue;
    await enqueueKnowledge(db, "file", file.id);
    queued += 1;
  }
  return queued;
}

export async function searchKnowledgeChunks(
  db: DB,
  userId: string,
  query: string,
  indexer?: KnowledgeIndexer,
) {
  const tokens = readerTokensFor(userId);
  const remote = await indexer?.search(tokens, query).catch(() => null);
  const feedbackRows = await db.selectFrom("knowledge_feedback").select(["chunk_id", "judgment", "query", "created_at"]).where("user_id", "=", userId).orderBy("created_at", "desc").limit(500).execute();
  const feedback = new Map<string, { judgment: string; query: string }>();
  for (const row of feedbackRows) if (!feedback.has(row.chunk_id)) feedback.set(row.chunk_id, { judgment: row.judgment, query: row.query });
  let hits: KnowledgeHit[] = [];
  if (remote?.length) {
    const rows = await db.selectFrom("knowledge_chunks").selectAll().where("id", "in", remote.map((hit) => hit.id)).execute();
    const rank = new Map(remote.map((hit) => [hit.id, hit.score]));
    hits = (await currentFileSources(db, userId, rows)).flatMap((row) => {
      if (!canReadChunk(JSON.parse(row.reader_ids), userId)) return [];
      const matched = matchKnowledge(query, `${row.title}\n${row.text}`);
      if (!matched) return [];
      const remoteScore = rank.get(row.id) ?? 0;
      const semantic = remoteScore > 1 ? remoteScore / (remoteScore + 1) : remoteScore;
      return [{
        id: row.id,
        title: row.title,
        text: row.text,
        anchor: row.anchor,
        sourceKind: row.source_kind,
        sourceId: row.source_id,
        score: adjusted(matched.score + semantic * 0.15, feedback.get(row.id), query),
        terms: matched.terms,
        lead: matched.lead,
        hash: row.content_hash,
      }];
    });
  }
  const lexical = await lexicalHits(db, userId, query, feedback);
  const merged = new Map(hits.map((hit) => [hit.id, hit]));
  for (const hit of lexical) if (!merged.has(hit.id)) merged.set(hit.id, hit);
  hits = [...merged.values()];
  if (!hits.length && await materializeKnowledgeMatches(db, userId, query, indexer))
    hits = await lexicalHits(db, userId, query, feedback);
  hits.sort((a, b) => Number(b.lead) - Number(a.lead) || b.score - a.score);
  const seen = new Set<string>();
  const seenHash = new Set<string>();
  hits = hits.filter((hit) => {
    if (hit.hash) {
      if (seenHash.has(hit.hash)) return false;
      seenHash.add(hit.hash);
    }
    const key = `${hit.sourceKind}:${hit.sourceId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const items = hits.slice(0, 12);
  if (query.trim().length >= 2 && !items.length) {
    await db.insertInto("knowledge_gaps").values({
      id: randomUUID(),
      user_id: userId,
      query: query.trim().slice(0, 300),
      status: "open",
      detail: "",
      created_at: new Date().toISOString(),
    }).execute();
  }
  return items;
}

export async function recordKnowledgeFeedback(
  db: DB,
  userId: string,
  chunkId: string,
  judgment: "useful" | "irrelevant",
  query = "",
) {
  const chunk = await db.selectFrom("knowledge_chunks").select(["id", "reader_ids", "source_kind", "source_id"]).where("id", "=", chunkId).executeTakeFirst();
  if (!chunk || !canReadChunk(JSON.parse(chunk.reader_ids), userId)) return false;
  if (!await currentFileSourceAccess(db, userId, chunk.source_kind, chunk.source_id)) return false;
  await db.insertInto("knowledge_feedback").values({
    id: randomUUID(),
    user_id: userId,
    chunk_id: chunkId,
    judgment,
    query: query.slice(0, 300),
    created_at: new Date().toISOString(),
  }).execute();
  return true;
}

async function sourceLabel(db: DB, kind: string, id: string) {
  if (kind === "document" || kind === "library") {
    const row = await db.selectFrom("resources").select("title").where("id", "=", id).executeTakeFirst();
    return row?.title ?? "";
  }
  if (kind === "file") {
    const row = await db.selectFrom("file_items").select("name").where("id", "=", id).executeTakeFirst();
    return row?.name ?? "";
  }
  if (kind === "folder") {
    const row = await db.selectFrom("file_folders").select("name").where("id", "=", id).executeTakeFirst();
    return row?.name ?? "";
  }
  return "";
}

async function visibleKnowledgeLinks(
  db: DB,
  userId: string,
  sources: ReadonlyMap<string, { title: string }>,
  endpoint?: { kind: string; id: string },
) {
  let query = db.selectFrom("knowledge_links").selectAll()
    .where("id", "not in", db.selectFrom("knowledge_link_hides").select("link_id").where("user_id", "=", userId));
  if (endpoint) {
    const { kind, id } = endpoint;
    query = query.where("relation", "!=", "similar").where((eb) => eb.or([
      eb.and({ from_kind: kind, from_id: id }),
      eb.and({ to_kind: kind, to_id: id }),
    ]));
  } else {
    // Filter before pagination and topic clustering. Keyword links are only
    // maintained when the site is not using vector recommendations.
    query = query.where((eb) => eb.or([
      eb("relation", "!=", "similar"),
      eb.and([
        eb("score", ">", 0),
        eb("reason", "!=", semanticSimilarityReason),
        eb.not(eb.exists(eb.selectFrom("search_settings").select("id")
          .where("id", "=", "system").where("enabled", "=", 1).where((sub) =>
            sub.exists(sub.selectFrom("ai_hub_slots").select("slot").where("slot", "=", "embedding")
              .where((slot) => slot.or([slot("model_id", "is not", null), slot("hub_model_id", "is not", null)]))),
          ))),
      ]),
    ]));
  }
  const links = await query.orderBy("score", "desc").limit(200).execute();
  const visibleLinks = [];
  for (const link of links) {
    const fromVisible = sources.has(`${link.from_kind}:${link.from_id}`) || await endpointVisible(db, userId, link.from_kind, link.from_id);
    const toVisible = sources.has(`${link.to_kind}:${link.to_id}`) || await endpointVisible(db, userId, link.to_kind, link.to_id);
    if (!fromVisible || !toVisible) continue;
    visibleLinks.push({
      ...link,
      fromTitle: sources.get(`${link.from_kind}:${link.from_id}`)?.title || await sourceLabel(db, link.from_kind, link.from_id),
      toTitle: sources.get(`${link.to_kind}:${link.to_id}`)?.title || await sourceLabel(db, link.to_kind, link.to_id),
    });
  }
  return visibleLinks;
}

export async function withRelatedLinks(
  tx: DB,
  userId: string,
  source: KnowledgeChunk,
  ranked: Array<Schema["knowledge_links"] & { fromTitle: string; toTitle: string }>,
) {
  const existing = await visibleKnowledgeLinks(
    tx, userId, new Map([[`${source.kind}:${source.sourceId}`, source]]),
    { kind: source.kind, id: source.sourceId },
  );
  return [...ranked, ...existing].slice(0, 40);
}

export async function knowledgeGraph(db: DB, userId: string) {
  const tokens = readerTokensFor(userId);
  const rows = await db.selectFrom("knowledge_chunks").selectAll().where((eb) => eb.or(tokens.map((token) => eb("reader_ids", "like", `%"${token}"%`)))).orderBy("updated_at", "desc").limit(500).execute();
  const visible = await currentFileSources(db, userId, rows.filter((row) => canReadChunk(JSON.parse(row.reader_ids), userId)));
  const sources = new Map<string, { kind: string; id: string; title: string; chunks: number }>();
  for (const row of visible) {
    const key = `${row.source_kind}:${row.source_id}`;
    const current = sources.get(key);
    if (current) current.chunks += 1;
    else sources.set(key, { kind: row.source_kind, id: row.source_id, title: row.title, chunks: 1 });
  }
  const visibleLinks = await visibleKnowledgeLinks(db, userId, sources);
  const gaps = await db.selectFrom("knowledge_gaps").selectAll().where("user_id", "=", userId).orderBy("created_at", "desc").limit(20).execute();
  for (const gap of gaps) {
    if (gap.status !== "open") continue;
    const covered = visible.some((row) => matchKnowledge(gap.query, `${row.title}\n${row.text}`)?.lead);
    if (!covered) continue;
    await db.updateTable("knowledge_gaps").set({ status: "covered" }).where("id", "=", gap.id).execute();
    gap.status = "covered";
  }
  const listed = [...sources.values()];
  return {
    sources: listed,
    links: visibleLinks.slice(0, 40),
    gaps,
    topics: clusterTopics(listed, visibleLinks),
  };
}

function clusterTopics(
  sources: Array<{ kind: string; id: string; title: string; chunks: number }>,
  links: Array<{ from_kind: string; from_id: string; to_kind: string; to_id: string; relation: string }>,
) {
  const list = sources.slice(0, 120);
  const parent = list.map((_, index) => index);
  const find = (index: number): number => {
    let cursor = index;
    while (parent[cursor] !== cursor) cursor = parent[cursor]!;
    parent[index] = cursor;
    return cursor;
  };
  const unite = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a !== b) parent[b] = a;
  };
  const titles = list.map((source) => source.title.toLocaleLowerCase());
  const terms = list.map((source) => contentTerms(source.title));
  const frequency = new Map<string, number>();
  for (const row of terms) for (const term of new Set(row)) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      if (titles[i] && titles[i] === titles[j]) unite(i, j);
      const shared = terms[i]!.filter((term) => titles[j]!.includes(term));
      if (shared.length >= 2 || (shared.length === 1 && (frequency.get(shared[0]!) ?? 0) <= 4)) unite(i, j);
    }
  }
  const index = new Map(list.map((source, position) => [`${source.kind}:${source.id}`, position]));
  for (const link of links) {
    if (link.relation !== "similar") continue;
    const from = index.get(`${link.from_kind}:${link.from_id}`);
    const to = index.get(`${link.to_kind}:${link.to_id}`);
    if (from !== undefined && to !== undefined) unite(from, to);
  }
  const groups = new Map<number, typeof list>();
  for (let index = 0; index < list.length; index += 1) {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(list[index]!);
    groups.set(root, group);
  }
  return [...groups.values()].map((group) => {
    const counts = new Map<string, number>();
    for (const source of group) for (const term of contentTerms(source.title)) counts.set(term, (counts.get(term) ?? 0) + 1);
    const distinctTitles = new Set(group.map((source) => source.title));
    const sharedLabel = [...counts.entries()].filter((entry) => entry[1] >= 2).sort((left, right) => right[1] - left[1] || right[0].length - left[0].length)[0]?.[0];
    const label = distinctTitles.size === 1 ? group[0]!.title : sharedLabel || group[0]!.title;
    return {
      label,
      sources: group.map((source) => ({
        ...source,
        words: contentTerms(source.title).filter((term) => group.some((other) => other.id !== source.id && other.title.toLocaleLowerCase().includes(term))).slice(0, 4).join("、"),
      })),
    };
  }).sort((left, right) => right.sources.length - left.sources.length);
}

async function endpointVisible(db: DB, userId: string, kind: string, id: string) {
  if (!await currentFileSourceAccess(db, userId, kind, id)) return false;
  if (kind === "folder") return canReadChunk(await folderReaders(db, id), userId);
  if (kind === "library" || kind === "document") return (await documentReaders(db, id)).readers.some((reader) => readerTokensFor(userId).includes(reader));
  if (kind === "file") return (await fileRecord(db, id)).readers.some((reader) => readerTokensFor(userId).includes(reader));
  return false;
}

export async function hideKnowledgeLink(db: DB, userId: string, linkId: string) {
  await db.insertInto("knowledge_link_hides").values({
    user_id: userId,
    link_id: linkId,
    created_at: new Date().toISOString(),
  }).onConflict((oc) => oc.columns(["user_id", "link_id"]).doNothing()).execute();
}

async function upsertOrganizeLink(db: DB, fromKind: string, fromId: string, toKind: string, toId: string, score: number, reason: string) {
  await db.insertInto("knowledge_links").values({
    id: randomUUID(),
    from_kind: fromKind,
    from_id: fromId,
    to_kind: toKind,
    to_id: toId,
    relation: "organize",
    score,
    reason: reason.slice(0, 300),
    created_at: new Date().toISOString(),
  }).onConflict((oc) => oc.columns(["from_kind", "from_id", "to_kind", "to_id", "relation"]).doUpdateSet({
    score,
    reason: reason.slice(0, 300),
  })).execute();
}

export async function suggestFolder(db: DB, userId: string, folderId: string) {
  if (!canReadChunk(await folderReaders(db, folderId), userId)) return [];
  const files = await db.selectFrom("file_items").select(["id", "name"]).where("parent_type", "=", "folder").where("parent_id", "=", folderId).where("deleted_at", "is", null).limit(40).execute();
  const documents = await db.selectFrom("knowledge_chunks").select(["source_id", "title", "text", "reader_ids"]).where("source_kind", "=", "document").limit(200).execute();
  const created = [];
  for (const file of files) {
    const terms = knowledgeTerms(file.name.replace(/\.[a-z0-9]{1,8}$/i, ""));
    if (!terms.length) continue;
    for (const document of documents) {
      if (!canReadChunk(JSON.parse(document.reader_ids), userId)) continue;
      const shared = contentTerms(file.name.replace(/\.[a-z0-9]{1,8}$/i, "")).filter((term) => `${document.title}\n${document.text}`.toLocaleLowerCase().includes(term));
      if (!shared.length) continue;
      const reason = `共用「${shared.slice(0, 4).join("、")}」。文件夹中的「${file.name}」与文档「${document.title}」接近，建议归入同一主题`;
      await upsertOrganizeLink(db, "folder", folderId, "document", document.source_id, shared.length / terms.length, reason);
      created.push(reason);
      break;
    }
  }
  return created;
}

export async function suggestLibrary(db: DB, userId: string, libraryId: string) {
  const library = await documentReaders(db, libraryId);
  if (!library.readers.some((reader) => readerTokensFor(userId).includes(reader))) return [];
  const docs = await db.selectFrom("resources").select(["id", "title"]).where("library_id", "=", libraryId).where("kind", "=", "document").where("deleted_at", "is", null).limit(80).execute();
  const created = [];
  for (let i = 0; i < docs.length; i += 1) {
    for (const other of docs.slice(i + 1)) {
      const shared = contentTerms(docs[i]!.title).filter((term) => other.title.toLocaleLowerCase().includes(term));
      if (!shared.length) continue;
      const reason = `共用「${shared.slice(0, 4).join("、")}」。知识库中「${docs[i]!.title}」和「${other.title}」主题接近，可以放在相邻目录`;
      await upsertOrganizeLink(db, "library", libraryId, "document", other.id, 0.5, reason);
      created.push(reason);
      break;
    }
  }
  return created.slice(0, 12);
}
