import { useEffect, useState } from "react";
import { api } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import { Select } from "@web/shared/components/select.js";
import { readErrorMessage } from "@web/shared/workspace-read.js";

const path = "/admin/search/rag/rerank";
type Settings = {
  revision: number;
  modelId: string | null;
  models: { id: string; alias: string; vendor: string }[];
};

export function SearchRerankSettings() {
  const { t } = useI18n();
  const [config, setConfig] = useState<Settings | null>(null);
  const [modelId, setModelId] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const model = config?.models.find((option) => option.id === modelId);
  const changed = (config?.modelId ?? "") !== modelId;
  const canSave = !busy && changed && (!modelId || (model && confirmed));

  async function update(save: boolean, signal?: AbortSignal) {
    if (save && (!config || !canSave)) return;
    setBusy(true);
    setError("");
    try {
      const value =
        save && config
          ? await api<Settings>(path, "PUT", {
              revision: config.revision,
              modelId: modelId || null,
              confirmExternal: confirmed,
            })
          : await api<Settings>(path, "GET", undefined, signal);
      if (signal?.aborted) return;
      setConfig(value);
      setModelId(value.modelId ?? "");
    } catch (reason) {
      if (signal?.aborted) return;
      setConfig(null);
      setError(readErrorMessage(reason, t));
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
        setConfirmed(false);
      }
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void update(false, controller.signal);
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
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void update(true);
        }}
      >
        {config ? (
          <>
            <label>
              {t("searchAdmin.rerankModel")}
              <Select
                aria-label={t("searchAdmin.rerankModel")}
                disabled={busy}
                value={modelId}
                onChange={(event) => {
                  setModelId(event.target.value);
                  setConfirmed(false);
                }}
              >
                <option value="">{t("services.disabled")}</option>
                {config.modelId &&
                  !config.models.some((m) => m.id === config.modelId) && (
                    <option value={config.modelId} disabled>
                      {t("rag.error.rerankInvalid")}
                    </option>
                  )}
                {config.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.vendor} · {m.alias}
                  </option>
                ))}
              </Select>
            </label>
            {!config.models.length && <p>{t("searchAdmin.rerankEmpty")}</p>}
            {changed && model && (
              <label className="search-setting-toggle">
                <span>
                  {t("searchAdmin.rerankConsent", {
                    model: `${model.vendor} · ${model.alias}`,
                  })}
                </span>
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
              </label>
            )}
          </>
        ) : busy ? (
          <p role="status">{t("searchAdmin.loading")}</p>
        ) : (
          <div className="search-sync-error" role="alert">
            {error}
          </div>
        )}
        <footer className="search-card-actions">
          {config && (
            <button className="primary" disabled={!canSave}>
              {t("searchAdmin.rerankSave")}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void update(false)}
          >
            {t("searchAdmin.refresh")}
          </button>
        </footer>
      </form>
    </section>
  );
}
