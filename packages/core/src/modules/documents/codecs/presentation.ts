import { validateRawPresentation, InvalidSlideState, presentationPlainText } from "@smartdoca/slides/core";
import * as Y from "yjs";
import {
  readDocument,
  validateDocument,
  type PresentationDocument,
} from "@smartdoca/slides/core";
import type { DB } from "../../../../../db/src/index.js";
import { fail } from "../../../shared/errors.js";

// The SDK calls its codec `eppt`, revision 6. Doca binds that revision into the
// negotiated codec since its common transport has no separate revision field.
export const PPT_CODEC = "eppt-yjs-v6";
export const PPT_SCHEMA = 2;
function bounded(
  value: any,
  assets: Set<string>,
  depth = 0,
  budget = { n: 0 },
) {
  if (++budget.n > 200000 || depth > 64) fail(413, "演示文稿结构过大");
  if (typeof value === "number" && !Number.isFinite(value))
    fail(400, "非法数值");
  if (typeof value === "string" && value.length > 100000) fail(413, "文本过长");
  if (value instanceof Uint8Array) fail(400, "资源必须通过系统上传");
  if (!value || typeof value !== "object") return;
  for (const [k, v] of Object.entries(value)) {
    if (
      [
        "__proto__",
        "constructor",
        "prototype",
        "data",
        "url",
        "href",
        "src",
        "sourceUrl",
      ].includes(k)
    )
      fail(400, "演示文稿包含不支持的属性或内嵌资源");
    if (k === "assetId" && !assets.has(String(v)))
      fail(400, "图片必须使用当前文档已上传的素材");
    bounded(v, assets, depth + 1, budget);
  }
}
async function assetIds(db: DB, id: string) {
  const rows = await db
    .selectFrom("assets")
    .select("id")
    .where("resource_id", "=", id)
    .where("deleted_at", "is", null)
    .where("mime", "like", "image/%")
    .execute();
  return new Set(rows.map((r) => r.id));
}
export async function validatePresentation(
  db: DB,
  id: string,
  value: PresentationDocument,
) {
  bounded(value, await assetIds(db, id));
  if (value.id !== id || (value.assets && Object.keys(value.assets).length))
    fail(400, "演示文稿身份或素材元数据无效");
  try {
    // Also validate unordered objects: projections must not hide invalid content.
    validateDocument({
      ...value,
      slideOrder: Object.keys(value.slides),
      slides: Object.fromEntries(
        Object.entries(value.slides).map(([k, s]) => [
          k,
          { ...s, elementOrder: Object.keys(s.elements) },
        ]),
      ),
    });
    validateDocument(value);
  } catch {
    fail(400, "无效的演示文稿内容");
  }
}
export async function validatePresentationUpdate(
  db: DB,
  id: string,
  bytes: Uint8Array,
) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    if (doc.store.pendingDs || doc.store.pendingStructs)
      fail(409, "更新缺少依赖");
    const authorized = await assetIds(db,id);
    try {
      validateRawPresentation(doc, raw => bounded(raw, authorized));
    } catch (error) {
      if (error instanceof InvalidSlideState) fail(400,error.message);
      throw error;
    }
    const value = readDocument(doc);
    await validatePresentation(db, id, value);
    const text = presentationPlainText(value);
    return {
      update: Y.encodeStateAsUpdate(doc),
      text,
      contentBytes: Buffer.byteLength(JSON.stringify(value)),
    };
  } finally {
    doc.destroy();
  }
}
