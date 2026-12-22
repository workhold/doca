import { useEffect, useId, useState } from "react";
import type { CreationResourceRef } from "@smartdoca/plugin-contracts";
import { CreationTemplatePicker } from "@web/features/creation-resources/pickers.js";
import { api } from "@web/shared/api.js";
import { notifyFeedback } from "@web/shared/components/feedback.js";
import { useI18n } from "@web/shared/i18n.js";

const path = "/admin/document-defaults";
const formats = [
  ["rich_text", "shell.type.rich"],
  ["spreadsheet", "shell.type.sheet"],
  ["presentation", "shell.type.slides"],
] as const;
type Format = (typeof formats)[number][0];
type Settings = {
  revision: number;
  titles: Partial<Record<Format, string | null>>;
};

export function DocumentDefaults() {
  const { t } = useI18n();
  const heading = useId();
  const [settings, setSettings] = useState<Settings>();
  const [editing, setEditing] = useState<Format>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    api<Settings>(path, "GET", undefined, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setSettings(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [reload]);

  async function change(format: Format, ref: CreationResourceRef | null) {
    if (!settings || saving) return;
    setSaving(true);
    try {
      await api(path, "PUT", { revision: settings.revision, format, ref });
      notifyFeedback(t("defaults.saved"), "success");
    } catch {
      notifyFeedback(t("defaults.saveFailed"), "error");
    } finally {
      setEditing(undefined);
      setSettings(undefined);
      setReload((n) => n + 1);
      setSaving(false);
    }
  }

  return (
    <section className="admin-card document-defaults" aria-labelledby={heading}>
      <div className="card-heading">
        <h3 id={heading}>{t("defaults.heading")}</h3>
      </div>
      <p className="subtle">{t("defaults.help")}</p>
      {failed ? (
        <p role="alert">
          {t("defaults.loadFailed")}{" "}
          <button onClick={() => setReload((n) => n + 1)}>
            {t("shell.retry")}
          </button>
        </p>
      ) : !settings ? (
        <p>{t("common.loading")}</p>
      ) : (
        formats.map(([format, label]) => {
          const title = settings.titles[format];
          return (
            <div
              key={format}
              className="document-default-row"
              role="group"
              aria-label={t(label)}
            >
              <div>
                <strong>{t(label)}</strong>
                <div className="subtle">
                  {title === undefined
                    ? t("defaults.none")
                    : (title ?? t("defaults.unavailable"))}
                </div>
              </div>
              <div className="admin-inline-actions">
                <button disabled={saving} onClick={() => setEditing(format)}>
                  {t("defaults.choose")}
                </button>
                {title !== undefined && (
                  <button
                    disabled={saving}
                    onClick={() => void change(format, null)}
                  >
                    {t("defaults.clear")}
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
      {editing && (
        <CreationTemplatePicker
          forDefault
          contract={{ id: `doca.document.${editing}`, version: 1 }}
          contentType={{
            id: `doca.native.${editing}`,
            version: editing === "presentation" ? 2 : 1,
          }}
          close={() => {
            if (!saving) setEditing(undefined);
          }}
          select={({ ref }) => change(editing, ref)}
        />
      )}
    </section>
  );
}
