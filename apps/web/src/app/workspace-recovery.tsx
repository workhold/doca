import { Component, type ReactNode } from "react";
import { useI18n } from "@web/shared/i18n.js";

export function WorkspaceRecovery({
  message = "common.failed",
}: {
  message?: "common.failed" | "shell.offline";
}) {
  const { t } = useI18n();
  return (
    <main className="auth">
      <div className="auth-card" role="alert">
        <h1>{t(message)}</h1>
        <button type="button" className="primary" onClick={() => location.reload()}>
          {t("shell.retry")}
        </button>
        <button type="button" className="text-button" onClick={() => {
          history.replaceState(history.state, "", "#/home");
          location.reload();
        }}>
          {t("shell.homeLink")}
        </button>
      </div>
    </main>
  );
}

export class WorkspaceRecoveryBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <WorkspaceRecovery /> : this.props.children;
  }
}
