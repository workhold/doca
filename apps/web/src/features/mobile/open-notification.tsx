import { useEffect } from "react";
import { useI18n } from "@web/shared/i18n.js";

export function OpenNotification({ id }: { id: string }) {
  const { t } = useI18n();
  useEffect(() => {
    location.replace(`/api/v1/notifications/${encodeURIComponent(id)}/open`);
  }, [id]);
  return <main className="auth" role="status">{t("shell.connecting")}</main>;
}
