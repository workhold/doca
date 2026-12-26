import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import type { DB } from "@db/index.js";
import { isLocale, locales, type Locale } from "@doca/i18n";
import { fail } from "@core/shared/errors.js";
import { readBounded } from "../plugins/store.js";
import {
  cacheId,
  knownTemplates,
  releaseSchema,
  packSchema,
} from "./template-pack.js";
import { initialLanguages } from "./template-origins.js";

const indexRoot =
  "https://raw.githubusercontent.com/workhold/doca-templates/main/releases/";
const releaseRoot =
  "https://github.com/workhold/doca-templates/releases/download/";
const interval = 6 * 60 * 60 * 1000;
export function createOfficialTemplates(db: DB, request: typeof fetch = fetch) {
  const stop = new AbortController();
  async function asset(address: string, max: number) {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(20000)]);
    let url = new URL(address);
    let retried = false;
    for (let i = 0; i < 4; i++) {
      const response = await request(url, {
        redirect: "manual",
        credentials: "omit",
        headers:
          url.hostname === "api.github.com"
            ? { Accept: "application/vnd.github.raw+json" }
            : undefined,
        signal,
      }).catch((error) => {
        if (retried || signal.aborted) throw error;
        return null;
      });
      if (
        !retried &&
        (!response || [502, 503, 504].includes(response.status))
      ) {
        await response?.body?.cancel();
        retried = true;
        if (address.startsWith(indexRoot)) {
          url = new URL(
            "https://api.github.com/repos/workhold/doca-templates/contents/releases/" +
              address.slice(indexRoot.length) +
              "?ref=main",
          );
        }
        await delay(350, undefined, { signal });
        continue;
      }
      if (!response) break;
      if (response.status === 200) return readBounded(response, max);
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location || ![301, 302, 303, 307, 308].includes(response.status))
        break;
      url = new URL(location, url);
      if (
        url.username ||
        url.password ||
        url.protocol !== "https:" ||
        url.origin !== "https://release-assets.githubusercontent.com"
      )
        break;
    }
    throw Error("Unavailable release asset");
  }
  const cached = (locale: Locale) =>
    db
      .selectFrom("template_checks")
      .selectAll()
      .where("id", "=", cacheId(locale))
      .executeTakeFirst();
  async function installed() {
    const rows = await db
      .selectFrom("template_sources")
      .select("locale")
      .distinct()
      .execute();
    const active = new Set(rows.map((r) => r.locale).filter(isLocale));
    if (rows.some((r) => r.locale === null)) {
      const old = await db
        .selectFrom("template_sources")
        .select("source_id")
        .where("locale", "is", null)
        .where("source_id", "in", [...initialLanguages.keys()])
        .execute();
      for (const row of old) active.add(initialLanguages.get(row.source_id)!);
    }
    return locales.filter((l) => active.has(l));
  }
  async function refresh(locale: Locale) {
    let manifest = null;
    const checked_at = new Date().toISOString();
    try {
      const bytes = await asset(indexRoot + locale + ".json", 64 * 1024);
      const index = releaseSchema.parse(JSON.parse(bytes.toString("utf8")));
      if (index.locale !== locale) throw Error();
      const known = await knownTemplates(db);
      for (const item of index.templates) {
        const prev = known.get(item.id);
        if (
          prev &&
          (prev.locale !== locale ||
            (prev.format && prev.format !== item.format))
        )
          throw Error();
      }
      manifest = index;
    } catch {
      if (stop.signal.aborted) return null;
    }
    const fields = {
      checked_at,
      failed: manifest ? 0 : 1,
      manifest: manifest ? JSON.stringify(manifest) : null,
    };
    await db
      .insertInto("template_checks")
      .values({ id: cacheId(locale), ...fields })
      .onConflict((c) =>
        c
          .column("id")
          .doUpdateSet(manifest ? fields : { checked_at, failed: 1 })
          .where("template_checks.checked_at", "<=", checked_at),
      )
      .execute();
    return manifest;
  }
  const pending = new Map<Locale, ReturnType<typeof refresh>>();
  function check(locale: Locale) {
    const active = pending.get(locale);
    if (active) return active;
    const work = refresh(locale).finally(() => pending.delete(locale));
    pending.set(locale, work);
    return work;
  }
  async function whenDue(locale: Locale) {
    const last = await cached(locale);
    if (!last || Date.now() - Date.parse(last.checked_at) >= interval)
      await check(locale);
  }
  async function monitor() {
    await Promise.all((await installed()).map(whenDue));
  }
  async function status(locale: Locale, force: boolean) {
    const languages = await installed();
    if (force) await check(locale);
    else if (languages.includes(locale)) await whenDue(locale);
    const row = await cached(locale);
    const manifest = row?.manifest
      ? releaseSchema.parse(JSON.parse(row.manifest))
      : null;
    const items = manifest?.templates ?? [];
    const sources = items.length
      ? await db
          .selectFrom("template_sources")
          .innerJoin("local_templates", "template_id", "local_templates.id")
          .select(["source_id", "edition", "state"])
          .where(
            "source_id",
            "in",
            items.map((t) => t.id),
          )
          .execute()
      : [];
    const unlinked = items.filter(
      (t) => !sources.some((s) => s.source_id === t.id),
    );
    const available = items.filter((t) => {
      const source = sources.find((s) => s.source_id === t.id);
      return (
        !source || (source.state !== "removed" && source.edition < t.edition)
      );
    });
    return {
      locale,
      languages,
      tag: manifest?.tag,
      checkedAt: row?.checked_at,
      failed: !!row?.failed,
      installed: sources.length > 0,
      available,
      unlinked,
    };
  }
  async function download(locale: Locale) {
    const manifest = await check(locale);
    if (!manifest) fail(502, "template_download_failed");
    try {
      const name =
        locale === "zh"
          ? "doca-templates.json"
          : "doca-templates." + locale + ".json";
      const data = await asset(
        releaseRoot + manifest.tag + "/" + name,
        8 * 1024 * 1024,
      );
      if (createHash("sha256").update(data).digest("hex") !== manifest.sha256)
        throw Error();
      const pack = packSchema.parse(JSON.parse(data.toString("utf8")));
      if (
        pack.templates.length !== manifest.templates.length ||
        pack.templates.some(({ id, edition, format, title }, i) => {
          const item = manifest.templates[i]!;
          return (
            id !== item.id ||
            edition !== item.edition ||
            format !== item.format ||
            title !== item.title
          );
        })
      )
        throw Error();
      return pack;
    } catch {
      fail(502, "template_download_failed");
    }
  }
  return {
    monitor,
    status,
    download,
    async close() {
      stop.abort();
      await Promise.all(pending.values());
    },
  };
}
