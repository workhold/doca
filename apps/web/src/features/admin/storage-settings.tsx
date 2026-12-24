import { useI18n } from "@web/shared/i18n.js";
import { Modal } from "antd";
import { useEffect, useId, useState } from "react";
import { api } from "@web/shared/api.js";
import { Feedback } from "@web/shared/components/feedback.js";
interface Settings {
  id: string;
  managedBy: "environment";
  config: {
    provider: "local" | "s3";
    bucket: string;
    region: string;
    endpoint: string;
    cdnDomain: string;
  };
}
export function StorageSettings() {
  return (
    <>
      <FileStorageSettings />
      <HistorySamplingSettings />
    </>
  );
}

function FileStorageSettings() {
  const { t } = useI18n();
  const [data, setData] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void api<Settings>("/admin/storage")
      .then(setData)
      .catch((e) => setError(e.message));
  }, []);
  return (
    <section className="admin-card">
      <h3>{t("storage.environmentTitle")}</h3>
      <p>{t("storage.environmentHelp")}</p>
      {error && <Feedback message={error} tone="error" />}
      {data && (
        <dl>
          <dt>{t("storage.storeId")}</dt>
          <dd>{data.id}</dd>
          <dt>{t("storage.provider")}</dt>
          <dd>{data.config.provider}</dd>
          {data.config.provider === "s3" && (
            <>
              <dt>{t("storage.bucket")}</dt>
              <dd>{data.config.bucket}</dd>
              <dt>{t("storage.region")}</dt>
              <dd>{data.config.region}</dd>
            </>
          )}
        </dl>
      )}
    </section>
  );
}

type Policy = { enabled: boolean; revision: number };
const samplingPath = "/admin/history-sampling";

function HistorySamplingSettings() {
  const { t } = useI18n();
  const [modal, contextHolder] = Modal.useModal();
  const label = useId();
  const [policy, setPolicy] = useState<Policy>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setError("");
    try {
      setPolicy(await api<Policy>(samplingPath));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function toggle(enabled: boolean) {
    if (!policy || busy) return;
    setBusy(true);
    try {
      if (
        enabled &&
        !(await modal.confirm({
          title: t("storage.samplingEnable"),
          content: (
            <>
              <p>{t("storage.sampled")}</p>
              <p>{t("storage.samplingWarning")}</p>
            </>
          ),
          okText: t("storage.samplingEnable"),
          cancelText: t("common.cancel"),
          okButtonProps: { danger: true },
          autoFocusButton: "cancel",
        }))
      )
        return;
      setPolicy(
        await api<Policy>(samplingPath, "PUT", {
          enabled,
          revision: policy.revision,
        }),
      );
    } catch (e) {
      // The request may have committed before the response was lost.
      setPolicy(undefined);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-card">
      {contextHolder}
      <h3>{t("storage.history")}</h3>
      {error ? (
        <div role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => void load()}>
            {t("admin.refresh")}
          </button>
        </div>
      ) : policy ? (
        <label className="setting-toggle">
          <span>
            <strong id={label}>{t("storage.sampling")}</strong>
            <small id={label + "-help"}>
              {t(policy.enabled ? "storage.sampled" : "storage.full")}
            </small>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="switch-input"
            aria-labelledby={label}
            aria-describedby={label + "-help"}
            disabled={busy}
            checked={policy.enabled}
            onChange={(event) => void toggle(event.target.checked)}
          />
        </label>
      ) : (
        <p>{t("common.loading")}</p>
      )}
    </section>
  );
}
