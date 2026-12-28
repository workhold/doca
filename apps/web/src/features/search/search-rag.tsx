import { useEffect, useState } from "react";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";

const path = "/admin/search/rag";
type Config = { enabled: boolean };

export function SearchRagSettings() {
  const { t } = useI18n();
  const [config, setConfig] = useState<Config | null>(null);
  const [busy, setBusy] = useState(true);
  async function update(enabled?: boolean, signal?: AbortSignal) {
    setBusy(true);
    try {
      const value =
        enabled === undefined
          ? await api<Config>(path, "GET", undefined, signal)
          : await api<Config>(path, "PUT", { enabled });
      if (!signal?.aborted) setConfig(value);
    } catch {
      // A lost response may hide a successful write. Read the setting again before retrying.
      if (!signal?.aborted) setConfig(null);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void update(undefined, controller.signal);
    return () => controller.abort();
  }, []);

  return (
    <section
      className="search-settings-card"
      aria-labelledby="search-rag-heading"
    >
      <header className="search-card-heading">
        <div>
          <h3 id="search-rag-heading">{t("searchAdmin.ragTitle")}</h3>
          <p>{t("searchAdmin.ragHelp")}</p>
        </div>
        {config && (
          <span
            role="status"
            className={`search-status-badge ${config.enabled ? "is-active" : ""}`}
          >
            {config.enabled ? t("services.enabled") : t("services.disabled")}
          </span>
        )}
      </header>
      {config ? (
        <label className="search-setting-toggle">
          <span>
            <span id="search-rag-label">{t("searchAdmin.ragEnable")}</span>
            <small id="search-rag-grants">{t("searchAdmin.ragGrants")}</small>
          </span>
          <input
            type="checkbox"
            aria-labelledby="search-rag-label"
            aria-describedby="search-rag-grants"
            checked={config.enabled}
            disabled={busy}
            onChange={(event) => void update(event.target.checked)}
          />
        </label>
      ) : busy ? (
        <p role="status">{t("searchAdmin.loading")}</p>
      ) : (
        <div className="search-sync-error" role="alert">
          <p>{t("searchAdmin.ragError")}</p>
          <button type="button" onClick={() => void update()}>
            {t("searchAdmin.refresh")}
          </button>
        </div>
      )}
    </section>
  );
}
