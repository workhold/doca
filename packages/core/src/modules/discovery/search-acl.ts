import { sql } from "kysely";
import type { DB, Resource } from "../../../../db/src/index.js";
import { accessContext } from "../access/queries.js";
import { policySource } from "../access/inheritance.js";
import {
  namedPermission,
  groupPermission,
  type Grant,
} from "../access/policy.js";
import { isRetiredKnowledgeSessionFile } from "../knowledge/file-folders.js";
import {
  documentParentKey,
  fileExtractText,
  fileParentKey,
  type ChunkFormat,
} from "./chunking.js";

export type ChunkRecord = {
  id: string;
  ownerId: string;
  updatedAt: string;
  title: string;
  text: string;
  readers: string[];
  libraryId: string | null;
  format: ChunkFormat;
  parentKey: string;
  file?: {
    objectId: string;
    mime: string;
  };
};

// Compute positive index tokens only. Search results still require host authorization.
function documentReaderIds(
  resource: Resource,
  resources: Map<string, Resource>,
  grants: Map<string, Grant[]>,
  active: ReadonlySet<string>,
) {
  const path = new Map<string, Resource>();
  let cursor: Resource | undefined = resource;
  while (cursor && !path.has(cursor.id)) {
    path.set(cursor.id, cursor);
    cursor = resources.get(cursor.parent_id ?? cursor.library_id ?? "");
  }
  const library = resources.get(resource.library_id ?? "");
  if (library) path.set(library.id, library);
  const scope = [...path.values()];
  const rules = scope.flatMap((row) => grants.get(row.id) ?? []);
  const personal = rules.filter((rule) => !rule.groupId);
  const candidates = new Set([
    ...scope.map((row) => row.owner_id),
    ...personal.map((rule) => rule.user_id),
  ]);
  const readers = new Set<string>();
  for (const id of candidates) {
    if (
      active.has(id) &&
      namedPermission(
        resource,
        { id, admin: 0, display_name: "" },
        scope,
        personal,
      ) > 0
    )
      readers.add(id);
  }
  // A group's inherited permission is the same for all members. Checking it
  // once avoids scanning the entire membership for every individual reader.
  const groups = new Map<string, string[]>();
  for (const rule of rules)
    if (rule.groupId) groups.set(rule.groupId, rule.memberIds ?? []);
  for (const [group, members] of groups) {
    if (groupPermission(resource, group, scope, rules) > 0)
      for (const member of members) if (active.has(member)) readers.add(member);
  }
  const visibility = policySource(resource, scope, "visibility").visibility;
  if (visibility === "public") readers.add("visibility:public");
  if (visibility === "public" || visibility === "authenticated")
    readers.add("visibility:authenticated");
  return [...readers].sort();
}

async function documentAudience(db: DB, ids: readonly string[]) {
  const result = new Map<string, { resource: Resource; readers: string[] }>();
  if (!ids.length) return result;
  const ctx = await accessContext(db, null, ids);
  const resources = new Map(
    ctx.resources.map((resource) => [resource.id, resource]),
  );
  const grants = new Map<string, Grant[]>();
  for (const grant of ctx.grants) {
    const group = grants.get(grant.resource_id) ?? [];
    group.push(grant);
    grants.set(grant.resource_id, group);
  }
  const books = await db
    .selectFrom("knowledge_books")
    .select("id")
    .where("id", "in", ids)
    .execute();
  const excluded = new Set(books.map((row) => row.id));
  for (const id of ids) {
    const resource = resources.get(id);
    if (
      !resource ||
      resource.deleted_at ||
      resource.purged_at ||
      excluded.has(id)
    )
      continue;
    if (resource.library_id) {
      const library = resources.get(resource.library_id);
      if (!library || library.deleted_at || library.purged_at) continue;
    }
    result.set(id, {
      resource,
      readers: documentReaderIds(
        resource,
        resources,
        grants,
        ctx.activeUserIds,
      ),
    });
  }
  return result;
}

export async function documentRecords(
  db: DB,
  ids: readonly string[],
  includeLibraries = false,
) {
  const audience = await documentAudience(db, ids);
  const result = new Map<string, ChunkRecord>();
  if (!audience.size) return result;
  const states = await db
    .selectFrom("document_states")
    .select(["resource_id", "text"])
    .where("resource_id", "in", [...audience.keys()])
    .execute();
  const text = new Map(states.map((row) => [row.resource_id, row.text]));
  for (const [id, { resource, readers }] of audience) {
    if (!includeLibraries && resource.kind !== "document") continue;
    result.set(id, {
      id,
      ownerId: resource.owner_id,
      updatedAt: resource.updated_at,
      title: resource.title,
      text: text.get(id) ?? "",
      readers,
      libraryId: resource.library_id,
      format: resource.format,
      parentKey: documentParentKey(id),
    });
  }
  return result;
}

/** Resolve inherited publications and shared-root grants once per folder batch. */
export async function folderReaderIds(db: DB, ids: readonly string[]) {
  const result = new Map<string, Set<string>>();
  if (!ids.length) return result;
  const { rows } = await sql<{ leaf: string; reader: string }>`
 with recursive path(leaf,id,parent_id) as (
   select id,id,parent_id from file_folders where id in (${sql.join(ids)}) and deleted_at is null
   union
   select path.leaf,f.id,f.parent_id from file_folders f join path on f.id=path.parent_id
    where path.parent_id<>'shared' and f.deleted_at is null
 )
 select path.leaf, f.owner_id as reader from path join file_folders f on f.id=path.leaf where path.id=path.leaf
 union all select path.leaf,s.user_id from path join file_folder_shares s on s.folder_id=path.id where path.parent_id='shared'
 union all select path.leaf,m.user_id from path
   join file_folder_group_grants gg on gg.folder_id=path.id
   join user_groups g on g.id=gg.group_id and g.dissolved_at is null
   join user_group_members m on m.group_id=g.id
   join users u on u.id=m.user_id and u.status='active'
   where path.parent_id='shared'
 union all select path.leaf,'visibility:public' from path join folder_publications p on p.folder_id=path.id and p.enabled=1
 `.execute(db);
  for (const { leaf, reader } of rows) {
    const readers = result.get(leaf) ?? new Set<string>();
    readers.add(reader);
    if (reader === "visibility:public") readers.add("visibility:authenticated");
    result.set(leaf, readers);
  }
  return result;
}

export async function fileRecords(db: DB, ids: readonly string[]) {
  const result = new Map<string, ChunkRecord>();
  if (!ids.length) return result;
  const items = await db
    .selectFrom("file_items as f")
    .innerJoin("file_storage_objects as o", "o.id", "f.storage_object_id")
    .leftJoin("file_extracts as e", "e.storage_object_id", "o.id")
    .select([
      "f.id",
      "f.name",
      "f.owner_id",
      "f.updated_at",
      "f.parent_type",
      "f.parent_id",
      "f.metadata",
      "f.mime",
      "f.storage_object_id",
      "f.ai_description_override",
      "o.ai_description",
      "e.result as extract",
      "e.status as extract_status",
    ])
    .where("f.id", "in", ids)
    .where("f.deleted_at", "is", null)
    .execute();
  const parents = (type: string) => [
    ...new Set(
      items
        .filter((item) => item.parent_type === type)
        .map((item) => item.parent_id),
    ),
  ];
  const docs = await documentAudience(db, parents("document"));
  const folders = await folderReaderIds(db, parents("folder"));
  for (const item of items) {
    if (isRetiredKnowledgeSessionFile(item.metadata)) continue;
    const parent =
      item.parent_type === "document" ? docs.get(item.parent_id) : undefined;
    const folder =
      item.parent_type === "folder" ? folders.get(item.parent_id) : undefined;
    if (
      (item.parent_type === "document" && !parent) ||
      (item.parent_type === "folder" && !folder)
    )
      continue;
    // Match the fallback index without importing another copy's override.
    const descriptions = new Set([
      item.ai_description_override,
      item.ai_description,
    ]);
    const extract =
      item.extract_status === "ready" ? fileExtractText(item.extract) : "";
    result.set(item.id, {
      id: item.id,
      ownerId: item.owner_id,
      updatedAt: item.updated_at,
      title: item.name,
      text: [item.name, ...descriptions, extract].filter(Boolean).join("\n"),
      readers:
        parent?.readers ?? (folder ? [...folder].sort() : [item.owner_id]),
      libraryId: parent?.resource.library_id ?? null,
      format: "file",
      parentKey: fileParentKey(item.storage_object_id),
      file: {
        objectId: item.storage_object_id,
        mime: item.mime,
      },
    });
  }
  return result;
}
