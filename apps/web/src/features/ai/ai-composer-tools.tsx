import { Button, Popover, Switch } from "antd";
import { BookOpen, Globe, MoreHorizontal, Plus, Sparkles } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Resource } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import { useAIChatRuntime } from "./ai-runtime.js";
import { composerSkillLimit } from "./ai-session-scope.js";

type Popup = "attach" | "reference" | "more";

export function AIComposerTools({
  busy,
  onUpload,
  onReference,
  webSearchAvailable,
  webSearch,
  onWebSearchChange,
  skills,
  selectedIds,
  onSkillChange,
}: {
  busy: boolean;
  onUpload: () => void;
  onReference: (resource: Resource) => void;
  webSearchAvailable: boolean;
  webSearch: boolean;
  onWebSearchChange: (value: boolean) => void;
  skills: readonly { id: string; name: string }[];
  selectedIds: readonly string[];
  onSkillChange: (id: string, checked: boolean) => void;
}) {
  const { t } = useI18n();
  const { workspaceActions, workspace } = useAIChatRuntime();
  const SearchPanel = workspace?.SearchPanel;
  const [popup, setPopup] = useState<Popup | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const searchId = useId();
  const adding = popup === "attach" || popup === "reference";

  useEffect(() => {
    if (!popup) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      setPopup(null);
      (popup === "more" ? more : add).current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [popup]);

  return (
    <div className="ai-v2-composer-left">
      {workspaceActions && (
        <Popover
          trigger="click"
          destroyOnHidden
          open={adding}
          onOpenChange={(open) =>
            setPopup((current) =>
              open ? "attach" : current === "more" ? current : null,
            )
          }
          placement={popup === "reference" ? "top" : "topLeft"}
          {...(popup === "reference" && {
            arrow: false,
            align: { offset: [0, 0] as [number, number] },
            styles: { root: { padding: 8 } },
            classNames: { root: "ai-v2-reference-picker" },
          })}
          content={
            popup === "reference" && SearchPanel ? (
              <SearchPanel
                compact
                select={(resource) => {
                  setPopup(null);
                  onReference(resource);
                }}
              />
            ) : (
              <div className="ai-v2-tool-menu" role="menu">
                <Button
                  type="text"
                  role="menuitem"
                  className="ai-v2-tool-menu-item"
                  disabled={busy}
                  onClick={() => {
                    setPopup(null);
                    onUpload();
                  }}
                >
                  <Plus size={16} />
                  {t("chat.upload")}
                </Button>
                {SearchPanel && (
                  <Button
                    type="text"
                    role="menuitem"
                    className="ai-v2-tool-menu-item"
                    onClick={() => setPopup("reference")}
                  >
                    <BookOpen size={16} />
                    {t("chat.reference")}
                  </Button>
                )}
              </div>
            )
          }
        >
          <Button
            ref={add}
            type="text"
            className="ai-v2-tool-menu-trigger"
            title={
              SearchPanel
                ? `${t("chat.upload")} · ${t("chat.reference")}`
                : t("chat.upload")
            }
            aria-label={t("chat.upload")}
            aria-expanded={adding}
          >
            <Plus size={20} />
          </Button>
        </Popover>
      )}
      <Popover
        trigger="click"
        placement="topLeft"
        destroyOnHidden
        open={popup === "more"}
        onOpenChange={(open) =>
          setPopup((current) =>
            open ? "more" : current === "more" ? null : current,
          )
        }
        content={
          <div className="ai-v2-tools-menu">
            <div className="ai-v2-web-search">
              <label htmlFor={searchId}>
                <Globe size={16} aria-hidden="true" />
                {t("chat.webSearch")}
              </label>
              <Switch
                id={searchId}
                size="small"
                aria-label={t("chat.webSearch")}
                aria-describedby={searchId + "-help"}
                disabled={!webSearchAvailable}
                checked={webSearchAvailable && webSearch}
                onChange={onWebSearchChange}
              />
            </div>
            <div id={searchId + "-help"} className="ai-v2-tool-menu-empty">
              {t(webSearchAvailable ? "chat.webHelp" : "chat.webUnavailable")}
            </div>
            {workspaceActions && (
              <div
                role="group"
                aria-label={t("chat.skills")}
                className="ai-v2-tools-skills"
              >
                <div className="ai-v2-tool-menu-heading">
                  <Sparkles size={15} aria-hidden="true" />
                  {t("chat.skills")}
                  {skills.length > composerSkillLimit && (
                    <span>
                      {selectedIds.length} / {composerSkillLimit}
                    </span>
                  )}
                </div>
                {!skills.length && (
                  <div className="ai-v2-tool-menu-empty">
                    {t("chat.noSkills")}
                  </div>
                )}
                <div className="ai-v2-tool-options">
                  {skills.map((skill) => (
                    <label className="ai-v2-tool-check" key={skill.id}>
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(skill.id)}
                        disabled={
                          selectedIds.length >= composerSkillLimit &&
                          !selectedIds.includes(skill.id)
                        }
                        onChange={(event) =>
                          onSkillChange(skill.id, event.target.checked)
                        }
                      />
                      <span>{skill.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        }
      >
        <Button
          ref={more}
          type="text"
          className="ai-v2-tool-menu-trigger ai-v2-tools-more"
          title={t("chat.toolsMore")}
          aria-label={t("chat.toolsMore")}
          aria-expanded={popup === "more"}
        >
          <MoreHorizontal size={18} />
        </Button>
      </Popover>
    </div>
  );
}
