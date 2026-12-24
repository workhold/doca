import type { DB } from "../../../../db/src/index.js";
import { databaseDriver, transact } from "../../../../db/src/transactions.js";
import { queueHistoryBacklog } from "../../../../db/src/history-schema.js";
import { fail } from "../../shared/errors.js";
import { securityAudit } from "../identity/accounts.js";
import type { Actor } from "../identity/passwords.js";

// Serialize snapshot creation and final deletion with a policy change.
// SQLite retries a conflicting read/write transaction with a fresh snapshot.
export async function readHistoryPolicy(db: DB, lock = false) {
  let query = db
    .selectFrom("settings")
    .select(["history_sampling", "history_revision"])
    .where("id", "=", "system");
  if (lock && databaseDriver(db) === "postgres") query = query.forShare();
  const row = await query.executeTakeFirstOrThrow();
  return {
    enabled: row.history_sampling === 1,
    revision: row.history_revision,
  };
}

export function adminHistoryPolicy(
  db: DB,
  actor: Actor,
  change?: {
    enabled: boolean;
    revision: number;
  },
) {
  return transact(db, async (tx) => {
    const user = await tx
      .selectFrom("users")
      .select("admin")
      .where("id", "=", actor.id)
      .where("status", "=", "active")
      .executeTakeFirst();
    if (!user?.admin) fail(403, "需要系统管理员权限");
    const current = await readHistoryPolicy(tx);
    if (!change) return current;
    if (current.revision !== change.revision) fail(409, "设置已被修改，请刷新");
    if (current.enabled === change.enabled) return current;
    const next = { enabled: change.enabled, revision: current.revision + 1 };
    const saved = await tx
      .updateTable("settings")
      .set({
        history_sampling: Number(next.enabled),
        history_revision: next.revision,
      })
      .where("id", "=", "system")
      .where("history_revision", "=", current.revision)
      .executeTakeFirst();
    if (!saved.numUpdatedRows) fail(409, "设置已被修改，请刷新");
    if (!next.enabled) await queueHistoryBacklog(tx);
    await securityAudit(tx, actor.id, null, "admin.history_sampling_changed", {
      before: current,
      after: next,
    });
    return next;
  });
}
