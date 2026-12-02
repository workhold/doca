import { expect, it } from "vitest";
import { sql } from "kysely";
import { createSchema } from "@db/create-schema.js";
import { openTestDatabase, testTableColumns } from "./database.js";

it("adds the QR scan marker without changing existing QR records and rolls back if review is needed", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  try {
    const before = await db.selectFrom("schema_baseline").selectAll().executeTakeFirstOrThrow();
    const footprint = JSON.parse(before.structure_json!) as Record<string, string[]>;
    footprint.qr_logins = footprint.qr_logins!.filter((name) => name !== "scanned_at");
    await db.schema.alterTable("qr_logins").dropColumn("scanned_at").execute();
    await db.updateTable("schema_baseline").set({ structure_json: JSON.stringify(footprint) }).execute();
    const original = { id: "1".repeat(64), secret_hash: "2".repeat(64), user_id: null, expires_at: "2099-01-01T00:00:00.000Z" };
    await sql`insert into qr_logins (id, secret_hash, user_id, expires_at) values (${original.id}, ${original.secret_hash}, ${original.user_id}, ${original.expires_at})`.execute(db);

    await db.schema.createTable("qr_login_review_fixture").addColumn("id", "text").execute();
    await expect(createSchema(db)).rejects.toThrow(/qr_login_review_fixture/);
    const columnNames = async () => (await testTableColumns(db)).find((table) => table.name === "qr_logins")?.columns.map((column) => column.name);
    expect(await columnNames()).not.toContain("scanned_at");
    expect(await db.selectFrom("qr_logins").selectAll().execute()).toEqual([original]);
    expect(await db.selectFrom("schema_baseline").select("structure_json").executeTakeFirstOrThrow()).toEqual({ structure_json: JSON.stringify(footprint) });
    await db.schema.dropTable("qr_login_review_fixture").execute();

    await createSchema(db);
    await createSchema(db);
    expect(await columnNames()).toContain("scanned_at");
    expect(await db.selectFrom("qr_logins").selectAll().execute()).toEqual([{ ...original, scanned_at: null }]);
    const upgraded = await db.selectFrom("schema_baseline").selectAll().executeTakeFirstOrThrow();
    expect(upgraded.id).toBe(before.id);
    expect(JSON.parse(upgraded.structure_json!).qr_logins).toContain("scanned_at");
  } finally {
    await db.destroy();
  }
});
