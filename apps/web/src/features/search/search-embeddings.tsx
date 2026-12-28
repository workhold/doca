import { useI18n } from "@web/shared/i18n.js";
import { useEffect, useState } from "react";
import { api } from "@web/shared/api.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { Select } from "@web/shared/components/select.js";

type Config = {
  enabled: boolean;
  generation: number;
  aiRevision: number;
  modelId: string | null;
  minScore: number;
  models: {
    id: string;
    name: string;
    model: string;
    vendor: string;
    dimensions: number | null;
    issue: "" | "unavailable" | "dimensions";
  }[];
};
const path = "/admin/search/embeddings";

export function SearchEmbeddingSettings({
  disabled,
  status,
  onSaved,
}: {
  disabled: boolean;
  status: "disabled" | "pending" | "building" | "unavailable" | "ready";
  onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [config, setConfig] = useState<Config | null>(null);
  const [modelId, setModelId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [minScore, setMinScore] = useState(0.7);
  const [savingRelevance, setSavingRelevance] = useState(false);
  async function refresh() {
    setError("");
    setBusy(true);
    try {
      const value = await api<Config>(path);
      setConfig(value);
      setModelId(value.modelId ?? "");
      setMinScore(value.minScore);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  const model = config?.models.find((m) => m.id === modelId);
  const unchanged = (config?.modelId ?? "") === modelId;
  const blocked = disabled || busy || savingRelevance;
  const state = {
    disabled: t("services.disabled"),
    pending: t("embeddings.pending"),
    building: t("searchAdmin.indexing"),
    unavailable: t("embeddings.unavailable"),
    ready: t("embeddings.succeeded"),
  }[status];

  return (
    <section
      className="search-settings-card search-embedding-settings"
      aria-labelledby="search-embedding-heading"
    >
      <header className="search-card-heading">
        <div>
          <h3 id="search-embedding-heading">{t("embeddings.title")}</h3>
          <p>{t("embeddings.intro")}</p>
        </div>
        <span
          role="status"
          className={`search-status-badge ${status === "ready" ? "is-active" : ""}`}
        >
          {state}
        </span>
      </header>
      {!config && !error && <p role="status">{t("embeddings.loading")}</p>}
      {config && !config.modelId && <p>{t("embeddings.reselect")}</p>}
      {config && !config.enabled && <p>{t("embeddings.enableFirst")}</p>}
      {config?.enabled && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (blocked || unchanged || (modelId && (!model || model.issue)))
              return;
            setBusy(true);
            setError("");
            setMessage("");
            try {
              await api(path, "PUT", {
                generation: config.generation,
                aiRevision: config.aiRevision,
                modelId: modelId || null,
              });
              await onSaved();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {t("embeddings.model")}
            <Select
              disabled={blocked}
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
            >
              <option value="">{t("embeddings.keywordOnly")}</option>
              {config.modelId &&
                !config.models.some((m) => m.id === config.modelId) && (
                  <option value={config.modelId} disabled>
                    {t("embeddings.missingModel")}
                  </option>
                )}
              {config.models.map((m) => (
                <option key={m.id} value={m.id} disabled={!!m.issue}>
                  {m.vendor} · {m.name}
                  {m.issue && " · "}
                  {m.issue === "dimensions"
                    ? t("embeddings.dimensionsRequired")
                    : m.issue
                      ? t("embeddings.unavailable")
                      : ""}
                </option>
              ))}
            </Select>
          </label>
          {!config.models.length && <p>{t("embeddings.noModels")}</p>}
          {model && (
            <small>
              {t("embeddings.modelDetails", {
                model: model.model,
                dimensions:
                  model.dimensions ?? t("embeddings.dimensionsRequired"),
              })}
            </small>
          )}
          <small>{t("embeddings.costHelp")}</small>
          <footer className="search-card-actions">
            <button
              className="primary"
              disabled={
                blocked || unchanged || (!!modelId && (!model || !!model.issue))
              }
            >
              {t("embeddings.save")}
            </button>
            <button
              type="button"
              disabled={busy || savingRelevance}
              onClick={() => void refresh()}
            >
              {t("embeddings.refresh")}
            </button>
          </footer>
        </form>
      )}
      {config && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSavingRelevance(true);
            setError("");
            setMessage("");
            try {
              await api("/admin/search/relevance", "PUT", { minScore });
              setConfig({ ...config, minScore });
              setMessage(t("embeddings.relevanceSaved"));
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setSavingRelevance(false);
            }
          }}
        >
          <label>
            {t("embeddings.minScore")}
            <input
              type="number"
              min={0}
              max={1}
              step={0.01}
              required
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
            />
          </label>
          <small>{t("embeddings.minScoreHelp")}</small>
          <button
            disabled={savingRelevance || busy || minScore === config.minScore}
          >
            {t("embeddings.saveRelevance")}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <Feedback message={message} tone="success" />
    </section>
  );
}
