import { FolderInput } from "lucide-react";
import { roleRank, type Resource } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";

export function MoveDocumentAction({
  resource,
  move,
  role,
}: {
  resource: Resource;
  move(resource: Resource): void;
  role?: "menuitem";
}) {
  const { t } = useI18n();
  if (
    resource.library_id
      ? roleRank(resource.role) < 4
      : resource.role !== "owner"
  )
    return null;
  return (
    <button type="button" role={role} onClick={() => move(resource)}>
      <FolderInput size={16} />
      {t("doc.move")}
    </button>
  );
}
