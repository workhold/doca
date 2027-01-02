import { NavigationArea } from "@web/plugins/navigation.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Tooltip } from "antd";
import { Globe, House, LogOut, WifiOff } from "lucide-react";
import type { Me, User } from "@web/shared/api.js";
import { Avatar } from "@web/features/account/profile.js";
import { useI18n } from "@web/shared/i18n.js";
export function AccountMenu({
  user,
  me,
  logout,
  onError,
  refresh,
  showWorkspaceLink = false,
  children,
}: {
  user: User;
  me: Me | null;
  logout: () => void;
  onError: (message: string) => void;
  refresh: () => Promise<void>;
  showWorkspaceLink?: boolean;
  /** Entries of the header that this menu hosts instead, shown before signing out. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const root = useRef<HTMLDetailsElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const close = () => {
    setMenuOpen(false);
    if (root.current) root.current.open = false;
  };
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !root.current?.contains(e.target))
        close();
    };
    // Capture runs before an inner menu's own handler, which is still open at that
    // point: that Escape belongs to the inner menu, this one closes around it.
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && root.current?.open) {
        if (root.current.querySelector("details[open]")) return;
        close();
        root.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("hashchange", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("hashchange", close);
    };
  }, []);
  const displayName = user.display_name || user.public_id || user.id;
  return (
    <details
      className="account-menu"
      ref={root}
      onToggle={(e) => {
        const open = e.currentTarget.open;
        setMenuOpen(open);
        if (open) void refresh().catch((e) => onError(e.message));
      }}
    >
      <Tooltip
        title={t("account.menu")}
        placement="bottom"
        mouseEnterDelay={0.3}
        open={menuOpen ? false : undefined}
      >
        <summary aria-label={t("account.menu")} aria-expanded={menuOpen}>
          <Avatar
            name={displayName}
            avatar={me?.preferences.avatar}
            assetId={me?.preferences.avatar_asset_id}
            sourceUrl={me?.avatarUrl}
          />
        </summary>
      </Tooltip>
      <div className="account-menu-panel">
        <div className="account-menu-profile">
          <Avatar
            name={displayName}
            avatar={me?.preferences.avatar}
            assetId={me?.preferences.avatar_asset_id}
            sourceUrl={me?.avatarUrl}
          />
          <strong className="account-menu-nickname">{displayName}</strong>
        </div>
        <nav aria-label={t("account.menuNav")}>
          <NavigationArea
            slot="web.user"
            afterEntry={{
              id: "doca.mcp",
              node: (
                <a
                  href="#/browser-assistant"
                  onClick={close}
                  data-entry-id="doca.browser-assistant"
                >
                  <Globe size={16} />
                  <span>{t("clipper.title")}</span>
                </a>
              ),
            }}
          />
          {showWorkspaceLink && (
            <a href="#/home" onClick={close}>
              <House size={16} />
              {t("account.workspace")}
            </a>
          )}
          <a href="#/offline" onClick={close}>
            <WifiOff size={16} aria-hidden="true" />
            {t("offline.title")}
          </a>
          {children}
          <button
            type="button"
            onClick={() => {
              close();
              logout();
            }}
          >
            <LogOut size={16} />
            {t("account.signOut")}
          </button>
        </nav>
      </div>
    </details>
  );
}
