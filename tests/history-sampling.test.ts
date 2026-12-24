import { expect, it } from "vitest";
import { createUser } from "@core/modules/identity/passwords.js";
import { createApp } from "@server/app/create-app.js";
import { openTestDatabase } from "./database.js";

it("restricts, serializes and audits system-wide retention changes", async () => {
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  const origin = "http://localhost:39130";
  const password = "isolated-history-policy-2026";
  const app = await createApp(db, {
    origin,
    ai: { memory: { driver: "sqlite", url: ":memory:" } },
  });
  try {
    const admin = await createUser(
      db,
      { login: "historyadmin", displayName: "Admin", password },
      { bootstrap: true },
    );
    await createUser(
      db,
      { login: "historymember", displayName: "Member", password },
      { actor: { ...admin, admin: 1 } },
    );
    const login = async (login: string) => {
      const result = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { host: "localhost:39130", origin },
        payload: { login, password },
      });
      expect(result.statusCode, result.body).toBe(200);
      return String(result.headers["set-cookie"]).split(";")[0]!;
    };
    const request = (cookie: string, payload?: object) =>
      app.inject({
        method: payload ? "PUT" : "GET",
        url: "/api/v1/admin/history-sampling",
        headers: { host: "localhost:39130", origin, cookie },
        ...(payload ? { payload } : {}),
      });
    const member = await login("historymember");
    const owner = await login("historyadmin");
    const off = { enabled: false, revision: 0 };
    const enable = { enabled: true, revision: 0 };
    expect((await request("")).statusCode).toBe(401);
    expect((await request(member)).statusCode).toBe(403);
    expect((await request(member, enable)).statusCode).toBe(403);
    expect((await request(owner)).json()).toEqual(off);
    expect((await request(owner, { enabled: true })).statusCode).toBe(400);
    expect((await request(owner, off)).json()).toEqual(off);
    const concurrent = await Promise.all([
      request(owner, enable),
      request(owner, enable),
    ]);
    expect(concurrent.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const on = { enabled: true, revision: 1 };
    expect((await request(owner)).json()).toEqual(on);
    expect((await request(owner, off)).statusCode).toBe(409);
    expect(
      (await request(owner, { enabled: false, revision: 1 })).json(),
    ).toEqual({ enabled: false, revision: 2 });
    const events = await db
      .selectFrom("security_audit")
      .selectAll()
      .where("action", "=", "admin.history_sampling_changed")
      .execute();
    expect(events).toHaveLength(2);
    expect(events.every((row) => row.actor_id === admin.id)).toBe(true);
    expect(events.map((row) => JSON.parse(row.details))).toEqual(
      expect.arrayContaining([
        { before: off, after: on },
        { before: on, after: { enabled: false, revision: 2 } },
      ]),
    );
  } finally {
    await app.close();
    await db.destroy();
  }
});
