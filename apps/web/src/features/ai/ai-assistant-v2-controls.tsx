import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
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

export type AssistantReasoningModelOption = {
  id: string;
  name: string;
  protocol?: AssistantReasoningProtocol;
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
  models?: readonly AssistantReasoningModelOption[];
  onModelChange?: (modelId: string) => void;
  active?: boolean;
  labels?: {
    title?: string;
    unsupported?: string;
    back?: string;
    modelList?: string;
    modelBack?: string;
    field?: string;
  };
};

export function reasoningProtocolField(protocol: AssistantReasoningProtocol) {
  switch (protocol) {
    case "openai":
      return "reasoning.effort";
    case "anthropic":
      return "thinking.budget_tokens";
    case "google":
      return "thinkingLevel";
    default:
      return "";
  }
}

function reasoningProtocolDescription(protocol: AssistantReasoningProtocol) {
  switch (protocol) {
    case "openai":
      return "OpenAI 推理模型使用 reasoning.effort";
    case "anthropic":
      return "Anthropic 思考模型使用 thinking.budget_tokens";
    case "google":
      return "Google 推理模型使用 thinkingLevel";
    default:
      return "";
  }
}

export function reasoningSliderIndexFromClientX(
  clientX: number,
  left: number,
  width: number,
  optionCount: number,
) {
  if (optionCount < 2) return 0;
  const ratio = Math.min(1, Math.max(0, (clientX - left) / Math.max(1, width)));
  return Math.round(ratio * (optionCount - 1));
}

export function reasoningSliderPercent(index: number, optionCount: number) {
  if (optionCount < 2) return 100;
  return (
    (Math.min(optionCount - 1, Math.max(0, index)) / (optionCount - 1)) * 100
  );
}

/** Protocol-aware reasoning choices. Transport serialization remains host-owned. */
export function AssistantReasoningPicker({
  protocol,
  modelName,
  value,
  onChange,
  models = [],
  onModelChange,
  active = true,
  labels,
}: AssistantReasoningPickerProps) {
  const options = reasoningOptionsForProtocol(protocol);
  const trackRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [modelListOpen, setModelListOpen] = useState(false);
  const dragging = useRef(false);
  const selectedIndex = Math.max(
    0,
    options.findIndex((item) => item.value === value),
  );
  const select = (index: number) => {
    const item = options[Math.min(options.length - 1, Math.max(0, index))];
    if (item) onChange(item.value);
  };

  const selectFromClientX = (clientX: number) => {
    const track = trackRef.current;
    if (!track || options.length < 2) return;
    const bounds = track.getBoundingClientRect();
    select(
      reasoningSliderIndexFromClientX(
        clientX,
        bounds.left,
        bounds.width,
        options.length,
      ),
    );
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (options.length < 2) return;
    dragging.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    selectFromClientX(event.clientX);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) selectFromClientX(event.clientX);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    dragging.current = false;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active || !options.length) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    const resize = () => {
      const width = Math.max(120, canvas.clientWidth || 240);
      const height = Math.max(24, canvas.clientHeight || 36);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.style.height = `${height}px`;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    resize();
    const hue = 258 + selectedIndex * 13;
    let frame = 0;
    let raf = 0;
    const draw = (time: number) => {
      const width = Math.max(120, canvas.clientWidth || 240);
      const height = Math.max(24, canvas.clientHeight || 36);
      context.clearRect(0, 0, width, height);
      const gradient = context.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, `hsla(${hue}, 75%, 68%, .12)`);
      gradient.addColorStop(0.5, `hsla(${hue + 24}, 82%, 68%, .7)`);
      gradient.addColorStop(1, `hsla(${hue + 55}, 80%, 70%, .12)`);
      context.fillStyle = gradient;
      context.fillRect(0, height * 0.2, width, height * 0.6);
      const count = Math.max(5, 4 + selectedIndex * 3);
      for (let index = 0; index < count; index += 1) {
        const phase = time / (700 - selectedIndex * 50) + index * 1.73;
        const x = ((phase * 38 + (index * width) / count) % (width + 24)) - 12;
        const y = height / 2 + Math.sin(phase * 1.4) * height * 0.25;
        const radius = 1.2 + ((index + frame) % 3) * 0.45;
        context.fillStyle = `hsla(${hue + index * 7}, 86%, 78%, .82)`;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
      }
      frame += 1;
      raf = requestAnimationFrame(draw);
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(resize);
    observer?.observe(canvas);
    raf = requestAnimationFrame(draw);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [active, options.length, selectedIndex]);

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
      <header className="ai-v2-reasoning-header">
        <strong>{labels?.title ?? "思考深度"}</strong>
        {models.length && onModelChange ? (
          <button
            type="button"
            className="ai-v2-reasoning-model"
            onClick={() => setModelListOpen((open) => !open)}
            aria-expanded={modelListOpen}
          >
            {modelListOpen ? (labels?.modelBack ?? "返回深度") : modelName}
          </button>
        ) : (
          <span className="ai-v2-reasoning-model">{modelName}</span>
        )}
      </header>
      {modelListOpen && models.length && onModelChange ? (
        <div
          className="ai-v2-reasoning-model-list"
          role="listbox"
          aria-label={labels?.modelList ?? "选择模型"}
        >
          {models.map((model) => (
            <button
              key={model.id}
              type="button"
              role="option"
              aria-selected={model.name === modelName}
              onClick={() => {
                onModelChange(model.id);
                setModelListOpen(false);
              }}
            >
              {model.name}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div
            className="ai-v2-reasoning-protocol"
            data-reasoning-field={reasoningProtocolField(protocol)}
          >
            {labels?.field ?? reasoningProtocolDescription(protocol)}
          </div>
          <canvas
            ref={canvasRef}
            className="ai-v2-reasoning-energy"
            aria-hidden="true"
          />
          <div
            ref={trackRef}
            className="ai-v2-reasoning-slider"
            role="slider"
            tabIndex={0}
            aria-valuemin={0}
            aria-valuemax={options.length - 1}
            aria-valuenow={selectedIndex}
            aria-valuetext={options[selectedIndex]?.label}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onKeyDown={(event) => {
              if (event.key === "Home") {
                event.preventDefault();
                select(0);
              } else if (event.key === "End") {
                event.preventDefault();
                select(options.length - 1);
              } else if (
                event.key === "ArrowLeft" ||
                event.key === "ArrowDown"
              ) {
                event.preventDefault();
                select(selectedIndex - 1);
              } else if (
                event.key === "ArrowRight" ||
                event.key === "ArrowUp"
              ) {
                event.preventDefault();
                select(selectedIndex + 1);
              }
            }}
          >
            <span
              className="ai-v2-reasoning-slider-fill"
              style={{
                width: `${reasoningSliderPercent(selectedIndex, options.length)}%`,
              }}
            />
            <span
              className="ai-v2-reasoning-slider-thumb"
              style={{
                left: `${reasoningSliderPercent(selectedIndex, options.length)}%`,
              }}
            />
            <span className="ai-v2-reasoning-slider-labels">
              {options.map((item, index) => (
                <button
                  key={item.value}
                  type="button"
                  tabIndex={-1}
                  aria-label={item.label}
                  className={index === selectedIndex ? "is-active" : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    select(index);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </span>
          </div>
        </>
      )}
    </section>
  );
}
