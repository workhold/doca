import { aiUser } from "@core/modules/ai/config.js";
import type { DB } from "@db/index.js";

/** A preference is a hint, never a model grant. Keep the stored value intact. */
export async function chatPreferences(
  db: DB,
  userId: string,
  available: readonly { id: string }[],
) {
  const prefs = await aiUser(db, userId);
  return available.some((model) => model.id === prefs.default_model)
    ? prefs
    : { ...prefs, default_model: null };
}
