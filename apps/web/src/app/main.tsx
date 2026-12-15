import "../shared/browser-crypto.js";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ConfigProvider, theme as antTheme } from "antd";
import { antdLocale } from "@web/shared/antd-locale.js";
import { AccountLogin } from "@web/features/auth/account-login.js";
import { rememberedShareToken, takeLoginDocument } from "@web/features/auth/login-return.js";
import { MobileTicketRedeem, mobileTicketHash } from "@web/features/mobile/ticket-redeem.js";
import { loadBootstrap } from "@web/shared/bootstrap.js";
import { isDesktopWorkspaceTab } from "@web/shared/desktop-tab-visibility.js";
import {
  invalidateStartupIdentity,
  readStartupAccount,
  startupSessionKey,
} from "@web/shared/document-startup-cache.js";
import { FeedbackViewport } from "@web/shared/components/feedback.js";
import { LocaleProvider, useI18n } from "@web/shared/i18n.js";
import { useAppearance } from "@web/shared/appearance.js";
import { navigateToDefaultHome } from "@web/shared/navigation-layout.js";
import { canDownloadOfflineShell, downloadOfflineShell } from "@web/shared/offline-shell.js";
import { pdfPreviewCompatibilityMode } from "@web/shared/pdf-preview-compatibility.js";
import { WorkspaceRecovery, WorkspaceRecoveryBoundary } from "./workspace-recovery.js";
import "@web/styles/globals.css";
import "@web/styles/theme.css";
import "@web/styles/platform-polish.css";

// A lazy PDF module can install these APIs in the page, while its Worker has separate globals.
pdfPreviewCompatibilityMode();

const loadWorkspace = () => import("./app.js");

function isHome() {
  return !location.hash || location.hash === "#/home";
}

function Entry() {
  const { t, reloadLocale } = useI18n();
  const [openWorkspace, setOpenWorkspace] = useState(() => !isHome() || !!readStartupAccount());
  const [ticketHash, setTicketHash] = useState(mobileTicketHash);
  const [Workspace, setWorkspace] = useState<typeof import("./app.js").App>();
  const [workspaceError, setWorkspaceError] = useState(false);
  const [bootstrap, setBootstrap] = useState<Awaited<ReturnType<typeof loadBootstrap>>>();
  useEffect(() => {
    const onHashChange = () => setTicketHash(mobileTicketHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  const openMobileTarget = useCallback((target: string) => {
    history.replaceState(history.state, "", `${location.pathname}${location.search}#${target}`);
    setOpenWorkspace(true);
    setTicketHash(null);
  }, []);
  useEffect(() => {
    if (openWorkspace || ticketHash) return;
    let active = true;
    const openSpecialRoute = () => { if (!isHome()) setOpenWorkspace(true); };
    const sessionChanged = (event: StorageEvent) => {
      if (event.key !== startupSessionKey || !readStartupAccount()) return;
      invalidateStartupIdentity();
      setOpenWorkspace(true);
    };
    window.addEventListener("hashchange", openSpecialRoute);
    window.addEventListener("storage", sessionChanged);
    void loadBootstrap().then((value) => {
      if (!active) return;
      if (value.user || !isHome()) {
        setOpenWorkspace(true);
      } else {
        takeLoginDocument();
        setBootstrap(value);
        void reloadLocale(value.defaultLocale, false);
      }
    }).catch(() => {
      // The workspace already handles offline state and bootstrap retries.
      if (active) setOpenWorkspace(true);
    });
    return () => {
      active = false;
      window.removeEventListener("hashchange", openSpecialRoute);
      window.removeEventListener("storage", sessionChanged);
    };
  }, [openWorkspace, reloadLocale, ticketHash]);
  useEffect(() => {
    if (!openWorkspace && bootstrap?.siteName)
      document.title = t("app.documentTitle", { site: bootstrap.siteName });
  }, [bootstrap?.siteName, t, openWorkspace]);

  useEffect(() => {
    if (!openWorkspace || ticketHash || Workspace) return;
    let active = true;
    void loadWorkspace().then(({ App }) => {
      if (active) setWorkspace(() => App);
    }).catch((error) => {
      console.error("Workspace could not load", error);
      if (active) setWorkspaceError(true);
    });
    return () => { active = false; };
  }, [openWorkspace, ticketHash, Workspace]);

  if (ticketHash) return <MobileTicketRedeem
    key={ticketHash}
    hash={ticketHash}
    workspace={ticketHash.startsWith("#/m/workspace-auth")}
    onRedeemed={openMobileTarget}
  />;
  if (Workspace) return <Workspace />;
  if (workspaceError) return <WorkspaceRecovery message="shell.offline" />;
  if (openWorkspace || !bootstrap)
    return <main className="auth" role="status">{t("shell.connecting")}</main>;
  return (
    <AccountLogin
      bootstrap={bootstrap}
      siteLogoUrl={bootstrap.siteLogoUrl}
      logged={async () => {
        const current = await loadBootstrap(true);
        if (!current.user) {
          setBootstrap(current);
          return;
        }
        void loadWorkspace().catch(() => {});
        const token = rememberedShareToken();
        const documentLocation = takeLoginDocument();
        if (token) location.hash = "/s/" + token;
        else if (documentLocation) location.hash = documentLocation;
        else await navigateToDefaultHome().catch(() => { location.hash = "/home"; });
        setOpenWorkspace(true);
      }}
    />
  );
}

// Let the workspace handle connection checks and its local offline entry for a known account.
if (!mobileTicketHash()) {
  if (isDesktopWorkspaceTab() || readStartupAccount())
    void loadWorkspace().catch(() => {});
  if (!isHome()) void loadBootstrap().catch(() => {});
}

if (canDownloadOfflineShell()) {
  const standalone = matchMedia("(display-mode: standalone)");
  const prepare = () => {
    if (standalone.matches && navigator.onLine)
      void downloadOfflineShell().catch(() => {});
  };
  standalone.addEventListener("change", prepare);
  prepare();
}

function LocalizedEntry() {
  const { locale } = useI18n();
  const appearance = useAppearance();
  return (
    <ConfigProvider locale={antdLocale(locale)} theme={appearance === "dark" ? darkTheme : lightTheme}>
      <Entry />
      <FeedbackViewport />
    </ConfigProvider>
  );
}

// Keep Ant Design's theme provider mounted when the appearance changes.
const lightTheme = {};
const darkTheme = {
  algorithm: antTheme.darkAlgorithm,
  token: {
    colorBgBase: "#121314",
    colorTextBase: "#f0f1f3",
    colorTextSecondary: "#c2c7d1",
    colorTextTertiary: "#a3aab7",
    colorTextPlaceholder: "#a3aab7",
    colorPrimary: "#8ca5ff",
  },
  components: { Button: { primaryColor: "#101632" } },
};

createRoot(document.getElementById("root")!).render(
  <LocaleProvider>
    <WorkspaceRecoveryBoundary>
      <LocalizedEntry />
    </WorkspaceRecoveryBoundary>
  </LocaleProvider>,
);
