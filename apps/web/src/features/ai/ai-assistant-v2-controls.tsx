import {
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Search, Trash2, X } from "lucide-react";

export type AssistantHistoryItem = {
  id: string;
  title: string;
  updatedAt?: string | null;
  status?: "running" | "awaiting_approval" | "failed" | "idle";
};

export type AssistantHistoryPopoverProps = {
  open: boolean;
  sessions: readonly AssistantHistoryItem[];
  activeSessionId?: string | null;
  query: string;
  onQueryChange: (query: string) => void;
  onSelect: (sessionId: string) => void;
  onClose?: () => void;
  emptyLabel?: string;
  title?: string;
  labels?: {
    close?: string;
    search?: string;
    awaitingApproval?: string;
  };
  children?: ReactNode;
};

/**
 * The history surface is intentionally a controlled panel. Session loading,
 * navigation and persistence stay in the host chat state machine.
 */
export function AssistantHistoryPopover({
  open,
  sessions,
  activeSessionId,
  query,
  onQueryChange,
  onSelect,
  onClose,
  emptyLabel = "没有匹配的对话",
  title = "最近对话",
  labels,
  children,
}: AssistantHistoryPopoverProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return needle
      ? sessions.filter((item) =>
          item.title.toLocaleLowerCase().includes(needle),
        )
      : [...sessions];
  }, [query, sessions]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!open) return null;
  return (
    <div className="ai-v2-history-popover" role="dialog" aria-label={title}>
      <div className="ai-v2-popover-head">
        <strong>{title}</strong>
        {onClose && (
          <button
            type="button"
            className="ai-v2-icon-button"
            onClick={onClose}
            aria-label={labels?.close ?? "关闭"}
          >
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      <label className="ai-v2-history-search">
        <Search size={15} aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={labels?.search ?? "搜索历史对话"}
          aria-label={labels?.search ?? "搜索历史对话"}
        />
      </label>
      <div className="ai-v2-history-list" role="list">
        {filtered.length ? (
          filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              role="listitem"
              className={`ai-v2-history-item${item.id === activeSessionId ? " is-active" : ""}`}
              aria-current={item.id === activeSessionId ? "true" : undefined}
              onClick={() => onSelect(item.id)}
            >
              <span className="ai-v2-history-item-title">{item.title}</span>
              {item.status === "awaiting_approval" && (
                <span
                  className="ai-v2-history-item-badge"
                  aria-label={labels?.awaitingApproval ?? "等待审批"}
                >
                  •
                </span>
              )}
            </button>
          ))
        ) : (
          <span className="ai-v2-empty" role="status">
            {emptyLabel}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

export type AssistantDrawerTab = "files" | "resources" | "questions";
export type AssistantDrawerItem = {
  id: string;
  label: string;
  detail?: string;
};

export type AssistantSessionDrawerProps = {
  open: boolean;
  tab: AssistantDrawerTab;
  files: readonly AssistantDrawerItem[];
  resources: readonly AssistantDrawerItem[];
  questions: readonly AssistantDrawerItem[];
  onTabChange: (tab: AssistantDrawerTab) => void;
  onClose: () => void;
  onSelectItem?: (tab: AssistantDrawerTab, id: string) => void;
  onDelete?: () => void;
  labels?: Partial<Record<AssistantDrawerTab, string>> & {
    close?: string;
    delete?: string;
    empty?: string;
  };
};

/** A session utility drawer with no knowledge of API or navigation details. */
export function AssistantSessionDrawer({
  open,
  tab,
  files,
  resources,
  questions,
  onTabChange,
  onClose,
  onSelectItem,
  onDelete,
  labels,
}: AssistantSessionDrawerProps) {
  if (!open) return null;
  const tabLabels = {
    files: labels?.files ?? "会话文件",
    resources: labels?.resources ?? "已操作资源",
    questions: labels?.questions ?? "提问目录",
  } as const;
  const items =
    tab === "files" ? files : tab === "resources" ? resources : questions;

  return (
    <aside className="ai-v2-session-drawer" aria-label={tabLabels[tab]}>
      <header className="ai-v2-drawer-header">
        <div className="ai-v2-drawer-tabs" role="tablist">
          {(Object.keys(tabLabels) as AssistantDrawerTab[]).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === tab}
              className={id === tab ? "is-active" : undefined}
              onClick={() => onTabChange(id)}
            >
              {tabLabels[id]}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ai-v2-icon-button"
          onClick={onClose}
          aria-label={labels?.close ?? "关闭面板"}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      <div className="ai-v2-drawer-body" role="tabpanel">
        {items.length ? (
          items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="ai-v2-drawer-item"
              onClick={() => onSelectItem?.(tab, item.id)}
            >
              <span>{item.label}</span>
              {item.detail && <small>{item.detail}</small>}
            </button>
          ))
        ) : (
          <p className="ai-v2-empty">{labels?.empty ?? "暂无内容"}</p>
        )}
      </div>
      {onDelete && (
        <footer className="ai-v2-drawer-footer">
          <button
            type="button"
            className="ai-v2-danger-button"
            onClick={onDelete}
          >
            <Trash2 size={14} aria-hidden="true" />
            {labels?.delete ?? "删除当前对话"}
          </button>
        </footer>
      )}
    </aside>
  );
}

export type AssistantSkillTag = { id: string; label: string };

export type AssistantSkillTagsProps = {
  skills: readonly AssistantSkillTag[];
  onRemove: (skillId: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  emptyFallback?: ReactNode;
  labels?: { current?: string; remove?: (name: string) => string };
};

/** Skill chips are input metadata. They never submit a prompt by themselves. */
export function AssistantSkillTags({
  skills,
  onRemove,
  onKeyDown,
  emptyFallback,
  labels,
}: AssistantSkillTagsProps) {
  return (
    <div
      className="ai-v2-skill-tags"
      role="list"
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label={labels?.current ?? "当前技能"}
    >
      {skills.map((skill) => (
        <span className="ai-v2-skill-tag" role="listitem" key={skill.id}>
          <span aria-hidden="true">✦</span>
          <span>{skill.label}</span>
          <button
            type="button"
            onClick={() => onRemove(skill.id)}
            aria-label={
              labels?.remove?.(skill.label) ?? `移除技能 ${skill.label}`
            }
          >
            ×
          </button>
        </span>
      ))}
      {!skills.length && emptyFallback}
    </div>
  );
}

export type AssistantReasoningProtocol =
  "openai" | "anthropic" | "google" | "other";
export type AssistantReasoningLevel =
  "off" | "low" | "medium" | "high" | "xhigh";
export type AssistantReasoningOption = {
  value: AssistantReasoningLevel;
  label: string;
  description?: string;
};

export function reasoningOptionsForProtocol(
  protocol: AssistantReasoningProtocol,
): readonly AssistantReasoningOption[] {
  switch (protocol) {
    case "openai":
      return (["low", "medium", "high", "xhigh"] as const).map((value) => ({
        value,
        label: value,
      }));
    case "anthropic":
      return (["off", "low", "medium", "high"] as const).map((value) => ({
        value,
        label: value,
      }));
    case "google":
      return (["low", "medium", "high"] as const).map((value) => ({
        value,
        label: value,
      }));
    default:
      return [];
  }
}

export type AssistantReasoningPickerProps = {
  protocol: AssistantReasoningProtocol;
  modelName: string;
  value: AssistantReasoningLevel;
  onChange: (value: AssistantReasoningLevel) => void;
  labels?: {
    title?: string;
    unsupported?: string;
    back?: string;
  };
};

/** Protocol-aware reasoning choices. Transport serialization remains host-owned. */
export function AssistantReasoningPicker({
  protocol,
  modelName,
  value,
  onChange,
  labels,
}: AssistantReasoningPickerProps) {
  const options = reasoningOptionsForProtocol(protocol);
  const selectedIndex = Math.max(
    0,
    options.findIndex((item) => item.value === value),
  );
  const select = (index: number) => {
    const item = options[Math.min(options.length - 1, Math.max(0, index))];
    if (item) onChange(item.value);
  };

  if (!options.length)
    return (
      <p className="ai-v2-reasoning-unsupported">
        {labels?.unsupported ?? "当前模型不支持思考深度调节"}
      </p>
    );
  return (
    <section
      className="ai-v2-reasoning-picker"
      aria-label={labels?.title ?? "思考深度"}
    >
      <header>
        <strong>{labels?.title ?? "思考深度"}</strong>
        <span>{modelName}</span>
      </header>
      <div
        className="ai-v2-reasoning-slider"
        role="slider"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={options.length - 1}
        aria-valuenow={selectedIndex}
        aria-valuetext={options[selectedIndex]?.label}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
            event.preventDefault();
            select(selectedIndex - 1);
          }
          if (event.key === "ArrowRight" || event.key === "ArrowUp") {
            event.preventDefault();
            select(selectedIndex + 1);
          }
        }}
      >
        {options.map((item, index) => (
          <button
            key={item.value}
            type="button"
            className={index === selectedIndex ? "is-active" : undefined}
            aria-pressed={index === selectedIndex}
            onClick={() => select(index)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </section>
  );
}
