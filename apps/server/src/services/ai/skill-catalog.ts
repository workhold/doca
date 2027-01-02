import type { DB } from "@db/index.js";
import { readOfficialSkills } from "@core/modules/ai/config.js";
import { AppError } from "@core/shared/errors.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import type { AssistantSkill } from "./external-tools.js";

/** A corrupt skill record must neither authorize a skill nor disable Hub chat.
 * The administrator read and save paths still reject invalid settings. */
export async function enabledOfficialSkills(db: DB) {
  try {
    const { skills } = await readOfficialSkills(db);
    return skills.filter((skill) => skill.enabled);
  } catch (error) {
    if (
      error instanceof AppError &&
      error.status === 503 &&
      (error.message === "ai_hub_legacy_config_invalid" ||
        error.message === "ai_hub_invalid_official_skills")
    )
      return [];
    throw error;
  }
}

export async function currentAssistantSkills(
  db: DB,
  userId: string,
  personalIds?: readonly string[],
): Promise<AssistantSkill[]> {
  const skills = await enabledOfficialSkills(db);
  const personal = await db
    .selectFrom("ai_skills")
    .selectAll()
    .where("user_id", "=", userId)
    .where("enabled", "=", 1)
    .execute();
  return [
    ...skills,
    ...[...pluginServices(db).skills.values()].map((skill) => ({
      ...skill,
      formats: [...skill.formats],
    })),
    ...personal
      .filter((skill) => !personalIds || personalIds.includes(skill.id))
      .map((skill) => ({
        ...skill,
        formats: JSON.parse(skill.formats) as string[],
      })),
  ].map(({ id, name, description, content, formats }) => ({
    id,
    name,
    description,
    content,
    formats,
  }));
}

/**
 * Builds a bounded, host-authenticated prompt note for skills explicitly selected
 * by the composer. The catalog has already removed disabled and unavailable
 * skills, so foreign IDs can never enter the model context.
 */
export function selectedSkillInstruction(
  catalog: readonly AssistantSkill[],
  selectedIds: readonly string[],
): string {
  const ids = new Set(selectedIds);
  const selected = catalog.filter((skill) => ids.has(skill.id));
  if (!selected.length) return "";
  return [
    "【用户本轮明确选择的 Doca Skill】",
    ...selected.map(
      (skill) =>
        `- ${skill.id}（${skill.name}，适用 ${skill.formats.join("、") || "通用"}）：${skill.description}。执行前必须先 load_skill(${skill.id})，优先按完整手册执行，不要把技能名称当作用户正文。`,
    ),
  ].join("\n");
}
