import { MIGRATION_SCHEMA } from "../../src/schema.js";
import type {
  PluginDataFilter,
  PluginDataQuery,
  PluginDataRow,
  PluginDatabase,
} from "../../src/store/plugin-db.js";

export class MemoryDb implements PluginDatabase {
  tables = new Map<string, PluginDataRow[]>();

  private rows(table: string): PluginDataRow[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }

  private matches(
    row: PluginDataRow,
    filters: readonly PluginDataFilter[] = [],
  ): boolean {
    return filters.every((filter) => {
      const value = row[filter.column];
      switch (filter.operator) {
        case "=":
          return value === filter.value;
        case "!=":
          return value !== filter.value;
        case "<":
          return String(value) < String(filter.value);
        case "<=":
          return String(value) <= String(filter.value);
        case ">":
          return String(value) > String(filter.value);
        case ">=":
          return String(value) >= String(filter.value);
      }
    });
  }

  async select(table: string, query: PluginDataQuery = {}) {
    let rows = this.rows(table).filter((row) => this.matches(row, query.where));
    if (query.orderBy?.length) {
      rows = [...rows].sort((a, b) => {
        for (const order of query.orderBy!) {
          const left = String(a[order.column]);
          const right = String(b[order.column]);
          if (left !== right)
            return order.direction === "asc"
              ? left.localeCompare(right)
              : right.localeCompare(left);
        }
        return 0;
      });
    }
    if (query.limit) rows = rows.slice(0, query.limit);
    return rows;
  }

  async insert(table: string, rows: readonly PluginDataRow[]) {
    const declaredTable = (
      MIGRATION_SCHEMA.tables as Record<
        string,
        { columns: Record<string, unknown> }
      >
    )[table];
    if (!declaredTable) throw new Error(`undeclared table: ${table}`);
    const declared = Object.keys(declaredTable.columns);
    for (const row of rows) {
      const missing = declared.filter((column) => !(column in row));
      if (missing.length > 0)
        throw new Error(
          `insert ${table} missing columns: ${missing.join(",")}`,
        );
    }
    this.rows(table).push(...rows);
  }

  async update(
    table: string,
    values: PluginDataRow,
    where: readonly PluginDataFilter[],
  ) {
    let changed = 0;
    for (const row of this.rows(table)) {
      if (!this.matches(row, where)) continue;
      Object.assign(row, values);
      changed += 1;
    }
    return changed;
  }

  async transaction<T>(run: (db: PluginDatabase) => Promise<T>): Promise<T> {
    const snapshot = new Map<string, PluginDataRow[]>();
    for (const [table, rows] of this.tables)
      snapshot.set(
        table,
        rows.map((row) => ({ ...row })),
      );
    try {
      return await run(this);
    } catch (error) {
      this.tables = snapshot;
      throw error;
    }
  }

  async remove(table: string, where: readonly PluginDataFilter[]) {
    const before = this.rows(table).length;
    this.tables.set(
      table,
      this.rows(table).filter((row) => !this.matches(row, where)),
    );
    return before - this.rows(table).length;
  }
}
