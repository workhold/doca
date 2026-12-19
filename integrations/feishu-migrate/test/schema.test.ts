import { describe, expect, it } from "vitest";
import { MIGRATION_SCHEMA_SQL } from "../src/schema.js";

function tables(sql: string): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const regex = /CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g;
  for (const match of sql.matchAll(regex)) {
    const tableName = match[1];
    const body = match[2];
    if (!tableName || !body) continue;
    const columns = body
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(/\s+/)[0])
      .filter((name): name is string => Boolean(name))
      .filter(
        (name) => !name.startsWith("PRIMARY") && !name.startsWith("FOREIGN"),
      );
    result.set(tableName, columns);
  }
  return result;
}

describe("migration schema naming", () => {
  const schema = tables(MIGRATION_SCHEMA_SQL);

  it("declares the control-plane tables", () => {
    expect([...schema.keys()].sort()).toEqual(
      [
        "migrate_asset",
        "migrate_comment",
        "migrate_job",
        "migrate_log",
        "migrate_mapping",
        "migrate_setting",
        "migrate_item",
      ].sort(),
    );
  });

  it("uses <table>_id primary keys", () => {
    for (const [table, columns] of schema) {
      expect(columns[0], `${table} primary key`).toBe(`${table}_id`);
    }
  });

  it("does not use bare generic names", () => {
    for (const [table, columns] of schema) {
      expect(columns, table).not.toContain("id");
      expect(columns, table).not.toContain("status");
      expect(columns, table).not.toContain("created_at");
      expect(columns, table).not.toContain("updated_at");
    }
  });

  it("uses the standard suffixes", () => {
    const item = schema.get("migrate_item") ?? [];
    for (const column of [
      "block_cnt",
      "image_cnt",
      "comment_cnt",
      "retry_cnt",
    ]) {
      expect(item).toContain(column);
    }
    for (const column of ["start_time", "finish_time", "lock_time"]) {
      expect(item).toContain(column);
    }
    expect(schema.get("migrate_asset")).toContain("file_digest");
    expect(schema.get("migrate_asset")).toContain("digest_algorithm");
    expect(schema.get("migrate_comment")).toContain("display_no");
  });

  it("keeps audit fields on mutable tables", () => {
    for (const table of ["migrate_job", "migrate_item"]) {
      const columns = schema.get(table) ?? [];
      expect(columns).toEqual(
        expect.arrayContaining(["create_time", "update_time", "version"]),
      );
    }
  });

  it("does not store document bodies or asset bytes", () => {
    const columns = [...schema.values()].flat();
    for (const forbidden of [
      "content_body",
      "markdown_content",
      "file_bytes",
      "comment_html",
    ]) {
      expect(columns).not.toContain(forbidden);
    }
  });
});
