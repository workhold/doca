import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, FileText, Search, Sparkles, Table2 } from "lucide-react";
import type { Resource } from "@web/shared/api.js";
import { useI18n } from "@web/shared/i18n.js";
import { readWorkspacePage } from "@web/shared/workspace-read.js";
import { composerSkillLimit } from "./ai-session-scope.js";
import {
  composerShortcut,
  matchingSkills,
  referenceDocuments,
  referenceSearchPath,
  type ComposerSkill,
  type ComposerShortcut,
} from "./ai-composer-lookup.js";
import "./ai-composer-picker.css";

export type ComposerLookup =
  | { trigger: "add"; returnTo: HTMLButtonElement }
  | (ComposerShortcut & { range: Range });

export function lookupAtCaret(
  input: HTMLElement | null | undefined,
  composing: boolean,
): ComposerLookup | null {
  const selection = window.getSelection();
  if (!input || composing || !selection?.isCollapsed || !selection.rangeCount)
    return null;
  const range = selection.getRangeAt(0).cloneRange();
  if (!input.contains(range.startContainer)) return null;
  range.setStart(input, 0);
  const before = range.toString();
  const match = composerShortcut(before, composing);
  if (!match) return null;
  // IME or a paste can split one token over adjacent text nodes.
  let offset = before.length - match.query.length - 1;
  const nodes = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const size = (node as Text).length;
    if (offset < size) {
      range.setStart(node, offset);
      return { ...match, range };
    }
    offset -= size;
  }
  return null;
}

function useDocumentResults(query: string | null) {
  const [result, setResult] = useState<{
    query: string;
    documents: Resource[];
    error?: boolean;
  }>();
  useEffect(() => {
    if (query === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(
      () => {
        void readWorkspacePage<{ items: Resource[] }>(
          referenceSearchPath(query),
          signal,
        )
          .then((page) => {
            if (!signal.aborted)
              setResult({ query, documents: referenceDocuments(page.items) });
          })
          .catch(() => {
            if (!signal.aborted)
              setResult({ query, documents: [], error: true });
          });
      },
      query ? 150 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  return result?.query === query ? result : undefined;
}

type Props = {
  lookup: ComposerLookup;
  skills: readonly ComposerSkill[];
  skillIds: readonly string[];
  remaining: number;
  onDismiss: () => void;
  onSkill: (id: string) => void;
  onDocuments: (items: Resource[]) => void;
};

export function ComposerPicker({
  lookup,
  skills,
  skillIds,
  remaining,
  onDismiss,
  onSkill,
  onDocuments,
}: Props) {
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Resource[]>([]);
  const [index, setIndex] = useState(0);
  const multiple = lookup.trigger === "add";
  const skillMode = lookup.trigger === "/";
  const query = multiple ? search : lookup.query;
  const result = useDocumentResults(skillMode ? null : query);
  const documents = result?.documents ?? [];
  const choices = skillMode ? matchingSkills(skills, query) : [];
  const count = skillMode ? choices.length : documents.length;
  const active = Math.min(index, count - 1);
  const limit = skillMode
    ? skillIds.length >= composerSkillLimit
    : picked.length >= remaining;
  const title = skillMode ? t("chat.skills") : t("chat.findDocument");

  useLayoutEffect(() => setIndex(0), [query]);
  useLayoutEffect(() => {
    if (!multiple)
      panel.current
        ?.querySelector('[data-active="true"]')
        ?.scrollIntoView({ block: "nearest" });
  }, [active, query, multiple]);

  useEffect(() => {
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target)
      )
        onDismiss();
    };
    const key = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
        if (multiple) lookup.returnTo.focus({ preventScroll: true });
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (multiple) {
          if (picked.length) onDocuments(picked);
        } else if (skillMode) {
          const skill = choices[active];
          if (skill && (!limit || skillIds.includes(skill.id)))
            onSkill(skill.id);
        } else if (documents[active] && !limit)
          onDocuments([documents[active]]);
      } else if (
        !multiple &&
        (event.key === "ArrowDown" || event.key === "ArrowUp")
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (count)
          setIndex(
            (active + (event.key === "ArrowDown" ? 1 : -1) + count) % count,
          );
      } else if (
        !multiple &&
        ["ArrowLeft", "ArrowRight", "Home", "End", "Tab", "Enter"].includes(
          event.key,
        )
      )
        onDismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      window.removeEventListener("keydown", key, true);
    };
  });

  return (
    <div className="ai-v2-lookup-anchor">
      <div
        ref={panel}
        className={
          "ai-v2-lookup " +
          (multiple ? "ai-v2-reference-picker" : "ai-v2-shortcuts")
        }
        role={multiple ? "dialog" : "listbox"}
        aria-label={title}
        onMouseDown={(event) => {
          if (!multiple) event.preventDefault();
        }}
      >
        {multiple && (
          <label className="ai-v2-lookup-search">
            <Search size={16} aria-hidden="true" />
            <input
              autoFocus
              maxLength={500}
              aria-label={title}
              placeholder={title}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        )}
        <div className="ai-v2-lookup-list">
          {!count && (
            <div className="ai-v2-lookup-note" role="status">
              {t(
                skillMode
                  ? "chat.noMatchingSkills"
                  : !result
                    ? "common.loading"
                    : result.error
                      ? "common.failed"
                      : "chat.noMatchingDocuments",
              )}
            </div>
          )}
          {choices.map((skill, i) => {
            const selected = skillIds.includes(skill.id);
            return (
              <button
                type="button"
                role="option"
                key={skill.id}
                tabIndex={-1}
                aria-selected={selected}
                data-active={i === active}
                disabled={limit && !selected}
                className="ai-v2-lookup-item"
                onClick={() => onSkill(skill.id)}
              >
                <Sparkles size={16} />
                <span>
                  <strong>{skill.name}</strong>
                  {skill.description && <small>{skill.description}</small>}
                </span>
                {selected && <Check size={16} />}
              </button>
            );
          })}
          {documents.map((resource, i) => {
            const selected = picked.some((r) => r.id === resource.id);
            const Icon = resource.format === "spreadsheet" ? Table2 : FileText;
            const detail = (
              <>
                <Icon size={17} aria-hidden="true" />
                <span>
                  <strong title={resource.title}>{resource.title}</strong>
                  <small>
                    {resource.libraryName ||
                      t(
                        resource.inLibrary || resource.library_id
                          ? "search.libraryDoc"
                          : "search.personalDoc",
                      )}
                  </small>
                </span>
              </>
            );
            if (!multiple)
              return (
                <button
                  key={resource.id}
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  data-active={i === active}
                  className="ai-v2-lookup-item"
                  tabIndex={-1}
                  disabled={limit}
                  onClick={() => onDocuments([resource])}
                >
                  {detail}
                </button>
              );
            return (
              <label key={resource.id} className="ai-v2-lookup-item">
                {detail}
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={limit && !selected}
                  onChange={() =>
                    setPicked((current) =>
                      selected
                        ? current.filter((item) => item.id !== resource.id)
                        : [...current, resource],
                    )
                  }
                />
              </label>
            );
          })}
        </div>
        {!skillMode && limit && (
          <div className="ai-v2-lookup-note">{t("chat.referenceLimit")}</div>
        )}
        {multiple && (
          <footer>
            <button
              type="button"
              className="primary"
              disabled={!picked.length}
              onClick={() => onDocuments(picked)}
            >
              {t("chat.confirmReferences", { count: picked.length })}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
