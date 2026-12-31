import { createHash } from "node:crypto";
import type { DB } from "../../../../db/src/schema.js";
import { fail } from "../../shared/errors.js";

// Check identifiers before filtering malformed rows. Their position must
// never decide which vendor receives a model request.
export function duplicateLegacyIds(items: readonly unknown[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const item of items) {
    if (
      !item ||
      typeof item !== "object" ||
      !("id" in item) ||
      typeof item.id !== "string"
    )
      continue;
    if (seen.has(item.id)) duplicates.add(item.id);
    seen.add(item.id);
  }
  return duplicates;
}

function hash(value: object) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Keep the original JSON field order and all non-skill inputs. The revision
// still protects a preview from any intervening account_settings write.
export function legacyImportDigest(value: object) {
  const { officialSkills: _, ...source } = value as Record<string, unknown>;
  return hash(source);
}

async function matchingReceipts(db: DB, value: object) {
  const digest = legacyImportDigest(value);
  const historical = hash(value);
  const rows = await db
    .selectFrom("ai_hub_imports")
    .selectAll()
    .where("source_digest", "in", [digest, historical])
    .execute();
  return { digest, rows };
}

// Before changing the only field excluded from the digest, keep the last
// provable link to an old whole-object receipt, including a rolled-back one.
export async function alignSkillImportReceipt(tx: DB, before: object) {
  const { digest, rows } = await matchingReceipts(tx, before);
  const row = rows[0];
  if (rows.length !== 1 || !row || row.source_digest === digest) return;
  const result = await tx
    .updateTable("ai_hub_imports")
    .set({ source_digest: digest })
    .where("id", "=", row.id)
    .where("source_digest", "=", row.source_digest)
    .executeTakeFirst();
  if (!result.numUpdatedRows) fail(409, "ai_hub_legacy_digest_conflict");
}

export async function legacyImportReceipt(
  db: DB,
  value: object,
  vendors: readonly { id: string }[],
) {
  const { digest, rows } = await matchingReceipts(db, value);
  if (rows.length === 1) return { digest, receipt: rows[0], ambiguous: false };
  if (rows.length > 1) return { digest, receipt: undefined, ambiguous: true };

  // An old skills edit may have destroyed the only reproducible hash.
  // Overlap can block duplicate creation, never prove ownership for rollback.
  const ids = new Set(vendors.map((v) => v.id));
  const prior = await db
    .selectFrom("ai_hub_imports")
    .select("mapping_json")
    .execute();
  const ambiguous = prior.some(({ mapping_json }) => {
    try {
      const { connections } = JSON.parse(mapping_json);
      return (
        !Array.isArray(connections) ||
        connections.some(
          (v) => typeof v?.legacyId !== "string" || ids.has(v.legacyId),
        )
      );
    } catch {
      return true;
    }
  });
  return { digest, receipt: undefined, ambiguous };
}
