import type { DB } from "@db/index.js";
import { readOfficialSkills } from "@core/modules/ai/config.js";
import { pluginServices } from "@core/shared/plugin-services.js";
import type { AssistantSkill } from "./external-tools.js";

export async function currentAssistantSkills(
  db: DB,
  userId: string,
): Promise<AssistantSkill[]> {
  const { skills } = await readOfficialSkills(db);
  const personal = await db
    .selectFrom("ai_skills")
    .selectAll()
    .where("user_id", "=", userId)
    .where("enabled", "=", 1)
    .execute();
  return [
    ...skills.filter((skill) => skill.enabled),
    ...[...pluginServices(db).skills.values()].map((skill) => ({
      ...skill,
      formats: [...skill.formats],
    })),
    ...personal.map((skill) => ({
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
