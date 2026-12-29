import { useEffect, useRef, useState } from "react";
import { Input, Select } from "antd";
import { RefreshCw, Search } from "lucide-react";
import { htmlLang, type MessageKey } from "@doca/i18n";
import { useI18n } from "@web/shared/i18n.js";
import { hubApi, hubError, type HubCatalog } from "./hub-client.js";
import type { HubEntryInitial } from "./hub-entry.js";
import "./hub-catalog.css";

const pageSize = 6;

export function HubCatalogBrowser({
  catalog,
  add,
  disabled,
}: {
  catalog: HubCatalog;
  add: (initial: HubEntryInitial) => void;
  disabled: boolean;
}) {
  const { t, locale } = useI18n();
  const [refreshed, setSnapshot] = useState<HubCatalog["metadata"]>();
  const snapshot =
    refreshed && refreshed.revision > catalog.metadata.revision
      ? refreshed
      : catalog.metadata;
  const [provider, setProvider] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function refresh() {
    if (disabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const next = await hubApi<HubCatalog["metadata"]>(
        "/metadata/refresh",
        "POST",
        { revision: snapshot.revision },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setSnapshot(next);
      setLimit(pageSize);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(hubError(e));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const needle = query.trim().toLowerCase();
  const filtered = snapshot.models.filter(
    (item) =>
      (!provider || item.provider === provider) &&
      item.model.toLowerCase().includes(needle),
  );
  const stale = snapshot.status === "stale";
  return (
    <section className="hub-catalog" aria-label={t("aiHub.catalog")}>
      <div className="ai-section-heading">
        <div>
          <h3>{t("aiHub.catalog")}</h3>
          <p className="hub-snapshot subtle" role="status">
            <span className={stale ? "ai-status" : "ai-status on"}>
              {t(stale ? "aiHub.stale" : "aiHub.verified")}
            </span>
            {t(
              snapshot.provenance === "bundled"
                ? "aiHub.bundled"
                : "aiHub.refreshSource",
            )}
            <time dateTime={snapshot.fetchedAt}>
              {new Date(snapshot.fetchedAt).toLocaleString(htmlLang(locale), {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </time>
          </p>
          <p className="subtle">{t("aiHub.snapshotHelp")}</p>
          {stale && <p className="hub-catalog-stale">{t("aiHub.staleHelp")}</p>}
          {error && (
            <p role="alert" className="danger">
              {t(error)}
            </p>
          )}
        </div>
        <button
          className="hub-refresh"
          type="button"
          disabled={disabled || busy || error === "aiHub.conflict"}
          onClick={() => void refresh()}
        >
          <RefreshCw size={14} />
          {t(busy ? "common.loading" : "aiHub.refresh")}
        </button>
      </div>
      <div className="hub-catalog-toolbar">
        <Select
          aria-label={t("aiAdmin.vendorType")}
          showSearch
          optionFilterProp="label"
          value={provider}
          options={[
            { value: "", label: t("aiHub.allProviders") },
            ...catalog.providers.map(({ id }) => ({
              value: id,
              label: t(`aiAdmin.provider.${id}`),
            })),
          ]}
          onChange={(id) => {
            setProvider(id);
            setLimit(pageSize);
          }}
        />
        <Input
          allowClear
          prefix={<Search size={14} />}
          aria-label={t("common.search")}
          placeholder={t("aiAdmin.modelId")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(pageSize);
          }}
        />
        {provider && (
          <button
            type="button"
            className="hub-preset"
            disabled={disabled || busy}
            onClick={() => add({ provider })}
          >
            {t("aiHub.preset")}
          </button>
        )}
      </div>
      {filtered.length === 0 && (
        <p className="subtle">{t("aiHub.noMatches")}</p>
      )}
      {filtered.slice(0, limit).map((item, index) => (
        <div
          className="hub-catalog-model"
          key={item.provider + " " + item.model + " " + index}
        >
          <div>
            <strong>{item.model}</strong>
            <small className="subtle">
              {t(`aiAdmin.provider.${item.provider}`)} ·{" "}
              {item.capabilities
                .map((slot) => t(`aiHub.slot.${slot}`))
                .join(" / ")}
            </small>
          </div>
          <button
            type="button"
            className="hub-use-model"
            aria-label={t("aiHub.preset") + " · " + item.model}
            disabled={disabled || busy}
            onClick={() =>
              add({
                provider: item.provider,
                model: item.model,
                capabilities: item.capabilities,
              })
            }
          >
            {t("aiHub.preset")}
          </button>
        </div>
      ))}
      {filtered.length > limit && (
        <button
          type="button"
          className="hub-more"
          onClick={() => setLimit(limit + pageSize)}
        >
          {t("aiHub.more")} ({limit} / {filtered.length})
        </button>
      )}
    </section>
  );
}
