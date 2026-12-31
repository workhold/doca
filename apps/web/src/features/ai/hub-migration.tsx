import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { Dropdown } from "antd";
import { ChevronRight, MoreHorizontal, ShieldCheck, X } from "lucide-react";
import type { MessageKey } from "@doca/i18n";
import { useI18n } from "@web/shared/i18n.js";
import { api } from "@web/shared/api.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { path, safeError, errorCode, type LegacyPreview } from "./hub-view.js";

const dismissalKey = "doca.hub.migration.dismissed";
let dismissedInMemory: string | undefined;
function dismissed(scope: string) {
  if (!scope) return false;
  try {
    return (
      dismissedInMemory === scope ||
      localStorage.getItem(dismissalKey) === scope
    );
  } catch {
    return dismissedInMemory === scope;
  }
}
type Actions = {
  noticeRoot: HTMLDivElement | null;
  showConnections: () => void;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
};
export function HubMigration(props: Actions) {
  const { t } = useI18n();
  const [preview, setPreview] = useState<LegacyPreview>();
  const [failed, setFailed] = useState(false);
  const [version, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    api<LegacyPreview>(path("/legacy/preview"))
      .then((data) => {
        if (active) setPreview(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [version]);
  if (failed)
    return (
      <button onClick={() => retry((v) => v + 1)}>
        {t("aiHub.previewFailed")}
      </button>
    );
  if (!preview?.hasLegacy) return null;
  return (
    <MigrationDetails
      {...props}
      preview={preview}
      updatePreview={(changes) => setPreview({ ...preview, ...changes })}
    />
  );
}
function legacyWarningKey(code: string): MessageKey {
  switch (code) {
    case "legacy_credentials_are_imported_only_as_encrypted_records":
      return "aiHub.legacyEncryptedHint";
    case "protocol_and_capabilities_require_probe":
      return "aiHub.legacyProbeHint";
    case "legacy_items_skipped":
      return "aiHub.legacySkippedHint";
    default:
      return "aiHub.legacyUnknownHint";
  }
}

function MigrationDetails({
  noticeRoot,
  preview,
  updatePreview,
  showConnections,
  refresh,
  notify,
}: {
  preview: LegacyPreview;
  updatePreview: (changes: Partial<LegacyPreview>) => void;
} & Actions) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [legacyPreviewOpen, setLegacyPreviewOpen] = useState(false);
  const importId = preview.activeImportId;
  const warnings = [...new Set(preview.warnings.map(legacyWarningKey))];
  const skipped = preview.warnings.includes("legacy_items_skipped");
  const [hidden, setHidden] = useState(() => dismissed(preview.noticeScope));
  const [confirmed, setConfirmed] = useState(false);
  function open() {
    setError("");
    setConfirmed(false);
    setLegacyPreviewOpen(true);
  }
  function dismiss() {
    setHidden(true);
    dismissedInMemory = preview.noticeScope;
    try {
      localStorage.setItem(dismissalKey, preview.noticeScope);
    } catch {
      /* Private browsing still allows an in-memory dismissal. */
    }
  }
  async function runImport() {
    if (!preview.digest || importId) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ id: string; status: string }>(
        path("/legacy/import"),
        "POST",
        {
          sourceDigest: preview.digest,
          sourceRevision: preview.revision,
          confirm: true,
        },
      );
      const partial = result.status === "completed_with_warnings";
      updatePreview({
        activeImportId: result.id,
        ...(partial && !skipped
          ? { warnings: [...preview.warnings, "legacy_items_skipped"] }
          : {}),
      });
      setLegacyPreviewOpen(false);
      notify(t(partial ? "aiHub.legacyPartial" : "aiHub.imported"));
      await refresh();
    } catch (e) {
      if (errorCode(e) === "ai_hub_legacy_no_importable_items") {
        setLegacyPreviewOpen(false);
        notify("");
        updatePreview({ available: false, warnings: ["legacy_items_skipped"] });
        return;
      }
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  async function rollback() {
    if (!importId || !confirmed) return;
    setBusy(true);
    setError("");
    try {
      await api(path("/legacy/rollback"), "POST", { importId, confirm: true });
      updatePreview({ activeImportId: null });
      setLegacyPreviewOpen(false);
      notify(t("aiHub.rolledBack"));
      await refresh();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Dropdown
        trigger={["click"]}
        placement="bottomRight"
        menu={{
          items: [{ key: "details", label: t("aiHub.migrationDetails") }],
          onClick: open,
        }}
      >
        <button
          className="icon"
          aria-label={t("aiHub.migrationDetails")}
          title={t("aiHub.migrationDetails")}
        >
          <MoreHorizontal size={17} />
        </button>
      </Dropdown>
      {!hidden &&
        !legacyPreviewOpen &&
        noticeRoot &&
        createPortal(
          <aside role="status" className="ai-hub-migration-notice">
            <ShieldCheck size={18} />
            <div>
              <strong>{t("aiHub.legacyTitle")}</strong>
              <p>{t("aiHub.migrationNotice")}</p>
              <button onClick={open}>
                {t("aiHub.details")} <span aria-hidden>→</span>
              </button>
            </div>
            <button
              className="icon"
              aria-label={t("dialog.close")}
              onClick={dismiss}
            >
              <X size={16} />
            </button>
          </aside>,
          noticeRoot,
        )}
      {legacyPreviewOpen && (
        <Dialog
          title={t("aiHub.migrationDetails")}
          close={() => !busy && setLegacyPreviewOpen(false)}
          className="ai-hub-dialog ai-hub-legacy-preview-dialog modal-compact"
        >
          <p className="ai-hub-notice">
            {!preview.available
              ? t("aiHub.legacyManualOnly")
              : importId
                ? t("aiHub.legacyActiveHint")
                : t("aiHub.legacyNoSecrets")}
          </p>
          <div className="ai-hub-legacy-preview">
            <div>
              <strong>{t("aiHub.provider")}</strong>
              <ul>
                {preview.vendors.map((vendor) => (
                  <li key={vendor.id}>
                    {vendor.provider}
                    {vendor.baseUrl ? ` · ${vendor.baseUrl}` : ""}
                    {vendor.hasKey ? ` · ${t("aiHub.hasKey")}` : ""}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <strong>{t("aiHub.modelId")}</strong>
              <ul>
                {preview.models.map((model) => (
                  <li key={model.id}>
                    {model.alias || model.model} · {model.model}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {!!warnings.length && (
            <div className="ai-hub-alert">
              <strong>{t("aiHub.legacyWarnings")}</strong>
              <ul>
                {warnings.map((key) => (
                  <li key={key}>{t(key)}</li>
                ))}
              </ul>
            </div>
          )}
          {error && (
            <div role="alert" className="ai-hub-alert">
              {error}
            </div>
          )}
          {importId && (
            <label className="check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              {t("aiHub.rollbackConsent")}
            </label>
          )}
          <footer>
            {skipped && (
              <button
                disabled={busy}
                onClick={() => {
                  setLegacyPreviewOpen(false);
                  showConnections();
                }}
              >
                {t("aiHub.connectionsTitle")}
                <ChevronRight size={15} />
              </button>
            )}
            {importId && (
              <button
                className="danger"
                disabled={busy || !confirmed}
                onClick={() => void rollback()}
              >
                {t("aiHub.rollbackImport")}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                setLegacyPreviewOpen(false);
              }}
            >
              {t(importId ? "dialog.close" : "common.cancel")}
            </button>
            {preview.available && !importId && (
              <button
                className="primary"
                disabled={busy || !preview.digest}
                onClick={() => void runImport()}
              >
                {busy ? t("common.loading") : t("aiHub.legacyImport")}
              </button>
            )}
          </footer>
        </Dialog>
      )}
    </>
  );
}
