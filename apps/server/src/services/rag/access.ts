import type { DB } from "@db/index.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import { requireCapability } from "@core/modules/access/operation-policy.js";
import { fail } from "@core/shared/errors.js";

export async function ragEnabled(db: DB) {
  const row = await db
    .selectFrom("search_settings")
    .select("rag_enabled")
    .where("id", "=", "system")
    .executeTakeFirst();
  return row?.rag_enabled === 1;
}

export async function requireRagAccess(
  db: DB,
  actor: Actor,
  tool: "rag_retrieve" | "document_outline",
) {
  if (!(await ragEnabled(db)))
    fail(403, "检索服务已关闭", { code: "rag_disabled" });
  await requireCapability(db, actor.id, "ai.rag");
  await requireCapability(
    db,
    actor.id,
    tool === "rag_retrieve" ? "rag.retrieve" : "document.outline",
  );
}

/** A slow vector query may outlive the site switch or an account grant. */
export async function withRagAccess<T>(
  db: DB,
  actor: Actor,
  tool: "rag_retrieve" | "document_outline",
  run: () => Promise<T>,
) {
  await requireRagAccess(db, actor, tool);
  const value = await run();
  await requireRagAccess(db, actor, tool);
  return value;
}
