import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { defaultLocale, isLocale, localeNames, locales } from "@doca/i18n";
import { createUser } from "@core/modules/identity/passwords.js";
import { openDatabase } from "@db/index.js";
import { transact } from "@db/transactions.js";
import { parseFileStoreEnvironment } from "../services/file-store-config.js";
import { config } from "./config.js";

function selectedLocale(value: string = defaultLocale) {
  if (!isLocale(value)) throw new Error("Unsupported site language.");
  return value;
}

function postgresUrl(value: string | undefined, label: string) {
  try {
    const url = new URL(value ?? "");
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname ||
      !url.username ||
      !url.pathname.slice(1) ||
      url.hash
    ) {
      throw new Error();
    }
    // The URL is written as a single-quoted environment value.
    return url.href.replaceAll("'", "%27");
  } catch {
    throw new Error(
      label + " must be a PostgreSQL URL with a host, user and database name.",
    );
  }
}

async function checkEmptyDatabases(databases: Record<string, string>) {
  const targets = new Set<string>();
  for (const [label, connectionString] of Object.entries(databases)) {
    const url = new URL(connectionString);
    const target = [
      url.hostname,
      url.port || "5432",
      decodeURIComponent(url.pathname),
    ].join(":");
    if (targets.has(target))
      throw new Error("Supply a separate database for " + label + ".");
    targets.add(target);

    const client = new Client({
      connectionString,
      connectionTimeoutMillis: 5000,
      query_timeout: 5000,
    });
    let occupied;
    try {
      await client.connect();
      const result = await client.query<{ occupied: boolean }>(`
        SELECT EXISTS (
          SELECT 1 FROM pg_catalog.pg_class AS relation
          JOIN pg_catalog.pg_namespace AS schema ON schema.oid = relation.relnamespace
          WHERE schema.nspname !~ '^pg_' AND schema.nspname <> 'information_schema'
            AND relation.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
        ) AS occupied
      `);
      occupied = result.rows[0]?.occupied;
    } catch {
      throw new Error(
        "Cannot check the " +
          label +
          " database. Verify the connection settings.",
      );
    } finally {
      await client.end().catch(() => {});
    }
    if (occupied)
      throw new Error(
        "The " + label + " database must be empty for a new site.",
      );
  }
}

async function configuration() {
  const input = process.env;
  const database = input.DOCA_SETUP_DATABASE ?? "sqlite";
  const storage = input.DOCA_SETUP_STORAGE ?? "local";
  if (database !== "sqlite" && database !== "postgres")
    throw new Error("Unsupported database.");
  if (storage !== "local" && storage !== "s3")
    throw new Error("Unsupported file storage.");

  const store =
    storage === "s3"
      ? {
          provider: "s3",
          bucket: input.DOCA_SETUP_S3_BUCKET,
          region: input.DOCA_SETUP_S3_REGION,
          endpoint: input.DOCA_SETUP_S3_ENDPOINT || undefined,
          forcePathStyle: input.DOCA_SETUP_S3_PATH_STYLE === "yes",
          credentials: {
            accessKeyId: input.DOCA_SETUP_S3_ACCESS_KEY,
            secretAccessKey: input.DOCA_SETUP_S3_SECRET,
            sessionToken: input.DOCA_SETUP_S3_SESSION_TOKEN || undefined,
          },
        }
      : { provider: "local", root: "/var/lib/doca/storage" };

  const values: Record<string, string> = {
    NODE_ENV: "production",
    DOCA_ORIGIN: input.DOCA_SETUP_ORIGIN || "http://127.0.0.1:39120",
    DOCA_HOST: "127.0.0.1",
    DOCA_PORT: "39120",
    DOCA_DATABASE: database,
    DOCA_DATA_DIR: "/var/lib/doca",
    DOCA_FILE_STORE_ID: storage,
    DOCA_FILE_STORES_JSON: JSON.stringify({
      version: 1,
      stores: { [storage]: store },
    }).replaceAll("'", "\\u0027"),
    DOCA_CREDENTIAL_MASTER_KEY: randomBytes(32).toString("hex"),
    DOCA_INSTALL_LOCALE: selectedLocale(input.DOCA_SETUP_LOCALE),
    DOCA_PDF_PYTHON: "/opt/doca/python/bin/python",
    DOCA_OFFICE_RENDERER: "/usr/bin/soffice",
  };
  const databases: Record<string, string> = {};
  if (database === "sqlite") {
    values.DOCA_SQLITE_PATH = "/var/lib/doca/doca.db";
    values.DOCA_AI_SQLITE_PATH = "/var/lib/doca/ai.db";
  } else {
    values.DOCA_DATABASE_URL = databases.main = postgresUrl(
      input.DOCA_SETUP_POSTGRES_URL,
      "Main database",
    );
    values.DOCA_WEBHOOK_DATABASE_URL = databases.Webhook = postgresUrl(
      input.DOCA_SETUP_WEBHOOK_URL,
      "Webhook database",
    );
    if (input.DOCA_SETUP_PLUGIN_URL) {
      values.DOCA_PLUGIN_DATABASE_URL = databases.plugin = postgresUrl(
        input.DOCA_SETUP_PLUGIN_URL,
        "Plugin database",
      );
    }
  }
  parseFileStoreEnvironment(values);
  Object.assign(process.env, values);
  values.DOCA_ORIGIN = config().origin;
  await checkEmptyDatabases(databases);

  if (Object.values(values).some((value) => /['\r\n\x00]/u.test(value)))
    throw new Error(
      "A setting contains characters that cannot be written to the environment file.",
    );
  for (const [key, value] of Object.entries(values))
    console.log(key + "='" + value + "'");
}

async function initializeSite() {
  const locale = selectedLocale(process.env.DOCA_INSTALL_LOCALE);
  const login = process.env.DOCA_BOOTSTRAP_LOGIN;
  const password = process.env.DOCA_BOOTSTRAP_PASSWORD;
  const { database, webhookDatabase } = config();
  if (database.driver === "postgres") {
    if (!login || !password) {
      process.exitCode = 3;
      return;
    }
    if (webhookDatabase.driver !== "postgres")
      throw new Error(
        "The native PostgreSQL setup requires a separate Webhook database.",
      );
    const databases: Record<string, string> = {
      main: database.url,
      Webhook: webhookDatabase.url,
    };
    const pluginUrl = process.env.DOCA_PLUGIN_DATABASE_URL;
    if (pluginUrl) databases.plugin = pluginUrl;
    await checkEmptyDatabases(databases);
  }

  const db = await openDatabase(database);
  try {
    const ready = await transact(db, async (tx) => {
      const existing = await tx
        .selectFrom("users")
        .select("id")
        .where("admin", "=", 1)
        .executeTakeFirst();
      if (existing) {
        if (database.driver === "postgres")
          throw new Error(
            "Another administrator already exists in the PostgreSQL database.",
          );
        return true;
      }
      if (!login || !password) return false;
      await createUser(
        tx,
        { login, password, displayName: login },
        { bootstrap: true },
      );
      await tx
        .updateTable("settings")
        .set((eb) => ({
          default_locale: locale,
          revision: eb("revision", "+", 1),
        }))
        .where("id", "=", "system")
        .executeTakeFirstOrThrow();
      return true;
    });
    if (!ready) process.exitCode = 3;
  } finally {
    await db.destroy();
  }
}

try {
  switch (process.argv[2]) {
    case "locales":
      console.log(
        locales
          .map((locale) => locale + " (" + localeNames[locale] + ")")
          .join(", "),
      );
      break;
    case "configure":
      await configuration();
      break;
    case "bootstrap":
      await initializeSite();
      break;
    default:
      throw new Error("Unknown native installation command.");
  }
} catch (error) {
  console.error(
    "Doca setup:",
    error instanceof Error ? error.message : "Setup failed.",
  );
  process.exitCode = 1;
}
