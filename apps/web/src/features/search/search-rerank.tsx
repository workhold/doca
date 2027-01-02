import { useEffect, useState } from "react";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import { readErrorMessage } from "@web/shared/workspace-read.js";

const path = "/admin/search/rag/rerank";
type Settings = {
  modelId: string | null;
  models: { id: string; alias: string; vendor: string }[];
};

export function SearchRerankSettings() {
  const { t } = useI18n();
  const [config, setConfig] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const model = config?.models.find((m) => m.id === config.modelId);

  async function refresh(signal?: AbortSignal) {
    setBusy(true);
    setError("");
    try {
      const value = await api<Settings>(path, "GET", undefined, signal);
      if (signal?.aborted) return;
      setConfig(value);
    } catch (reason) {
      if (signal?.aborted) return;
      setConfig(null);
      setError(readErrorMessage(reason, t));
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, []);
  return (
    <section
      className="search-settings-card"
      aria-labelledby="search-rerank-heading"
    >
      <header className="search-card-heading">
        <div>
          <h3 id="search-rerank-heading">{t("searchAdmin.rerankTitle")}</h3>
          <p>{t("searchAdmin.rerankHelp")}</p>
        </div>
        {config && (
          <span
            role="status"
            className={`search-status-badge ${config.modelId ? "is-active" : ""}`}
          >
            {config.modelId ? t("services.enabled") : t("services.disabled")}
          </span>
        )}
      </header>
      {config ? (
        model ? (
          <p>
            {model.vendor} · {model.alias}
          </p>
        ) : (
          <p>
            {config.modelId
              ? t("rag.error.rerankInvalid")
              : t("searchAdmin.rerankEmpty")}
          </p>
        )
      ) : busy ? (
        <p role="status">{t("searchAdmin.loading")}</p>
      ) : (
        <div className="search-sync-error" role="alert">
          {error}
        </div>
      )}
      <footer className="search-card-actions">
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          {t("searchAdmin.refresh")}
        </button>
      </footer>
    </section>
  );
}
