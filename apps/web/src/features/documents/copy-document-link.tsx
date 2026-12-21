import { Link2 } from "lucide-react";
import { writeClipboardText } from "@web/shared/clipboard.js";
import { notifyFeedback } from "@web/shared/components/feedback.js";
import { publicWorkspaceUrl } from "@web/shared/desktop-context.js";
import { useI18n } from "@web/shared/i18n.js";

export function CopyDocumentLink({
  documentId,
  iconSize = 16,
  role,
  closeMenu,
}: {
  documentId: string;
  iconSize?: number;
  role?: "menuitem";
  closeMenu?: () => void;
}) {
  const { t } = useI18n();
  async function copy() {
    closeMenu?.();
    try {
      await writeClipboardText(publicWorkspaceUrl(`#/r/${documentId}`));
      notifyFeedback(t("sharingUi.copied"), "success");
    } catch {
      notifyFeedback(t("fileManager.copyFailed"), "error");
    }
  }
  return (
    <button type="button" role={role} onClick={copy}>
      <Link2 size={iconSize} />
      {t("sharingUi.copyLink")}
    </button>
  );
}
