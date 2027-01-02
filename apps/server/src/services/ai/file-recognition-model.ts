import type { DB } from "@db/index.js";
import { aiConfig } from "@core/modules/ai/config.js";
import { hubBindings, routeModels, slotModelId } from "@core/modules/ai/hub.js";

/** A pending upload records the binding only. The worker resolves the current grant again. */
export async function pendingRecognitionModelId(db: DB) {
  const settings = await db
    .selectFrom("file_recognition_settings")
    .select("config")
    .where("id", "=", "default")
    .executeTakeFirst();
  if (!settings || !JSON.parse(settings.config).enabled) return null;
  return slotModelId("vision", (await hubBindings(db, ["vision"])).vision);
}

export async function recognitionModel(db: DB, expectedGrant?: string) {
  const { bindings, models } = await routeModels(
    db,
    await aiConfig(db),
    ["vision"],
    expectedGrant,
  );
  return models.find(
    (model) =>
      model.id === bindings.vision?.modelId && model.enabled && model.vision,
  );
}
