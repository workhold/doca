import type { DocaHttpClient } from "./http-client.js";
import { MigrationInterruption } from "../jobs/state.js";

export async function requireRestrictedLibrary(
  client: DocaHttpClient,
  libraryId: string,
) {
  const library = await client.getResource(libraryId);
  const reasons: string[] = [];
  if (library.kind !== "library")
    reasons.push(`目标不是知识库（当前 ${library.kind ?? "未知"}）`);
  if (!["private", "collaborative"].includes(library.accessState ?? ""))
    reasons.push(
      `访问范围不是私有/受邀协作（当前 ${library.accessState ?? "未知"}）`,
    );
  if (library.visibility !== "invited")
    reasons.push(`可见性不是邀请可见（当前 ${library.visibility ?? "未知"}）`);
  if (!["owner", "manager", "editor"].includes(library.role ?? ""))
    reasons.push(
      `迁移账号角色是 ${library.role ?? "未知"}，需要 owner/manager/editor`,
    );
  if (reasons.length > 0)
    throw new MigrationInterruption(
      "TARGET_LIBRARY_UNSAFE",
      `目标知识库不可用：${reasons.join("；")}`,
    );
  return library;
}

export async function requireRestrictedDocument(
  client: DocaHttpClient,
  id: string,
  libraryId: string,
  actorId: string,
) {
  const document = await client.getResource(id);
  if (
    document.kind !== "document" ||
    document.libraryId !== libraryId ||
    !["private", "collaborative"].includes(document.accessState ?? "") ||
    document.ownerId !== actorId
  ) {
    throw new MigrationInterruption(
      "TARGET_CHANGED",
      "目标文档的所属知识库、所有者或访问范围已经改变",
    );
  }
  return document;
}
