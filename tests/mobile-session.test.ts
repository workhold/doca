import { openTestDatabase as openDatabase } from "./database.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { DB } from "@db/index.js";
import { createUser, tokenHash } from "@core/modules/identity/passwords.js";
import { createApp } from "../apps/server/src/app/create-app.js";

const origin = "http://localhost:39131";
const password = "mobile-session-password";
let db: DB;
let app: Awaited<ReturnType<typeof createApp>>;

beforeEach(async () => {
  db = await openDatabase({ driver: "sqlite", path: ":memory:" });
  await createUser(
    db,
    { login: "mobile", displayName: "手机用户", password },
    { bootstrap: true },
  );
  app = await createApp(db, { origin });
});
afterEach(async () => {
  await app?.close();
  await db?.destroy();
});

const host = { host: "localhost:39131" };

it("lets the mobile client log in without a browser origin", async () => {
  const mobile = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: {
      ...host,
      "content-type": "application/json",
      "x-doca-client": "mobile",
    },
    payload: { login: "mobile", password },
  });
  expect(mobile.statusCode, mobile.body).toBe(200);
  expect(mobile.json().sessionToken).toMatch(/^[a-f0-9]{64}$/);

  const browser = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { ...host, "content-type": "application/json" },
    payload: { login: "mobile", password },
  });
  expect(browser.statusCode).toBe(403);

  const cookie = String(mobile.headers["set-cookie"]).split(";")[0]!;
  const forged = await app.inject({
    method: "POST",
    url: "/api/v1/me/heartbeat",
    headers: { ...host, cookie, "x-doca-client": "mobile" },
  });
  expect(forged.statusCode).toBe(403);
});

it("returns a session token only to the mobile client and accepts it as bearer", async () => {
  const browser = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { ...host, origin, "content-type": "application/json" },
    payload: { login: "mobile", password },
  });
  expect(browser.statusCode, browser.body).toBe(200);
  expect(browser.json()).not.toHaveProperty("sessionToken");
  const cookie = String(browser.headers["set-cookie"]).split(";")[0]!;

  const denied = await app.inject({
    method: "POST",
    url: "/api/v1/me/heartbeat",
    headers: { ...host, cookie },
  });
  expect(denied.statusCode).toBe(403);

  const forged = await app.inject({
    method: "POST",
    url: "/api/v1/me/heartbeat",
    headers: {
      ...host,
      cookie,
      authorization: "Bearer " + "ab".repeat(32),
    },
  });
  expect(forged.statusCode).toBe(403);

  const mobile = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: {
      ...host,
      origin,
      "content-type": "application/json",
      "x-doca-client": "mobile",
    },
    payload: { login: "mobile", password },
  });
  expect(mobile.statusCode, mobile.body).toBe(200);
  const token = mobile.json().sessionToken as string;
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  const beat = await app.inject({
    method: "POST",
    url: "/api/v1/me/heartbeat",
    headers: { ...host, authorization: `Bearer ${token}` },
  });
  expect(beat.statusCode, beat.body).toBe(200);

  const ticket = await app.inject({
    method: "POST",
    url: "/api/v1/auth/webview-ticket",
    headers: { ...host, authorization: `Bearer ${token}` },
  });
  expect(ticket.statusCode, ticket.body).toBe(200);
  const code = ticket.json().ticket as string;
  expect(code).toMatch(/^[a-f0-9]{64}$/);
  expect(code).not.toBe(token);

  const missingOrigin = await app.inject({
    method: "POST",
    url: "/api/v1/auth/webview",
    headers: { ...host, "content-type": "application/json" },
    payload: { ticket: code },
  });
  expect(missingOrigin.statusCode).toBe(403);

  const redeem = await app.inject({
    method: "POST",
    url: "/api/v1/auth/webview",
    headers: { ...host, origin, "content-type": "application/json" },
    payload: { ticket: code },
  });
  expect(redeem.statusCode, redeem.body).toBe(200);
  expect(redeem.json()).toEqual({ ok: true });
  expect(String(redeem.headers["set-cookie"])).toContain("doca_session=");
  const again = await app.inject({
    method: "POST",
    url: "/api/v1/auth/webview",
    headers: { ...host, origin, "content-type": "application/json" },
    payload: { ticket: code },
  });
  expect(again.statusCode).toBe(401);

  const registered = await app.inject({
    method: "PUT",
    url: "/api/v1/me/push-devices",
    headers: {
      ...host,
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    payload: {
      token: "ExponentPushToken[mobile-session-test]",
      platform: "ios",
    },
  });
  expect(registered.statusCode, registered.body).toBe(200);
});

it("keeps a mobile session for months and logs the browser in from a confirmed code", async () => {
  const mobile = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: {
      ...host,
      "content-type": "application/json",
      "x-doca-client": "mobile",
    },
    payload: { login: "mobile", password },
  });
  expect(mobile.statusCode, mobile.body).toBe(200);
  const token = mobile.json().sessionToken as string;
  const mobileRow = await db
    .selectFrom("sessions")
    .select("expires_at")
    .where("id", "=", tokenHash(token))
    .executeTakeFirstOrThrow();
  expect(new Date(mobileRow.expires_at).getTime()).toBeGreaterThan(Date.now() + 30 * 24 * 60 * 60 * 1000);

  await db
    .updateTable("sessions")
    .set({ expires_at: new Date(Date.now() + 60_000).toISOString() })
    .where("id", "=", tokenHash(token))
    .execute();
  const beat = await app.inject({
    method: "POST",
    url: "/api/v1/me/heartbeat",
    headers: { ...host, authorization: `Bearer ${token}` },
  });
  expect(beat.statusCode, beat.body).toBe(200);
  const renewed = await db
    .selectFrom("sessions")
    .select("expires_at")
    .where("id", "=", tokenHash(token))
    .executeTakeFirstOrThrow();
  expect(new Date(renewed.expires_at).getTime()).toBeGreaterThan(Date.now() + 100 * 24 * 60 * 60 * 1000);

  const browser = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    headers: { ...host, origin, "content-type": "application/json" },
    payload: { login: "mobile", password },
  });
  expect(browser.statusCode, browser.body).toBe(200);
  const browserToken = String(browser.headers["set-cookie"]).split(";")[0]!.slice("doca_session=".length);
  const before = await db
    .selectFrom("sessions")
    .select("expires_at")
    .where("id", "=", tokenHash(browserToken))
    .executeTakeFirstOrThrow();
  expect(new Date(before.expires_at).getTime()).toBeLessThan(Date.now() + 25 * 60 * 60 * 1000);
  const browserBeat = await app.inject({
    method: "POST",
    url: "/api/v1/me/heartbeat",
    headers: { ...host, origin, cookie: `doca_session=${browserToken}` },
  });
  expect(browserBeat.statusCode, browserBeat.body).toBe(200);
  const after = await db
    .selectFrom("sessions")
    .select("expires_at")
    .where("id", "=", tokenHash(browserToken))
    .executeTakeFirstOrThrow();
  expect(after.expires_at).toBe(before.expires_at);

  const options = await app.inject({
    method: "GET",
    url: "/api/v1/auth/options",
    headers: host,
  });
  expect(options.statusCode, options.body).toBe(200);
  expect(options.json().qrLoginEnabled).toBe(false);
  const closed = await app.inject({
    method: "POST",
    url: "/api/v1/auth/qr",
    headers: { ...host, origin, accept: "application/json" },
  });
  expect(closed.statusCode, closed.body).toBe(403);

  await db
    .updateTable("account_settings")
    .set({ config: JSON.stringify({ qrLoginEnabled: true }) })
    .where("id", "=", "identity")
    .execute();
  const created = await app.inject({
    method: "POST",
    url: "/api/v1/auth/qr",
    headers: { ...host, origin, accept: "application/json" },
  });
  expect(created.statusCode, created.body).toBe(200);
  const { code, secret, payload, svg } = created.json();
  expect(payload).toBe(`doca-login:${origin}:${code}`);
  expect(svg).toContain("<svg");
  expect(svg).not.toContain(secret);
  expect(payload).not.toContain(secret);

  const pending = await app.inject({
    method: "GET",
    url: `/api/v1/auth/qr/${code}`,
    headers: { ...host, "x-doca-qr-secret": secret },
  });
  expect(pending.statusCode, pending.body).toBe(200);
  expect(pending.json().status).toBe("pending");
  expect(pending.headers["set-cookie"]).toBeUndefined();

  const anonymous = await app.inject({
    method: "POST",
    url: `/api/v1/auth/qr/${code}/confirm`,
    headers: { ...host, origin },
  });
  expect(anonymous.statusCode).toBe(401);

  const unauthorizedScan = await app.inject({
    method: "POST",
    url: `/api/v1/auth/qr/${code}/scan`,
    headers: { ...host, origin },
  });
  expect(unauthorizedScan.statusCode).toBe(401);

  const action = (path: "scan" | "confirm", bearer = token, challenge = code) => app.inject({
    method: "POST", url: `/api/v1/auth/qr/${challenge}/${path}`,
    headers: { ...host, authorization: `Bearer ${bearer}` },
  });
  const poll = (key = secret, challenge = code) => app.inject({
    method: "GET", url: `/api/v1/auth/qr/${challenge}`,
    headers: { ...host, "x-doca-qr-secret": key },
  });
  expect((await action("scan")).statusCode).toBe(200);
  expect((await action("scan")).statusCode).toBe(200);
  const scanned = await poll();
  expect(scanned.statusCode).toBe(200);
  expect(scanned.json()).toEqual({ status: "scanned", expiresAt: created.json().expiresAt });
  expect(scanned.headers["set-cookie"]).toBeUndefined();
  expect(scanned.headers["cache-control"]).toBe("no-store");
  expect((await poll("a".repeat(64))).statusCode).toBe(401);

  const owner = await db.selectFrom("users").selectAll().where("login", "=", "mobile").executeTakeFirstOrThrow();
  const other = await createUser(db, { login: "other-mobile", displayName: "Other mobile user", password }, { actor: { ...owner, admin: 1 } });
  const otherSession = await app.inject({
    method: "POST", url: "/api/v1/auth/login", headers: { ...host, "x-doca-client": "mobile" },
    payload: { login: other.public_id, password },
  });
  expect(otherSession.statusCode, otherSession.body).toBe(200);
  const competing = await Promise.all([action("confirm"), action("confirm", otherSession.json().sessionToken)]);
  expect(competing.map((response) => response.statusCode).sort()).toEqual([200, 409]);
  const winningId = competing[0]!.statusCode === 200 ? owner.id : other.id;

  const claims = await Promise.all([poll(), poll()]);
  expect(claims.map((response) => response.statusCode).sort()).toEqual([200, 410]);
  const done = claims.find((response) => response.statusCode === 200)!;
  expect(done.statusCode, done.body).toBe(200);
  expect(done.json().status).toBe("active");
  const cookie = String(done.headers["set-cookie"]).split(";")[0]!;
  expect(cookie).toContain("doca_session=");
  const user = await app.inject({ method: "GET", url: "/api/v1/me", headers: { ...host, cookie } });
  expect(user.json().user.id).toBe(winningId);
  const web = await app.inject({
    method: "POST",
    url: "/api/v1/me/heartbeat",
    headers: { ...host, origin, cookie },
  });
  expect(web.statusCode, web.body).toBe(200);

  expect((await poll()).statusCode).toBe(410);
  expect((await action("scan")).statusCode).toBe(410);

  const anotherCode = async () => {
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/qr", headers: { ...host, origin } });
    expect(response.statusCode, response.body).toBe(200);
    return response.json() as { code: string; secret: string };
  };
  const legacy = await anotherCode();
  expect((await action("confirm", token, legacy.code)).statusCode).toBe(200);
  expect((await poll(legacy.secret, legacy.code)).json().status).toBe("active");

  const expired = await anotherCode();
  await db.updateTable("qr_logins").set({ expires_at: "2000-01-01T00:00:00.000Z" }).where("id", "=", tokenHash(expired.code)).execute();
  expect((await action("scan", token, expired.code)).statusCode).toBe(410);
  expect((await action("confirm", token, expired.code)).statusCode).toBe(410);
  expect((await poll(expired.secret, expired.code)).statusCode).toBe(410);
});
