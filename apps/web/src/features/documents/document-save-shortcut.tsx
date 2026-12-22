import { useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import { composingKey } from "@web/features/search/composition.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { useI18n } from "@web/shared/i18n.js";

/** Commit editor drafts only. The existing document session owns persistence and ACKs. */
export function DocumentSaveShortcut({
  editable,
  blocked,
  status,
  commit,
}: {
  editable: boolean;
  blocked: boolean;
  status: string;
  commit?: () => void | Promise<boolean>;
}) {
  const { t } = useI18n();
  const [notice, setNotice] = useState<{ failed: boolean } | null>(null);
  const save = useEffectEvent(async () => {
    setNotice(null);
    try {
      const result = editable && !blocked ? await commit?.() : undefined;
      setNotice({ failed: result === false });
    } catch {
      setNotice({ failed: true });
    }
  });

  useLayoutEffect(() => {
    let busy = false;
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented || composingKey(event) ||
        event.ctrlKey === event.metaKey || event.altKey || event.shiftKey ||
        event.key.toLowerCase() !== "s"
      ) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || busy) return;
      busy = true;
      void save().finally(() => { busy = false; });
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  if (notice.failed || blocked)
    return <Feedback message={t("editor.sync.incomplete")} tone="error" />;
  return <Feedback message={editable ? status : t("doc.mode.read")} />;
}
