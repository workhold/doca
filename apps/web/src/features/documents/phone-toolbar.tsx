import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { AlignLeft, KeyboardOff, Plus } from "lucide-react";
import { Range, Transforms } from "slate";
import type { EditorRangeRef, RichTextEditorHandle } from "@smartdoca/slate";
import { useI18n } from "@web/shared/i18n.js";
import "./phone-toolbar.css";

type Group = "insert" | "block" | "format" | "alignment";

/** Host controls share the ordinary editor's commands, permission guard and file dialogs. */
export function PhoneToolbar({
  handle,
  disabled,
  openLinkRef,
  phoneLink,
  history,
  groups,
  shortcuts,
}: {
  handle: RichTextEditorHandle | null;
  disabled: boolean;
  openLinkRef?: RefObject<(() => void) | null>;
  phoneLink: RefObject<(() => void) | null>;
  history: ReactNode;
  groups: Record<Group, ReactNode>;
  shortcuts: ReactNode;
}) {
  const { t } = useI18n();
  const dock = useRef<HTMLDivElement>(null);
  const saved = useRef<EditorRangeRef | null>(null);
  const [group, setGroup] = useState<Group | null>(null);

  useImperativeHandle(openLinkRef, () => () => {
    if (disabled) return;
    // The form has to mount before the shortcut can transfer focus to it.
    flushSync(() => setGroup("insert"));
    phoneLink.current?.();
  }, [disabled, phoneLink]);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const node = dock.current!;
    if (!viewport) return;
    const place = () => {
      // iOS may pan the visual viewport as well as resizing it for the keyboard.
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      node.style.bottom = `${inset}px`;
      node.style.setProperty("--dock-bottom", `${inset}px`);
      node.style.setProperty("--dock-height", `${viewport.height}px`);
      node.style.setProperty("--dock-left", `${viewport.offsetLeft}px`);
      node.style.setProperty("--dock-width", `${viewport.width}px`);
    };
    place();
    viewport.addEventListener("resize", place);
    viewport.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    return () => {
      viewport.removeEventListener("resize", place);
      viewport.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, []);

  useEffect(() => {
    const clear = () => {
      saved.current?.dispose();
      saved.current = null;
    };
    const outside = (event: PointerEvent) => {
      if (dock.current?.contains(event.target as Node)) return;
      clear();
      setGroup(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) setGroup(null);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      clear();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [handle]);

  // A native touch selection may disappear between pressing and releasing a
  // button. An editor range ref tracks any intervening remote operations.
  const remember = () => {
    if (!handle?.editor.selection) return;
    saved.current?.dispose();
    saved.current = handle.retainSelection();
  };
  const restore = () => {
    const range = saved.current?.current;
    if (!handle || disabled || !range) return;
    const current = handle.editor.selection;
    if (!current || (Range.isCollapsed(current) && Range.isExpanded(range)))
      Transforms.select(handle.editor, range);
  };

  const trigger = (name: Group, label: string, content: ReactNode) => (
    <button
      type="button"
      aria-label={label}
      aria-expanded={group === name}
      disabled={disabled}
      onClick={() => setGroup(group === name ? null : name)}
    >
      {content}
    </button>
  );

  return createPortal(
    <div
      ref={dock}
      className="phone-toolbar"
      role="toolbar"
      aria-label={t("toolbar.label")}
      onPointerDownCapture={remember}
      onMouseDown={(e) => e.preventDefault()}
      onClickCapture={restore}
      onChangeCapture={(e) => {
        if (e.target instanceof HTMLInputElement && e.target.type === "color") restore();
      }}
    >
      {group && (
        <div className="phone-tools-rail editor-toolbar-buttons" key={group}>
          {groups[group]}
        </div>
      )}
      <div className="phone-tools-row">
        {history}
        <div className="phone-tools-rail">
          {trigger("insert", t("toolbar.insert"), <Plus size={21} />)}
          {trigger("block", t("toolbar.block"), "T")}
          {trigger("format", t("toolbar.format"), "Aa")}
          {trigger("alignment", t("toolbar.alignment"), <AlignLeft size={19} />)}
          {shortcuts}
        </div>
        <button
          type="button"
          aria-label={t("toolbar.hideKeyboard")}
          onClick={() => {
            setGroup(null);
            handle?.commands.blur();
            // Native code and link inputs have their own focus outside Slate.
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          }}
        >
          <KeyboardOff size={20} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
