import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { createUser } from "@core/modules/identity/passwords.js";
import { createApp } from "@server/app/create-app.js";
import { pack, unpack } from "@server/plugins/archive.js";
import { storageRuntime } from "@server/adapters/storage.js";
import type { DB } from "@db/index.js";
import { openTestDatabase } from "./database.js";

const packageRoot = fileURLToPath(
  new URL("../integrations/feishu-migrate/", import.meta.url),
);
const serverBundle = join(packageRoot, "dist/server.js");
const temporary: string[] = [];
const databases: DB[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(databases.splice(0).map((db) => db.destroy()));
  await Promise.all(
    temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

it.skipIf(!existsSync(serverBundle))(
  "loads the built plugin on the official host and serves its authenticated routes and web bundle",
  async () => {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const pluginDirectory = await mkdtemp(join(tmpdir(), "doca-feishu-plugin-"));
    temporary.push(pluginDirectory);
    const installDirectory = join(pluginDirectory, "doca.feishu-migrate");
    await mkdir(join(installDirectory, "dist"), { recursive: true });
    await cp(join(packageRoot, "web"), join(installDirectory, "web"), {
      recursive: true,
    });
    for (const name of ["package.json", "manifest.json"]) {
      await cp(join(packageRoot, name), join(installDirectory, name));
    }
    await cp(serverBundle, join(installDirectory, "dist/server.js"));

    vi.stubEnv("DOCA_CREDENTIAL_MASTER_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("DOCA_INTERNAL_API_URL", `${origin}/api/v1/`);
    vi.stubEnv("DOCA_PORT", String(port));

    const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
    databases.push(db);
    await createUser(
      db,
      {
        login: "feishu-plugin-admin",
        displayName: "Feishu plugin test admin",
        password: "isolated-password-2026",
      },
      { bootstrap: true },
    );

    const app = await createApp(db, { origin, pluginDirectory });
    try {
      await app.listen({ host: "127.0.0.1", port });
      const headers = { host: `127.0.0.1:${port}`, origin };
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers,
        payload: {
          login: "feishu-plugin-admin",
          password: "isolated-password-2026",
        },
      });
      expect(login.statusCode, login.body).toBe(200);
      const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
      const authenticatedHeaders = { ...headers, cookie };

      const jobs = await app.inject({
        url: "/api/v1/plugins/doca.feishu-migrate/jobs",
        headers: authenticatedHeaders,
      });
      expect(jobs.statusCode, jobs.body).toBe(200);
      expect(jobs.json()).toEqual({ items: [] });

      const currentUser = await app.inject({
        url: "/api/v1/plugins/doca.feishu-migrate/me",
        headers: authenticatedHeaders,
      });
      expect(currentUser.statusCode, currentUser.body).toBe(200);
      expect(currentUser.json().id).toBeTruthy();

      const web = await app.inject({
        url: "/api/v1/plugin-assets/doca.feishu-migrate/0.1.164/index.js",
        headers,
      });
      expect(web.statusCode, web.body).toBe(200);
      expect(web.body).toContain("doca.feishu-migrate");

      const namespace = await db
        .selectFrom("plugin_storage_namespaces")
        .selectAll()
        .where("plugin_id", "=", "doca.feishu-migrate")
        .executeTakeFirst();
      expect(namespace?.data_version).toBe("3");
    } finally {
      await app.close();
    }
  },
);

it.skipIf(!existsSync(serverBundle))(
  "uploads the complete plugin ZIP, restarts the official host, and restores the plugin",
  async () => {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const pluginDirectory = await mkdtemp(join(tmpdir(), "doca-feishu-plugins-"));
    const artifactDirectory = await mkdtemp(join(tmpdir(), "doca-feishu-artifact-"));
    const storageDirectory = await mkdtemp(join(tmpdir(), "doca-feishu-storage-"));
    temporary.push(pluginDirectory, artifactDirectory, storageDirectory);
    await mkdir(join(artifactDirectory, "dist"), { recursive: true });
    await cp(join(packageRoot, "web"), join(artifactDirectory, "web"), {
      recursive: true,
    });
    for (const name of ["package.json", "manifest.json"]) {
      await cp(join(packageRoot, name), join(artifactDirectory, name));
    }
    await cp(serverBundle, join(artifactDirectory, "dist/server.js"));

    const zip = await pack(artifactDirectory);
    const zipFiles = unpack(zip);
    expect(Object.keys(zipFiles)).toContain("package.json");
    expect(Object.keys(zipFiles)).toContain("dist/server.js");
    expect(Object.keys(zipFiles).some((name) => name.startsWith("artifact/"))).toBe(false);
    expect(zip.length).toBeLessThan(32 * 1024 * 1024);

    vi.stubEnv("DOCA_CREDENTIAL_MASTER_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("DOCA_INTERNAL_API_URL", `${origin}/api/v1/`);
    vi.stubEnv("DOCA_PORT", String(port));

    const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
    databases.push(db);
    await createUser(
      db,
      {
        login: "feishu-plugin-zip-admin",
        displayName: "Feishu plugin ZIP test admin",
        password: "isolated-password-2026",
      },
      { bootstrap: true },
    );
    const options = {
      origin,
      pluginDirectory,
      storage: { ...storageRuntime(), root: storageDirectory },
    };

    const uploadApp = await createApp(db, options);
    try {
      await uploadApp.listen({ host: "127.0.0.1", port });
      const headers = { host: `127.0.0.1:${port}`, origin };
      const login = await uploadApp.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers,
        payload: {
          login: "feishu-plugin-zip-admin",
          password: "isolated-password-2026",
        },
      });
      expect(login.statusCode, login.body).toBe(200);
      const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
      const upload = await uploadApp.inject({
        method: "POST",
        url: "/api/v1/admin/plugins/upload",
        headers: {
          ...headers,
          cookie,
          "content-type": "application/zip",
        },
        payload: Buffer.from(zip),
      });
      expect(upload.statusCode, upload.body).toBe(200);
      expect(upload.json()).toMatchObject({
        restartRequired: true,
        plugins: [
          expect.objectContaining({
            id: "doca.feishu-migrate",
            version: "0.1.164",
            dataVersion: "3",
            source: "local",
            pending: true,
          }),
        ],
      });
    } finally {
      await uploadApp.close();
    }

    const restarted = await createApp(db, options);
    try {
      await restarted.listen({ host: "127.0.0.1", port });
      const headers = { host: `127.0.0.1:${port}`, origin };
      const login = await restarted.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers,
        payload: {
          login: "feishu-plugin-zip-admin",
          password: "isolated-password-2026",
        },
      });
      expect(login.statusCode, login.body).toBe(200);
      const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
      const authenticatedHeaders = { ...headers, cookie };

      const jobs = await restarted.inject({
        url: "/api/v1/plugins/doca.feishu-migrate/jobs",
        headers: authenticatedHeaders,
      });
      expect(jobs.statusCode, jobs.body).toBe(200);
      expect(jobs.json()).toEqual({ items: [] });

      const web = await restarted.inject({
        url: "/api/v1/plugin-assets/doca.feishu-migrate/0.1.164/index.js",
        headers,
      });
      expect(web.statusCode, web.body).toBe(200);
      expect(web.body).toContain("doca.feishu-migrate");

      const namespace = await db
        .selectFrom("plugin_storage_namespaces")
        .selectAll()
        .where("plugin_id", "=", "doca.feishu-migrate")
        .executeTakeFirst();
      expect(namespace?.data_version).toBe("3");
      const inventory = await restarted.inject({
        url: "/api/v1/admin/plugins",
        headers: authenticatedHeaders,
      });
      expect(inventory.statusCode, inventory.body).toBe(200);
      expect(inventory.json()).toMatchObject({
        restartRequired: false,
        plugins: [
          expect.objectContaining({
            id: "doca.feishu-migrate",
            runningVersion: "0.1.164",
            pending: false,
          }),
        ],
      });
    } finally {
      await restarted.close();
    }
  },
);
