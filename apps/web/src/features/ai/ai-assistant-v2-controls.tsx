import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  Pin,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";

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
  onNewSession?: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onSearch?: () => void;
  pinnedSessionIds?: readonly string[] | ReadonlySet<string>;
  onTogglePin?: (sessionId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  showSearch?: boolean;
  emptyLabel?: string;
  title?: string;
  labels?: {
    close?: string;
    search?: string;
    awaitingApproval?: string;
    previous?: string;
    next?: string;
    newSession?: string;
    pinned?: string;
    recent?: string;
    pin?: string;
    unpin?: string;
    delete?: string;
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
  onNewSession,
  onPrevious,
  onNext,
  onSearch,
  pinnedSessionIds = [],
  onTogglePin,
  onDeleteSession,
  showSearch = false,
  emptyLabel = "没有匹配的对话",
  title = "最近对话",
  labels,
  children,
}: AssistantHistoryPopoverProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(showSearch);
  const pinned = useMemo(
    () => new Set(pinnedSessionIds ?? []),
    [pinnedSessionIds],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return needle
      ? sessions.filter((item) =>
          item.title.toLocaleLowerCase().includes(needle),
        )
      : [...sessions];
  }, [query, sessions]);
  const pinnedSessions = filtered.filter((item) => pinned.has(item.id));
  const recentSessions = filtered.filter((item) => !pinned.has(item.id));

  useEffect(() => {
    if (open && searchOpen) inputRef.current?.focus();
  }, [open, searchOpen]);

  if (!open) return null;
  return (
    <div className="ai-v2-history-popover ai-v2-nav-card" role="dialog" aria-label={title}>
      <div className="ai-v2-popover-head ai-v2-nav-card-head">
        <strong>{title}</strong>
        <div className="ai-v2-nav-card-actions">
          <button
            type="button"
            className="ai-v2-icon-button"
            onClick={onPrevious}
            disabled={!onPrevious}
            aria-label={labels?.previous ?? "上一个会话"}
            title={labels?.previous ?? "上一个会话"}
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ai-v2-icon-button"
            onClick={onNext}
            disabled={!onNext}
            aria-label={labels?.next ?? "下一个会话"}
            title={labels?.next ?? "下一个会话"}
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="ai-v2-icon-button"
            onClick={() => {
              if (onSearch) onSearch();
              else setSearchOpen((current) => !current);
            }}
            aria-label={labels?.search ?? "搜索历史对话"}
            title={labels?.search ?? "搜索历史对话"}
            aria-pressed={searchOpen}
          >
            <Search size={15} aria-hidden="true" />
          </button>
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
      </div>
      {onNewSession && (
        <button type="button" className="ai-v2-nav-card-new" onClick={onNewSession}>
          <Plus size={15} aria-hidden="true" />
          <span>{labels?.newSession ?? "新对话"}</span>
        </button>
      )}
      {searchOpen && !onSearch && (
        <label className="ai-v2-history-search ai-v2-history-search-compact">
          <Search size={14} aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            placeholder={labels?.search ?? "搜索历史对话"}
            aria-label={labels?.search ?? "搜索历史对话"}
          />
        </label>
      )}
      <div className="ai-v2-history-list" role="list">
        {filtered.length ? (
          <>
            {pinnedSessions.length > 0 && (
              <div className="ai-v2-history-group" data-group="pinned">
                <span className="ai-v2-history-group-label">{labels?.pinned ?? "置顶"}</span>
                {pinnedSessions.map((item) => (
                  <HistoryRow
                    key={item.id}
                    item={item}
                    active={item.id === activeSessionId}
                    labels={labels}
                    onSelect={onSelect}
                    onTogglePin={onTogglePin}
                    onDeleteSession={onDeleteSession}
                  />
                ))}
              </div>
            )}
            <div className="ai-v2-history-group" data-group="recent">
              <span className="ai-v2-history-group-label">{labels?.recent ?? "最近"}</span>
              {recentSessions.map((item) => (
                <HistoryRow
                  key={item.id}
                  item={item}
                  active={item.id === activeSessionId}
                  labels={labels}
                  onSelect={onSelect}
                  onTogglePin={onTogglePin}
                  onDeleteSession={onDeleteSession}
                />
              ))}
            </div>
          </>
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

function HistoryRow({
  item,
  active,
  labels,
  onSelect,
  onTogglePin,
  onDeleteSession,
}: {
  item: AssistantHistoryItem;
  active: boolean;
  labels?: AssistantHistoryPopoverProps["labels"];
  onSelect: (sessionId: string) => void;
  onTogglePin?: (sessionId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
}) {
  return (
    <div className={`ai-v2-history-item${active ? " is-active" : ""}`} role="listitem">
      <button
        type="button"
        className="ai-v2-history-item-main"
        aria-current={active ? "true" : undefined}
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
      {(onTogglePin || onDeleteSession) && (
        <span className="ai-v2-history-item-actions">
          {onTogglePin && (
            <button
              type="button"
              className="ai-v2-icon-button"
              aria-label={labels?.pin ?? "置顶"}
              title={labels?.pin ?? "置顶"}
              onClick={(event) => {
                event.stopPropagation();
                onTogglePin(item.id);
              }}
            >
              <Pin size={13} aria-hidden="true" />
            </button>
          )}
          {onDeleteSession && (
            <button
              type="button"
              className="ai-v2-icon-button"
              aria-label={labels?.delete ?? "删除"}
              title={labels?.delete ?? "删除"}
              onClick={(event) => {
                event.stopPropagation();
                onDeleteSession(item.id);
              }}
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          )}
        </span>
      )}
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
  leading?: ReactNode;
  labels?: { current?: string; remove?: (name: string) => string };
};

/** Skill chips are input metadata. They never submit a prompt by themselves. */
export function AssistantSkillTags({
  skills,
  onRemove,
  onKeyDown,
  emptyFallback,
  leading,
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
      {leading}
      {skills.map((skill) => (
        <span className="ai-v2-skill-tag" role="listitem" key={skill.id}>
          <span aria-hidden="true">✦</span>
          <span className="ai-v2-skill-name" title={skill.label}>
            {skill.label}
          </span>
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
