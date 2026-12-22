import { useEffect, useMemo, useRef } from "react";
import type {
  SpreadsheetCellRange,
  SpreadsheetEditorHandle,
} from "@smartdoca/sheet";
import { useI18n } from "@web/shared/i18n.js";
import { ModelFind, type FindHandle } from "./model-find.js";

export function SheetFind({
  documentId,
  handle,
  revision,
  canEdit,
}: {
  documentId: string;
  handle: SpreadsheetEditorHandle;
  revision: number;
  canEdit: boolean;
}) {
  const { t } = useI18n();
  const find = useMemo<{ current: FindHandle<SpreadsheetCellRange> }>(
    () => ({
      current: {
        find: async (query) => {
          const finder = await handle.createTextFinder(query, {
            matchCase: false,
            matchEntireCell: false,
            matchFormulaText: false,
          });
          if (!finder) throw Error(t("doc.findUnavailable"));
          try {
            return finder.findAll();
          } finally {
            finder.dispose();
          }
        },
        reveal: (match) => handle.revealRange(match, { select: false }),
        // Replacement remains in the native sheet dialog, never the navigation panel.
        replace: () => {
          throw Error(t("doc.findNativeReplace"));
        },
        replaceAll: () => {
          throw Error(t("doc.findNativeReplace"));
        },
      },
    }),
    [handle, t],
  );
  const cancelPending = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelPending.current?.(), [handle, canEdit]);
  const open = async (command: string) => {
    cancelPending.current?.();
    const runtime = handle.getRuntime();
    if (!runtime) throw Error(t("doc.findUnavailable"));
    // Sheet exposes a subset of the installed Univer facade. The grid renders
    // before the find provider registers in onSteady. Earlier commands report
    // success but show no dialog.
    const api = runtime.univerAPI as typeof runtime.univerAPI & {
      getCurrentLifecycleStage(): number;
      Enum: { LifecycleStages: { Steady: number } };
    };
    const ready = () => api.getCurrentLifecycleStage() >= api.Enum.LifecycleStages.Steady;
    if (!ready()) {
      const requested = await new Promise<boolean>(resolve => {
        const finish = (open: boolean) => {
          subscription.dispose();
          window.removeEventListener("pointerdown", cancel, true);
          window.removeEventListener("keydown", cancel, true);
          window.removeEventListener("blur", cancel);
          cancelPending.current = null;
          resolve(open);
        };
        const cancel = () => finish(false);
        const subscription = api.addEvent("LifeCycleChanged", () => {
          if (ready()) finish(true);
        });
        cancelPending.current = cancel;
        window.addEventListener("pointerdown", cancel, true);
        window.addEventListener("keydown", cancel, true);
        window.addEventListener("blur", cancel);
      });
      if (!requested || handle.getRuntime()?.univerAPI !== api) return;
    }
    if ((await api.executeCommand(command)) === false)
      throw Error(t("doc.findUnavailable"));
  };
  return (
    <ModelFind
      documentId={documentId}
      handle={find}
      revision={revision}
      canEdit={false}
      openNative={() => open("ui.operation.open-find-dialog")}
      openReplace={() =>
        open(
          canEdit
            ? "ui.operation.open-replace-dialog"
            : "ui.operation.open-find-dialog",
        )
      }
    />
  );
}
