import { useEffect, useState } from "react";
import { mobileWorkspacePath } from "@core/modules/mobile/workspace-path.js";
import { useI18n } from "@web/shared/i18n.js";

const documentPath = /^\/m\/r\/[a-f0-9-]{36}$/;

export function mobileTicketHash() {
  return /^#\/m\/(?:workspace-auth|auth)(?:\?|$)/.test(location.hash) ? location.hash : null;
}

export function MobileTicketRedeem({ hash, workspace, onRedeemed }: {
  hash: string;
  workspace: boolean;
  onRedeemed: (target: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const { t } = useI18n();
  useEffect(() => {
    const params = new URLSearchParams(hash.slice(hash.indexOf("?") + 1));
    const ticket = params.get("ticket") ?? "";
    const to = params.get("to") ?? "";
    const find = params.get("find")?.trim();
    const plugin = !workspace && /^\/m\/plugins\/[a-z][a-z0-9.-]*\/[a-zA-Z0-9/_-]*$/.test(to);
    const document = !workspace && documentPath.test(to);
    const target = workspace ? mobileWorkspacePath(to) :
      document && find ? `${to}?${new URLSearchParams({ find })}` : document || plugin ? to : null;
    if (!/^[a-f0-9]{64}$/.test(ticket) || !target) {
      setError("");
      return;
    }
    let active = true;
    void fetch(plugin ? "/api/v1/plugins-mobile/redeem" : "/api/v1/auth/webview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket }),
    })
      .then(async (response) => {
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.message ?? "");
        }
        if (active && location.hash === hash) onRedeemed(target);
      })
      .catch((reason) => {
        if (active) setError(reason instanceof Error ? reason.message : "");
      });
    return () => {
      active = false;
    };
  }, [hash, workspace, onRedeemed]);
  return (
    <main className="auth">
      <section className="auth-card">
        <h1>{t(workspace ? "mobile.webWorkspace" : "mobile.screen.document")}</h1>
        <p role={error === null ? "status" : "alert"}>{error === null ? t("shell.connecting") : error || t("navigation.openFailed")}</p>
      </section>
    </main>
  );
}

export function postMobileEditor(message: { type: string; title?: string; format?: string }) {
  const bridge = (window as Window & { ReactNativeWebView?: { postMessage: (value: string) => void } }).ReactNativeWebView;
  bridge?.postMessage(JSON.stringify(message));
}
