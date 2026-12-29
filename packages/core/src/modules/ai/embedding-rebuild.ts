import type { DB, Schema } from "../../../../db/src/index.js";
import { databaseDriver } from "../../../../db/src/transactions.js";
import { fail } from "../../shared/errors.js";

export type EmbeddingRebuild = Schema["ai_hub_embedding_rebuilds"];

export function activeRebuild(db: DB) {
  return db
    .selectFrom("ai_hub_embedding_rebuilds")
    .selectAll()
    .where("active_key", "=", "system")
    .executeTakeFirst();
}

// Lock the same row before competing lifecycle mutations, including when no
// journal or slot exists yet. SQLite transactions already serialize writers.
export async function lockSearchSettings(tx: DB) {
  const q = tx
    .selectFrom("search_settings")
    .selectAll()
    .where("id", "=", "system");
  return (
    databaseDriver(tx) === "postgres" ? q.forUpdate() : q
  ).executeTakeFirstOrThrow();
}

export async function requireNoRebuild(db: DB) {
  if (await activeRebuild(db)) fail(409, "ai_hub_rebuild_in_progress");
}

export function embeddingPhase(status: string) {
  const writesPaused = !["queued", "building"].includes(status);
  return {
    writesPaused,
    readsPaused: writesPaused && !["draining", "cancelling"].includes(status),
  };
}

export async function readsPaused(db: DB) {
  const op = await activeRebuild(db);
  return !!op && embeddingPhase(op.status).readsPaused;
}

export async function writesPaused(db: DB) {
  const op = await activeRebuild(db);
  return !!op && embeddingPhase(op.status).writesPaused;
}
