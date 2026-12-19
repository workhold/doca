/**
 * Plugin control-plane schema.
 *
 * `MIGRATION_SCHEMA` is the single source of truth: the host uses it with
 * `defineSchema`, and tests/SQL tooling derive DDL from it. These tables never
 * store document bodies, asset bytes, or rendered comments.
 */
const text = { type: "text", nullable: false } as const;
const nullableText = { type: "text", nullable: true } as const;
const int = { type: "integer", nullable: false } as const;

export const MIGRATION_SCHEMA = {
  version: 1,
  tables: {
    migrate_job: {
      columns: {
        migrate_job_id: text,
        source_object_type: text,
        source_object_token: text,
        source_object_title: text,
        source_url: nullableText,
        source_mode: nullableText,
        include_children: int,
        target_library_id: text,
        target_parent_id: nullableText,
        scan_summary: nullableText,
        migrate_option: text,
        migrate_job_status: text,
        total_item_cnt: int,
        succeeded_item_cnt: int,
        failed_item_cnt: int,
        skipped_item_cnt: int,
        error_code: nullableText,
        error_message: nullableText,
        start_time: nullableText,
        finish_time: nullableText,
        create_by: text,
        create_time: text,
        update_time: text,
        is_deleted: int,
        version: int,
      },
      primaryKey: ["migrate_job_id"],
      unique: [],
    },
    migrate_item: {
      columns: {
        migrate_item_id: text,
        migrate_job_id: text,
        source_object_token: text,
        source_object_type: text,
        source_object_title: text,
        source_url: nullableText,
        parent_token: nullableText,
        level: int,
        item_type: nullableText,
        notes: nullableText,
        migrate_item_status: text,
        doca_resource_id: nullableText,
        resource_format: nullableText,
        block_cnt: int,
        table_cnt: int,
        image_cnt: int,
        attachment_cnt: int,
        comment_cnt: int,
        content_size: int,
        retry_cnt: int,
        error_code: nullableText,
        error_message: nullableText,
        lock_time: nullableText,
        start_time: nullableText,
        finish_time: nullableText,
        create_time: text,
        update_time: text,
        is_deleted: int,
        version: int,
      },
      primaryKey: ["migrate_item_id"],
      unique: [],
    },
    migrate_mapping: {
      columns: {
        migrate_mapping_id: text,
        source_object_token: text,
        source_object_type: text,
        target_library_id: text,
        doca_resource_id: text,
        migrate_job_id: text,
        create_time: text,
      },
      primaryKey: ["migrate_mapping_id"],
      unique: [
        ["source_object_token", "source_object_type", "target_library_id"],
      ],
    },
    migrate_asset: {
      columns: {
        migrate_asset_id: text,
        source_object_token: text,
        file_name: text,
        mime_type: text,
        file_size: int,
        file_digest: text,
        digest_algorithm: text,
        doca_resource_id: text,
        doca_asset_id: nullableText,
        doca_file_item_id: nullableText,
        create_time: text,
      },
      primaryKey: ["migrate_asset_id"],
      unique: [["source_object_token", "doca_resource_id"]],
    },
    migrate_comment: {
      columns: {
        migrate_comment_id: text,
        source_comment_id: text,
        migrate_job_id: text,
        source_object_token: text,
        display_no: int,
        is_whole: int,
        is_solved: int,
        solver_open_id: nullableText,
        author_open_id: text,
        author_name: nullableText,
        quote_content: nullableText,
        reply_cnt: int,
        comment_time: nullableText,
        create_time: text,
      },
      primaryKey: ["migrate_comment_id"],
      unique: [["source_comment_id", "migrate_job_id"]],
    },
    migrate_log: {
      columns: {
        migrate_log_id: text,
        migrate_job_id: text,
        migrate_item_id: nullableText,
        log_level: text,
        error_code: nullableText,
        log_message: text,
        log_detail: nullableText,
        create_time: text,
      },
      primaryKey: ["migrate_log_id"],
      unique: [],
    },
    migrate_setting: {
      columns: {
        migrate_setting_id: text,
        setting_key: text,
        setting_value: text,
        create_time: text,
        update_time: text,
      },
      primaryKey: ["migrate_setting_id"],
      unique: [["setting_key"]],
    },
  },
} as const;

export type MigrationSchema = typeof MIGRATION_SCHEMA;

/** Generates SQLite/PostgreSQL-compatible DDL from the single declaration. */
export function generateMigrationDdl(
  schema: MigrationSchema = MIGRATION_SCHEMA,
): string {
  const statements: string[] = [];
  for (const [table, definition] of Object.entries(schema.tables)) {
    const columns = Object.entries(
      definition.columns as Record<string, { type: string; nullable: boolean }>,
    ).map(([name, column]) => {
      const type = column.type === "integer" ? "INTEGER" : "TEXT";
      const fallback =
        column.type === "integer" && !column.nullable ? " DEFAULT 0" : "";
      return `  ${name} ${type}${column.nullable ? "" : " NOT NULL"}${fallback}`;
    });
    const primaryKey = `  PRIMARY KEY (${definition.primaryKey.join(", ")})`;
    statements.push(
      `CREATE TABLE IF NOT EXISTS ${table} (\n${columns.join(",\n")},\n${primaryKey}\n);`,
    );
    for (const unique of definition.unique as readonly (readonly string[])[]) {
      statements.push(
        `CREATE UNIQUE INDEX IF NOT EXISTS uq_${table}_${unique.join("_")} ON ${table} (${unique.join(", ")});`,
      );
    }
  }
  return `${statements.join("\n\n")}\n`;
}

export const MIGRATION_SCHEMA_SQL = generateMigrationDdl();
