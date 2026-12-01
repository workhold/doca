import { useEffect, useId, useState } from "react";
import type { ReleaseCheckStatus } from "@server/services/release-check.js";
import { api } from "@web/shared/api.js";
import { writeClipboardText } from "@web/shared/clipboard.js";
import { notifyFeedback } from "@web/shared/components/feedback.js";
import { useI18n } from "@web/shared/i18n.js";

const path = "/admin/release-check";
const composeCommand =
  "docker compose pull doca && docker compose up -d --no-deps doca";

export function ReleaseCheckSettings() {
  const { t } = useI18n();
  const titleId = useId();
  const toggleId = useId();
  const [settings, setSettings] = useState<ReleaseCheckStatus>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const enabled = settings?.enabled;

  useEffect(() => {
    if (saving || enabled === false) return;
    const controller = new AbortController();
    async function refresh() {
      try {
        const result = await api<ReleaseCheckStatus>(
          path,
          "GET",
          undefined,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        setSettings(result);
        setLoadFailed(false);
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true);
      }
    }
    if (enabled === undefined) {
      void refresh();
      return () => controller.abort();
    }
    const timer = setInterval(() => void refresh(), 60_000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [enabled, saving]);

  async function toggle(enabled: boolean) {
    setSaving(true);
    try {
      setSettings(await api<ReleaseCheckStatus>(path, "PUT", { enabled }));
      setLoadFailed(false);
    } catch {
      notifyFeedback(t("admin.release.saveFailed"), "error");
    } finally {
      setSaving(false);
    }
  }

  async function copyCommand() {
    try {
      await writeClipboardText(composeCommand);
      notifyFeedback(t("mcp.copied"), "success");
    } catch {
      notifyFeedback(t("mcp.copyFailed"), "error");
    }
  }

  return (
    <section className="admin-card admin-release" aria-labelledby={titleId}>
      <div className="card-heading">
        <h3 id={titleId}>{t("admin.release.heading")}</h3>
      </div>
      {loadFailed && <p role="alert">{t("admin.release.loadFailed")}</p>}
      {!settings && !loadFailed && <p>{t("common.loading")}</p>}
      {settings && (
        <>
          <div className="admin-release-version">
            <span>
              {t("admin.release.installed")}{" "}
              <code>{settings.currentVersion}</code>
            </span>
            <span
              role="status"
              className={
                settings.status === "update" ? "status-badge success" : "subtle"
              }
            >
              {t(`admin.release.${settings.status}`, {
                version: settings.update?.version ?? "",
              })}
            </span>
          </div>
          <label className="setting-toggle admin-release-toggle">
            <span>
              <strong id={toggleId}>{t("admin.release.automatic")}</strong>
              <small id={`${toggleId}-help`}>
                {t("admin.release.disclosure")}
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              className="switch-input"
              aria-labelledby={toggleId}
              aria-describedby={`${toggleId}-help`}
              checked={settings.enabled}
              disabled={saving}
              onChange={(event) => void toggle(event.target.checked)}
            />
          </label>
          {settings.update && (
            <div className="admin-release-upgrade">
              <p>{t("admin.release.composeHelp")}</p>
              <code>{settings.update.image}</code>
              <pre className="admin-code-example">
                <code>{composeCommand}</code>
              </pre>
              <div className="admin-inline-actions">
                <button
                  type="button"
                  className="quiet-button"
                  onClick={() => void copyCommand()}
                >
                  {t("admin.release.copyCommand")}
                </button>
                <a
                  href={settings.update.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("admin.release.notes")}
                </a>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
