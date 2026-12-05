import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import Sqlite from "better-sqlite3";
import { expect, it } from "vitest";
import { parseFileStoreEnvironment } from "@server/services/file-store-config.js";

function setup(command: string, input: NodeJS.ProcessEnv) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("DOCA_")),
  );
  return execFileSync(
    process.execPath,
    ["--import", "tsx", "apps/server/src/bootstrap/native-install.ts", command],
    { env: { ...env, ...input }, encoding: "utf8" },
  );
}

it("sets the site language alongside the first administrator and preserves later language choices", () => {
  const directory = mkdtempSync(join(tmpdir(), "doca-native-setup-"));
  try {
    const path = join(directory, "doca.db");
    const env = parseEnv(setup("configure", { DOCA_SETUP_LOCALE: "fr" }));
    expect(env.DOCA_CREDENTIAL_MASTER_KEY).toMatch(/^[0-9a-f]{64}$/);
    const bootstrap = {
      ...env,
      DOCA_SQLITE_PATH: path,
      DOCA_BOOTSTRAP_LOGIN: "first-admin",
      DOCA_BOOTSTRAP_PASSWORD: "installation-test-password",
    };
    setup("bootstrap", bootstrap);
    const db = new Sqlite(path);
    try {
      expect(
        db
          .prepare("SELECT default_locale FROM settings WHERE id = 'system'")
          .get(),
      ).toEqual({ default_locale: "fr" });
      expect(
        db.prepare("SELECT login FROM users WHERE admin = 1").all(),
      ).toEqual([{ login: "first-admin" }]);
      db.prepare(
        "UPDATE settings SET default_locale = 'es' WHERE id = 'system'",
      ).run();
      setup("bootstrap", {
        ...bootstrap,
        DOCA_BOOTSTRAP_LOGIN: "second-admin",
      });
      expect(
        db
          .prepare("SELECT default_locale FROM settings WHERE id = 'system'")
          .get(),
      ).toEqual({ default_locale: "es" });
      expect(
        db.prepare("SELECT login FROM users WHERE admin = 1").all(),
      ).toEqual([{ login: "first-admin" }]);
    } finally {
      db.close();
    }
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

it("round trips S3 settings and quoted credentials in the installed environment file", () => {
  const secret = "key'with\" quotes \\ and #";
  const output = setup("configure", {
    DOCA_SETUP_STORAGE: "s3",
    DOCA_SETUP_S3_BUCKET: "doca-install-test",
    DOCA_SETUP_S3_REGION: "us-east-1",
    DOCA_SETUP_S3_ENDPOINT: "http://127.0.0.1:9000",
    DOCA_SETUP_S3_PATH_STYLE: "yes",
    DOCA_SETUP_S3_ACCESS_KEY: "access-key",
    DOCA_SETUP_S3_SECRET: secret,
    DOCA_SETUP_S3_SESSION_TOKEN: "session-token",
  });
  const config = parseFileStoreEnvironment(parseEnv(output));
  expect(config.currentId).toBe("s3");
  expect(config.stores.get("s3")).toEqual({
    provider: "s3",
    bucket: "doca-install-test",
    region: "us-east-1",
    endpoint: "http://127.0.0.1:9000",
    forcePathStyle: true,
    credentials: {
      accessKeyId: "access-key",
      secretAccessKey: secret,
      sessionToken: "session-token",
    },
  });
  expect(output).not.toContain("DOCA_BOOTSTRAP_PASSWORD");
});
