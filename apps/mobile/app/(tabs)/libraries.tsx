import { ResourceList } from "../../src/resource-list";
import { useI18n } from "../../src/locale";

export default function Libraries() {
  const { t } = useI18n();
  return (
    <ResourceList
      params={{ scope: "libraries", kind: "library", sort: "updated_at", order: "desc" }}
      empty={t("mobile.libraries.empty")}
    />
  );
}
