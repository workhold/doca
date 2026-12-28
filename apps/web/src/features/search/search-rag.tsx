import { useEffect, useState } from "react";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";

type Config = { enabled: boolean };

export function SearchRagSettings({ kind }: { kind: "rag" | "query" }) {
  const query = kind === "query";
  const path = query ? "/admin/search/rag/query" : "/admin/search/rag";
  const id = `search-${kind}`;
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
    <section className="search-settings-card" aria-labelledby={`${id}-heading`}>
      <header className="search-card-heading">
        <div>
          <h3 id={`${id}-heading`}>
            {t(query ? "searchAdmin.queryTitle" : "searchAdmin.ragTitle")}
          </h3>
          <p>{t(query ? "searchAdmin.queryHelp" : "searchAdmin.ragHelp")}</p>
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
            <span id={`${id}-label`}>
              {t(query ? "searchAdmin.queryEnable" : "searchAdmin.ragEnable")}
            </span>
            <small id={`${id}-grants`}>
              {t(
                query ? "searchAdmin.queryDisclosure" : "searchAdmin.ragGrants",
              )}
            </small>
          </span>
          <input
            type="checkbox"
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-grants`}
            checked={config.enabled}
            disabled={busy}
            onChange={(event) => void update(event.target.checked)}
          />
        </label>
      ) : busy ? (
        <p role="status">{t("searchAdmin.loading")}</p>
      ) : (
        <div className="search-sync-error" role="alert">
          <p>{t(query ? "searchAdmin.queryError" : "searchAdmin.ragError")}</p>
          <button type="button" onClick={() => void update()}>
            {t("searchAdmin.refresh")}
          </button>
        </div>
      )}
    </section>
  );
}
