import { afterEach, expect, it, vi } from "vitest";
import { createApp } from "@server/app/create-app.js";
import { persistentAndroidExpiry } from "@server/app/mobile-client.js";
import { createUser, tokenHash } from "@core/modules/identity/passwords.js";
import { openTestDatabase } from "./database.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("keeps new Android sessions through a long absence and honors logout and administrative revocation", async () => {
  vi.stubEnv("DOCA_SESSION_TTL_SECONDS", "3600");
  vi.stubEnv("DOCA_MOBILE_SESSION_TTL_SECONDS", "7200");
  const origin = "https://doca.example.test";
  const headers = { host: "doca.example.test" };
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  let app: Awaited<ReturnType<typeof createApp>> | undefined;
  try {
    const password = "android-session-fixture-password";
    const admin = await createUser(db, { login: "owner", displayName: "Owner", password }, { bootstrap: true });
    const member = await createUser(db, { login: "member", displayName: "Member", password }, { actor: { ...admin, admin: 1 } });
    app = await createApp(db, { origin });

    async function login(account: string, extra: Record<string, string>) {
      const response = await app!.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { ...headers, ...extra },
        payload: { login: account, password },
      });
      expect(response.statusCode, response.body).toBe(200);
      return response;
    }
    const expiry = async (token: string) => (await db.selectFrom("sessions").select("expires_at")
      .where("id", "=", tokenHash(token)).executeTakeFirst())?.expires_at;
    const bearer = (token: string) => ({ ...headers, authorization: `Bearer ${token}` });
    const me = (token: string) => app!.inject({ url: "/api/v1/me", headers: bearer(token) });
    const oldMobile = (await login("member", { "x-doca-client": "mobile" })).json().sessionToken;
    const oldExpiry = await expiry(oldMobile);
    const ios = (await login("member", { "x-doca-client": "mobile", "x-doca-client-platform": "ios" })).json().sessionToken;
    const browser = await login("owner", { origin, "x-doca-client-platform": "android" });
    expect(browser.json().sessionToken).toBeUndefined();
    expect(browser.headers["set-cookie"]).toContain("Max-Age=3600");

    const android = { "x-doca-client": "mobile", "x-doca-client-platform": "android" };
    const reply = await login("member", android);
    expect(reply.headers["set-cookie"]).toBeUndefined();
    const token = reply.json().sessionToken;
    expect(await expiry(token)).toBe(persistentAndroidExpiry);
    expect(await expiry(oldMobile)).toBe(oldExpiry);
    expect(await expiry(ios)).not.toBe(persistentAndroidExpiry);

    vi.useFakeTimers({ now: new Date("2040-02-01T00:00:00.000Z"), toFake: ["Date"] });
    expect((await me(token)).statusCode).toBe(200);
    expect(await expiry(token)).toBe(persistentAndroidExpiry);
    expect((await me(oldMobile)).statusCode).toBe(401);
    expect((await me(ios)).statusCode).toBe(401);
    const logout = await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: bearer(token) });
    expect(logout.statusCode, logout.body).toBe(200);
    expect(await expiry(token)).toBeUndefined();
    expect((await me(token)).statusCode).toBe(401);

    const revoked = (await login("member", android)).json().sessionToken;
    const administrator = (await login("owner", android)).json().sessionToken;
    const disabled = await app.inject({
      method: "PATCH",
      url: `/api/v1/admin/users/${member.id}`,
      headers: bearer(administrator),
      payload: { status: "disabled" },
    });
    expect(disabled.statusCode, disabled.body).toBe(200);
    expect((await me(revoked)).statusCode).toBe(401);
    expect(await expiry(revoked)).toBeUndefined();
    await db.updateTable("users").where("id", "=", member.id).set({ status: "active" }).execute();
    const passwordToken = (await login("member", android)).json().sessionToken;
    const reset = await app.inject({
      method: "POST",
      url: `/api/v1/admin/users/${member.id}/password`,
      headers: bearer(administrator),
      payload: { password: "android-new-fixture-password" },
    });
    expect(reset.statusCode, reset.body).toBe(200);
    expect((await me(passwordToken)).statusCode).toBe(401);
    expect(await expiry(passwordToken)).toBeUndefined();
  } finally {
    await app?.close();
    await db.destroy();
  }
});
