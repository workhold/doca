import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Eye, Pencil } from "lucide-react";
import { Select } from "@web/shared/components/select.js";
import { useI18n } from "@web/shared/i18n.js";
import "@web/features/documents/document-mode.css";

export type DocumentMode = "edit" | "clean" | "read";
/**
 * The mode a document opens in before its reader picks one. A spreadsheet on a touch screen opens
 * for reading, so browsing and scrolling raise no soft keyboard; a reader who may edit double-taps
 * a cell to do so. Every other document, and every device with a fine pointer, opens for editing.
 */
export const openingDocumentMode = (
  format: string | undefined,
  touchScreen: boolean,
): DocumentMode => (format === "spreadsheet" && touchScreen ? "read" : "edit");
export const resolveDocumentMode = (
  canEdit: boolean,
  requested: DocumentMode,
): DocumentMode => (canEdit ? requested : "read");
type ModeState = {
  canEdit: boolean;
  mode: DocumentMode;
  readOnly: boolean;
  change: (mode: DocumentMode) => void;
  reportPermission: (allowed: boolean | undefined) => void;
};
export const DocumentModeContext = createContext<ModeState | null>(null);

/** Session-local display preference, independent of ACL and editor persistence.
 * `fallback` is the mode a document opens in until its reader picks one. */
export function useDocumentModeState(
  key: string,
  permitted: boolean,
  fallback: DocumentMode = "edit",
): ModeState {
  const [choice, setChoice] = useState<{ key: string; mode?: DocumentMode }>({ key });
  const [live, setLive] = useState<{
    key: string;
    allowed: boolean | undefined;
  }>({ key, allowed: undefined });
  const canEdit = permitted && (live.key !== key || live.allowed !== false);
  const mode = resolveDocumentMode(
    canEdit,
    choice.key === key && choice.mode ? choice.mode : fallback,
  );
  const change = useCallback(
    (mode: DocumentMode) => setChoice({ key, mode }),
    [key],
  );
  const reportPermission = useCallback(
    (allowed: boolean | undefined) => {
      setLive((old) =>
        old.key === key && old.allowed === allowed ? old : { key, allowed },
      );
    },
    [key],
  );
  return useMemo(
    () => ({ canEdit, mode, readOnly: mode === "read", change, reportPermission }),
    [canEdit, mode, change, reportPermission],
  );
}

/** Editors report live server ACL without conflating it with readiness or mode. */
export function useDocumentEditorMode(permitted: boolean | undefined) {
  const mode = useContext(DocumentModeContext);
  const report = mode?.reportPermission;
  useEffect(() => {
    report?.(permitted);
  }, [report, permitted]);
  return {
    readOnly: mode?.readOnly ?? false,
    showRemoteSelections: !mode || mode.mode === "edit",
    mode: mode?.mode,
    /** Lets an editor move its own document between reading and editing, as touch reading does. */
    setMode: mode?.change,
  };
}

export function DocumentModeSwitch() {
  const { t } = useI18n();
  const mode = useContext(DocumentModeContext);
  if (!mode) return null;
  if (!mode.canEdit)
    return (
      <span className="document-mode-readonly" title={t("doc.mode.readonly")}>
        <Eye size={15} />
        {t("doc.mode.read")}
      </span>
    );
  return (
    <span className="document-mode-switch">
      {mode.readOnly ? <Eye size={15} /> : <Pencil size={15} />}
      <Select
        aria-label={t("doc.mode")}
        value={mode.mode}
        onChange={(e) => mode.change(e.target.value as DocumentMode)}
      >
        <option value="edit">{t("doc.mode.edit")}</option>
        <option value="clean">{t("doc.mode.clean")}</option>
        <option value="read">{t("doc.mode.read")}</option>
      </Select>
    </span>
  );
}
