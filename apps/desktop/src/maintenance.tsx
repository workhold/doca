import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createDesktopTranslator, htmlLang, isLocale, type Locale } from "@doca/i18n/desktop";

type Translator = ReturnType<typeof createDesktopTranslator>;
type Selection = { resources: boolean; siteStorage: boolean };
type CacheResult = { cleared: number; failed: number };
type Release = { version: string; available: boolean };

const releasesPage = "https://github.com/workhold/doca/releases";

function CacheSettings({ t }: { t: Translator }) {
  const [selection, setSelection] = useState<Selection>({ resources: true, siteStorage: true });
  const [profiles, setProfiles] = useState<number | "error">();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CacheResult | "error">();

  async function loadProfiles() {
    setProfiles(undefined);
    try {
      setProfiles(await invoke<number>("desktop_cache_profiles"));
    } catch (error) {
      console.error(error);
      setProfiles("error");
    }
  }

  useEffect(() => { void loadProfiles(); }, []);

  async function clearSelected() {
    setBusy(true);
    setResult(undefined);
    try {
      setResult(await invoke<CacheResult>("clear_desktop_caches", { selection }));
    } catch (error) {
      console.error(error);
      setResult("error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-heading">
        <h1>{t("desktop.settings.cache")}</h1>
        {profiles !== "error" && (
          <p role="status">{typeof profiles === "number"
            ? t("desktop.cache.scope", { count: profiles })
            : t("desktop.cache.reading")}</p>
        )}
      </div>
      <fieldset className="maintenance-list" aria-label={t("desktop.cache.types")} disabled={busy || typeof profiles !== "number"}>
        <label className="cache-row">
          <input type="checkbox" checked={selection.resources}
            onChange={(event) => setSelection({ ...selection, resources: event.target.checked })} />
          <span><strong>{t("desktop.cache.resources")}</strong><small>{t("desktop.cache.resourcesDescription")}</small></span>
        </label>
        <label className="cache-row">
          <input type="checkbox" checked={selection.siteStorage}
            onChange={(event) => setSelection({ ...selection, siteStorage: event.target.checked })} />
          <span><strong>{t("desktop.cache.siteStorage")}</strong><small>{t("desktop.cache.siteStorageDescription")}</small></span>
        </label>
      </fieldset>
      {profiles === "error" && <p className="notice error" role="alert">{t("desktop.cache.inventoryFailed")}</p>}
      {result === "error" && <p className="notice error" role="alert">{t("desktop.cache.clearFailed")}</p>}
      {result && result !== "error" && (
        result.failed > 0
          ? <p className="notice error" role="alert">{t("desktop.cache.partial", { cleared: result.cleared, failed: result.failed })}</p>
          : <p className="notice success" role="status">{t("desktop.cache.cleared")}</p>
      )}
      <div className="actions maintenance-actions">
        {profiles === "error" ? (
          <button onClick={() => void loadProfiles()}>{t("desktop.settings.retry")}</button>
        ) : (
          <button className="primary" onClick={() => void clearSelected()}
            disabled={busy || typeof profiles !== "number" || (!selection.resources && !selection.siteStorage)}>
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

export function Maintenance({ panel, initialLocale, version }: {
  panel: "cache" | "updates";
  initialLocale: Locale;
  version: string;
}) {
  const [locale, setLocale] = useState(initialLocale);
  const [revision, setRevision] = useState(0);
  const t = createDesktopTranslator(locale);
  const heading = t(panel === "cache" ? "desktop.settings.cache" : "desktop.settings.updates");

  useEffect(() => {
    document.documentElement.lang = htmlLang(locale);
    document.title = heading;
  }, [heading, locale]);

  useEffect(() => {
    const event = listen<Locale | null>("desktop-maintenance-open", ({ payload }) => {
      if (isLocale(payload)) setLocale(payload);
      if (panel === "updates") setRevision((value) => value + 1);
    });
    return () => { void event.then((stop) => stop()).catch(console.error); };
  }, [panel]);

  return (
    <main className="shell maintenance">
      {panel === "cache" ? <CacheSettings t={t} /> : <CheckForUpdates current={version} revision={revision} t={t} />}
    </main>
  );
}
