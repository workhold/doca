import { describe, expect, it } from "vitest";
import { MigrationCredentials } from "../src/http/settings.js";

class MemorySettingsDb {
  rows: { migrate_setting_id: string; setting_key: string; setting_value: string }[] = [];
  async select(_table: string, query?: { where?: { column: string; operator: string; value: unknown }[] }) {
    return this.rows.filter((row) =>
      (query?.where ?? []).every((filter) => {
        const value = (row as Record<string, unknown>)[filter.column];
        return filter.operator === "=" ? value === filter.value : true;
      }),
    );
  }
  async insert(_table: string, rows: Record<string, unknown>[]) {
    this.rows.push(...(rows as unknown as { migrate_setting_id: string; setting_key: string; setting_value: string }[]));
  }
  async update(_table: string, value: Record<string, unknown>, where: { column: string; operator: string; value: unknown }[]) {
    let changed = 0;
    for (const row of this.rows) {
      if (!where.every((filter) => (row as Record<string, unknown>)[filter.column] === filter.value)) continue;
      Object.assign(row, value);
      changed += 1;
    }
    return changed;
  }
  async remove(_table: string, where: { column: string; operator: string; value: unknown }[]) {
    const before = this.rows.length;
    this.rows = this.rows.filter(
      (row) => !where.every((filter) => (row as Record<string, unknown>)[filter.column] === filter.value),
    );
    return before - this.rows.length;
  }
}

class MemoryCredentialService {
  values = new Map<string, { id: string; revision: number; value: string }>();
  private next = 0;
  async create(input: { value: string }) {
    const entry = { id: `cred-${++this.next}`, revision: 1, value: input.value };
    this.values.set(entry.id, entry);
    return entry;
  }
  async get(id: string) {
    return this.values.get(id);
  }
  async inspect(id: string) {
    return this.values.get(id);
  }
  async update(input: { id: string; expectedRevision: number; value: string }) {
    const current = this.values.get(input.id);
    if (!current || current.revision !== input.expectedRevision) throw new Error("conflict");
    current.value = input.value;
    current.revision += 1;
    return current;
  }
  async remove(input: { id: string; expectedRevision: number }) {
    const current = this.values.get(input.id);
    if (!current || current.revision !== input.expectedRevision) throw new Error("conflict");
    this.values.delete(input.id);
  }
}

describe("library-scoped Feishu credentials", () => {
  it("stores and clears credentials independently per library", async () => {
    const db = new MemorySettingsDb();
    const service = new MemoryCredentialService();
    const credentials = new MigrationCredentials(db as never, service as never);

    await credentials.saveLibrarySettings("lib-a", {
      appId: "cli_a",
      appSecret: "secret_a",
      feishuUserToken: "token_a",
    });
    await credentials.saveLibrarySettings("lib-b", {
      appId: "cli_b",
      appSecret: "secret_b",
      feishuUserToken: "token_b",
    });

    expect(await credentials.librarySettings("lib-a")).toMatchObject({
      appId: "cli_a",
      feishuAuthMode: "app",
      feishuTokenConfigured: true,
    });
    expect(await credentials.librarySettings("lib-b")).toMatchObject({
      appId: "cli_b",
      feishuAuthMode: "app",
      feishuTokenConfigured: true,
    });
    expect(await credentials.libraryUserToken("lib-a")).toBe("token_a");
    expect(await credentials.libraryUserToken("lib-b")).toBe("token_b");
    expect(await credentials.hasLibraryCredentials("lib-a")).toBe(true);
    expect(await credentials.hasLibraryCredentials("lib-missing")).toBe(false);

    await credentials.saveLibrarySettings("lib-c", {
      feishuUserToken: "token_c",
    });
    await expect(credentials.libraryAuth("lib-c")).resolves.toMatchObject({
      feishuToken: "token_c",
      userToken: "token_c",
    });

    await credentials.clearLibraryUserToken("lib-a");
    expect(await credentials.libraryUserToken("lib-a")).toBeUndefined();
    expect(await credentials.libraryUserToken("lib-b")).toBe("token_b");
    expect(await credentials.libraryAppId("lib-b")).toBe("cli_b");
  });
});
