import { useEffect, useLayoutEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createDesktopTranslator, htmlLang, isLocale, type Locale } from "@doca/i18n/desktop";

type Translator = ReturnType<typeof createDesktopTranslator>;
type Selection = { resources: boolean; siteStorage: boolean };
type CacheResult = { cleared: number; failed: number };
type CacheInventory = { profiles: number; resourceBytes: number | null; siteStorageBytes: number | null };
type Release = { version: string; available: boolean };

const releasesPage = "https://github.com/workhold/doca/releases";

function formatSize(bytes: number, locale: Locale) {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit += 1;
  }
  const amount = new Intl.NumberFormat(htmlLang(locale), { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(bytes);
  return `${amount} ${units[unit]}`;
}

function CacheSettings({ locale, t }: { locale: Locale; t: Translator }) {
  const [selection, setSelection] = useState<Selection>({ resources: true, siteStorage: true });
  const [inventory, setInventory] = useState<CacheInventory | "error">();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CacheResult | "error">();

  async function loadInventory() {
    setInventory(undefined);
    try {
      setInventory(await invoke<CacheInventory>("desktop_cache_inventory"));
    } catch (error) {
      console.error(error);
      setInventory("error");
    }
  }

  useEffect(() => { void loadInventory(); }, []);

  async function clearSelected() {
    setBusy(true);
    setResult(undefined);
    try {
      setResult(await invoke<CacheResult>("clear_desktop_caches", { selection }));
    } catch (error) {
      console.error(error);
      setResult("error");
    } finally {
      await loadInventory();
      setBusy(false);
    }
  }

  const sizes = inventory === "error" ? undefined : inventory;
  const total = sizes?.resourceBytes != null && sizes.siteStorageBytes != null
    ? sizes.resourceBytes + sizes.siteStorageBytes
    : undefined;
  const displaySize = (bytes: number | null | undefined) => {
    if (inventory === undefined) return "…";
    return bytes == null ? t("desktop.cache.sizeUnavailable") : formatSize(bytes, locale);
  };

  return (
    <>
      <div className="page-heading">
        <h1>{t("desktop.settings.cache")}</h1>
        {inventory !== "error" && (
          <p role="status">{sizes
            ? t("desktop.cache.scope", { count: sizes.profiles })
            : t("desktop.cache.reading")}</p>
        )}
      </div>
      <div className="cache-total">
        <span>{t("desktop.cache.total")}</span>
        <strong aria-live="polite">{displaySize(total)}</strong>
      </div>
      <fieldset className="maintenance-list" aria-label={t("desktop.cache.types")} disabled={busy || !sizes}>
        <label className="cache-row">
          <input type="checkbox" checked={selection.resources}
            onChange={(event) => setSelection({ ...selection, resources: event.target.checked })} />
          <span><strong>{t("desktop.cache.resources")}</strong><small>{t("desktop.cache.resourcesDescription")}</small></span>
          <span className="cache-size">{displaySize(sizes?.resourceBytes)}</span>
        </label>
        <label className="cache-row">
          <input type="checkbox" checked={selection.siteStorage}
            onChange={(event) => setSelection({ ...selection, siteStorage: event.target.checked })} />
          <span><strong>{t("desktop.cache.siteStorage")}</strong><small>{t("desktop.cache.siteStorageDescription")}</small></span>
          <span className="cache-size">{displaySize(sizes?.siteStorageBytes)}</span>
        </label>
      </fieldset>
      {inventory === "error" && <p className="notice error" role="alert">{t("desktop.cache.inventoryFailed")}</p>}
      {result === "error" && <p className="notice error" role="alert">{t("desktop.cache.clearFailed")}</p>}
      {result && result !== "error" && (
        result.failed > 0
          ? <p className="notice error" role="alert">{t("desktop.cache.partial", { cleared: result.cleared, failed: result.failed })}</p>
          : <p className="notice success" role="status">{t("desktop.cache.cleared")}</p>
      )}
      <div className="actions maintenance-actions">
        {inventory === "error" ? (
          <button onClick={() => void loadInventory()}>{t("desktop.settings.retry")}</button>
        ) : (
          <button className="primary" onClick={() => void clearSelected()}
            disabled={busy || !sizes || (!selection.resources && !selection.siteStorage)}>
            {t(busy ? "desktop.cache.clearing" : "desktop.cache.clear")}
          </button>
        )}
      </div>
    </>
  );
}

function CheckForUpdates({ current, revision, t }: { current: string; revision: number; t: Translator }) {
  const [release, setRelease] = useState<Release | "error">();
  const [retry, setRetry] = useState(0);
  const [linkFailed, setLinkFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setRelease(undefined);
    setLinkFailed(false);
    void invoke<Release>("check_desktop_release").then(
      (next) => { if (active) setRelease(next); },
      (error) => {
        console.error(error);
        if (active) setRelease("error");
      },
    );
    return () => { active = false; };
  }, [revision, retry]);

  const latest = release && release !== "error" ? release.version : undefined;
  const href = latest ? `${releasesPage}/tag/desktop-v${latest}` : releasesPage;

  async function openRelease() {
    setLinkFailed(false);
    try {
      await invoke("open_desktop_release", { version: latest ?? null });
    } catch (error) {
      console.error(error);
      setLinkFailed(true);
    }
  }

  return (
    <>
      <div className="page-heading"><h1>{t("desktop.settings.updates")}</h1></div>
      <dl className="maintenance-list version-list">
        <div><dt>{t("desktop.updates.current")}</dt><dd>{current}</dd></div>
        <div><dt>{t("desktop.updates.latest")}</dt><dd aria-live="polite">
          {latest ?? (release === "error" ? "—" : t("desktop.updates.loading"))}
        </dd></div>
      </dl>
      {release === "error" && <p className="notice error" role="alert">{t("desktop.updates.checkFailed")}</p>}
      {release && release !== "error" && (release.available || current === latest) && (
        <p className="notice success" role="status">
          {t(release.available ? "desktop.updates.available" : "desktop.updates.currentLatest")}
        </p>
      )}
      {linkFailed && <p className="notice error" role="alert">{t("desktop.updates.linkFailed")}</p>}
      <div className="actions maintenance-actions">
        {release === "error" && <button onClick={() => setRetry((value) => value + 1)}>{t("desktop.settings.retry")}</button>}
        <a href={href} onClick={(event) => { event.preventDefault(); void openRelease(); }}>
          {t("desktop.updates.github")}
        </a>
      </div>
    </>
  );
}

export function Maintenance({ panel, initialLocale, initialDark, version }: {
  panel: "cache" | "updates";
  initialLocale: Locale;
  initialDark: boolean;
  version: string;
}) {
  const [locale, setLocale] = useState(initialLocale);
  const [dark, setDark] = useState(initialDark);
  const [revision, setRevision] = useState(0);
  const t = createDesktopTranslator(locale);
  const heading = t(panel === "cache" ? "desktop.settings.cache" : "desktop.settings.updates");

  useEffect(() => {
    document.documentElement.lang = htmlLang(locale);
    document.title = heading;
  }, [heading, locale]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  useEffect(() => {
    const event = listen<Locale | null>("desktop-maintenance-open", ({ payload }) => {
      if (isLocale(payload)) setLocale(payload);
      if (panel === "updates") setRevision((value) => value + 1);
    });
    const appearance = listen<boolean>("desktop-appearance", ({ payload }) => setDark(payload));
    return () => { void Promise.all([event, appearance]).then((stops) => stops.forEach((stop) => stop())).catch(console.error); };
  }, [panel]);

  return (
    <main className="shell maintenance">
      {panel === "cache" ? <CacheSettings locale={locale} t={t} /> : <CheckForUpdates current={version} revision={revision} t={t} />}
    </main>
  );
}
