import { splitTitleIcon } from "@web/shared/utils/resource-title.js";
import { useI18n } from "@web/shared/i18n.js";
import { Feedback, notifyFeedback } from "@web/shared/components/feedback.js";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, LoaderCircle, MoreHorizontal, Plus } from "lucide-react";
import { TreeDocumentMenu } from "@web/features/documents/tree-document-menu.js";
import { ResourceActionDialog } from "@web/features/documents/uploads.js";
import { FileIcon } from "@web/features/documents/document-controls.js";
import { api, roleRank, type Page } from "@web/shared/api.js";
import { compareLibraryNodes, type LibraryTreeNode } from "@core/shared/library-directory.js";
import { useDirectoryPages } from "./use-directory-pages.js";
import { treePlacement, type TreePlacement } from "@web/features/documents/tree-order.js";

export function DocumentTree({
  paged,
  refresh,
  suspended,
  userId,
  selected,
  create,
  libraryId,
  knowledgeEnabled,
  accountActions = true,
  changed,
}: {
  paged: boolean;
  refresh: number;
  suspended: boolean;
  userId: string;
  libraryId?: string;
  knowledgeEnabled?: boolean;
  accountActions?: boolean;
  selected?: string;
  create: (parent: LibraryTreeNode, anchor: HTMLElement) => void;
  changed?: () => void;
}) {
  const { t } = useI18n();
  const arrangeRefreshPending = useRef(false);
  const expandAfterArrange = useRef<string | null>(null);
  const [legacyItems, setLegacyItems] = useState<LibraryTreeNode[]>([]),
    [truncated, setTruncated] = useState(false),
    [menu, setMenu] = useState<{ resource: LibraryTreeNode; trigger: HTMLElement } | null>(null),
    [trash, setTrash] = useState<LibraryTreeNode | null>(null),
    [localRefresh, setLocalRefresh] = useState(0),
    [dragged, setDragged] = useState<LibraryTreeNode | null>(null),
    [drop, setDrop] = useState<{
      id: string;
      placement: TreePlacement;
      left: number;
      top: number;
    } | null>(null),
    [arrangingId, setArrangingId] = useState<string | null>(null),
    [expanded, setExpanded] = useState<Set<string>>(() => {
      try {
        return new Set(
          JSON.parse(
            sessionStorage.getItem(
              `doca-tree:${userId}:${libraryId ?? "personal"}`,
            ) ?? "[]",
          ),
        );
      } catch {
        return new Set();
      }
    }),
    [error, setError] = useState("");
  useEffect(() => {
    try {
      sessionStorage.setItem(
        `doca-tree:${userId}:${libraryId ?? "personal"}`,
        JSON.stringify([...expanded]),
      );
    } catch {}
  }, [expanded, userId, libraryId]);
  useEffect(() => {
    if (paged) return;
    const controller = new AbortController();
    // Only the refresh started after arranging may clear its pending state.
    const completingArrange = arrangeRefreshPending.current;
    void (async () => {
      const all: LibraryTreeNode[] = [];
      let wasTruncated = false;
      let cursor: string | undefined;
      do {
        const p: Page = await api<Page>(
          `/resources?scope=${libraryId ? "all" : "mine"}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}${libraryId ? "&libraryId=" + libraryId + "&tree=true" : ""}`,
          "GET",
          undefined,
          controller.signal,
        );
        all.push(...p.items);
        wasTruncated ||= !!p.truncated;
        cursor = p.nextCursor ?? undefined;
      } while (cursor);
      if (!controller.signal.aborted) {
        setLegacyItems(all);
        if (completingArrange && expandAfterArrange.current) {
          const targetId = expandAfterArrange.current;
          setExpanded((old) => new Set([...old, targetId]));
        }
        setTruncated(wasTruncated);
        setError("");
      }
    })()
      .catch((e) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (completingArrange && !controller.signal.aborted) {
          arrangeRefreshPending.current = false;
          expandAfterArrange.current = null;
          setArrangingId(null);
        }
      });
    return () => controller.abort();
  }, [refresh, localRefresh, userId, libraryId, paged]);
  useEffect(() => {
    setLegacyItems([]);
    setTruncated(false);
    setDragged(null);
    setDrop(null);
  }, [libraryId, userId]);
  const revision = refresh + localRefresh;
  const { branches, load, refreshBranches, rootAccessDenied } = useDirectoryPages(libraryId, paged && !suspended, revision);
  const [pathRevision, setPathRevision] = useState(0);
  const [selectionPath, setSelectionPath] = useState<{
    id: string; items: LibraryTreeNode[];
  } | null>(null);
  const [pathError, setPathError] = useState("");
  const pages = useMemo(() => new Map([...branches.values()].flatMap(
    (branch) => branch.items.map((item) => [item.id, item] as const),
  )), [branches]);
  const selectedInPages = useMemo(() => {
    let item = selected ? pages.get(selected) : undefined;
    const seen = new Set<string>();
    while (item && !seen.has(item.id)) {
      if (!item.parent_id) return true;
      seen.add(item.id);
      item = pages.get(item.parent_id);
    }
    return false;
  }, [pages, selected]);
  useEffect(() => {
    if (!paged || suspended) return;
    setPathError("");
    if (rootAccessDenied || !libraryId || !selected || selected === libraryId || selectedInPages) {
      setSelectionPath(null);
      return;
    }
    const controller = new AbortController();
    void api<{ items: LibraryTreeNode[] }>(
      `/resources/${libraryId}/tree/path?documentId=${encodeURIComponent(selected)}`,
      "GET", undefined, controller.signal,
    ).then(({ items }) => {
      if (!controller.signal.aborted) setSelectionPath({ id: selected, items });
    }).catch((error) => {
      if (controller.signal.aborted) return;
      setSelectionPath(null);
      setPathError(error.message);
    });
    return () => controller.abort();
  }, [paged, suspended, rootAccessDenied, libraryId, selected, selectedInPages, revision, pathRevision]);
  const pathItems = !rootAccessDenied && !selectedInPages && selectionPath?.id === selected
    ? selectionPath?.items : undefined;
  const pathParents = useMemo(() => new Set(pathItems?.slice(0, -1).map((item) => item.id)), [pathItems]);
  const available = useMemo(() => paged
    ? new Map([...(pathItems ?? []).map((item) => [item.id, item] as const), ...pages])
    : new Map(legacyItems.map((item) => [item.id, item])),
  [paged, pages, pathItems, legacyItems]);
  const children = useMemo(() => {
    const byParent = new Map<string | null, LibraryTreeNode[]>();
    for (const item of available.values()) {
      const parent = paged || available.has(item.parent_id ?? "") ? item.parent_id
        : available.has(item.library_id ?? "") ? item.library_id : null;
      const siblings = byParent.get(parent);
      if (siblings) siblings.push(item);
      else byParent.set(parent, [item]);
    }
    for (const siblings of byParent.values()) siblings.sort(compareLibraryNodes);
    return byParent;
  }, [available, paged]);
  useEffect(() => {
    if (!selected || !available.has(selected)) return;
    setExpanded((old) => {
      const next = new Set(old);
      const seen = new Set<string>();
      let item = available.get(selected);
      while (item && !seen.has(item.id)) {
        seen.add(item.id);
        next.add(item.id);
        item = available.get(item.parent_id ?? "");
      }
      return next.size === old.size ? old : next;
    });
  }, [selected, available]);
  useEffect(() => {
    if (!paged) return;
    const visible = [...(children.get(null) ?? [])];
    while (visible.length) {
      const item = visible.pop()!;
      if (!expanded.has(item.id)) continue;
      if (item.hasChildren && !branches.has(item.id) && !pathParents.has(item.id)) void load(item.id);
      visible.push(...(children.get(item.id) ?? []));
    }
  }, [paged, branches, children, expanded, load, pathParents]);

  const busy = arrangingId !== null;
  function branchControl(parent: string | null, depth: number) {
    if (!paged) return null;
    const branch = branches.get(parent);
    const loading = branch?.loading || (!branch && (parent === null || !pathParents.has(parent)));
    if (branch?.ready && !branch.nextCursor && !branch.error) return null;
    return (
      <div className="tree-page-control" style={{ paddingLeft: 12 + Math.min(depth, 6) * 12 }}>
        {branch?.error && <p className="tree-page-error" role="alert">{branch.error.message}</p>}
        {loading ? <span className="subtle" role="status">{t("common.loading")}</span> :
          <button type="button" className="link subtle" onClick={() => void load(parent, branch?.error ? branch.retryMore : !!branch?.nextCursor)}>
            {t(branch?.error ? "shell.retry" : "common.more")}
          </button>}
      </div>
    );
  }
  function node(r: LibraryTreeNode, depth = 0): React.ReactNode {
    const nested = children.get(r.id) ?? [];
    const hasChildren = r.hasChildren || nested.length > 0;
    const open = expanded.has(r.id);
    return (
      <div key={r.id}>
        <div
          className={`tree-row ${r.id === selected ? "selected" : ""} ${roleRank(r.role) === 0 ? "inaccessible" : ""} ${drop?.id === r.id ? "drop-" + drop.placement : ""} ${dragged?.id === r.id ? "dragging" : ""}`}
          data-resource-id={r.id}
          draggable={!busy && r.kind === "document" && roleRank(r.role) >= 4}
          onDragStart={(e) => {
            if (busy || (e.target as HTMLElement).closest(".tree-more,.hover-add")) { e.preventDefault(); return; }
            setMenu(null);
            setDragged(r);
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("application/x-doca-resource", r.id);
            const ghost = document.createElement("div");
            ghost.className = "tree-drag-preview";
            ghost.textContent = r.title;
            document.body.appendChild(ghost);
            e.dataTransfer.setDragImage(ghost, -18, -12);
            setTimeout(() => ghost.remove(), 0);
          }}
          onDragEnd={() => {
            setDragged(null);
            setDrop(null);
          }}
          onDragOver={(e) => {
            if (busy || !dragged || dragged.id === r.id || r.kind !== "document")
              return;
            let ancestor: LibraryTreeNode | undefined = r;
            const seen = new Set<string>();
            while (ancestor && !seen.has(ancestor.id)) {
              if (ancestor.id === dragged.id) return;
              seen.add(ancestor.id);
              ancestor = available.get(ancestor.parent_id ?? "");
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const placement = treePlacement(e.clientY, rect.top, rect.height);
            if (placement === "inside" && roleRank(r.role) < 3) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDrop({
              id: r.id,
              placement,
              left: Math.min(rect.right + 12, window.innerWidth - 252),
              top: Math.max(8, Math.min(rect.top, window.innerHeight - 70)),
            });
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              setDrop(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (!dragged || !drop || drop.id !== r.id || busy) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const source = dragged,
              destination = {
                id: drop.id,
                placement: treePlacement(e.clientY, rect.top, rect.height),
              };
            setDragged(null);
            setDrop(null);
            setArrangingId(source.id);
            setError("");
            void api(`/resources/${source.id}/arrange`, "POST", {
              version: source.version,
              targetId: destination.id,
              placement: destination.placement,
            })
              .then(() => {
                if (destination.placement === "inside") {
                  if (paged) setExpanded((old) => new Set([...old, r.id]));
                  else expandAfterArrange.current = r.id;
                }
              })
              .catch((e) => {
                notifyFeedback(e.message, "error");
              })
              .finally(async () => {
                if (paged) {
                  const from = source.parent_id;
                  const to = destination.placement === "inside" ? r.id : r.parent_id;
                  const parents = [from, to];
                  for (const parentId of [from, to]) {
                    const parent = parentId ? available.get(parentId) : undefined;
                    if (parent) parents.push(parent.parent_id);
                  }
                  await refreshBranches(parents);
                  setPathRevision((n) => n + 1);
                  setArrangingId(null);
                } else {
                  arrangeRefreshPending.current = true;
                  setLocalRefresh((n) => n + 1);
                }
              });
          }}
          style={{ paddingLeft: 2 + Math.min(depth, 6) * 12 }}
        >
          {drop?.id === r.id &&
            createPortal(
              <span
                className="tree-drop-hint"
                style={{ left: drop.left, top: drop.top }}
              >
                {drop.placement === "inside"
                  ? `放入此文档末尾 · ${dragged?.access_mode === "inherit" ? "跟随新父级权限" : "保留独立权限"}`
                  : drop.placement === "after"
                    ? "放在此文档后面"
                    : "放在此文档前面"}
              </span>,
              document.body,
            )}
          {hasChildren ? (
            <button
              className="tree-toggle icon"
              aria-label={open ? "折叠" + r.title : "展开" + r.title}
              aria-expanded={open}
              onClick={() => {
                if (!open && paged && !branches.has(r.id)) void load(r.id);
                setExpanded((old) => {
                  const next = new Set(old);
                  if (open) next.delete(r.id);
                  else next.add(r.id);
                  return next;
                });
              }}
            >
              <ChevronRight
                size={13}
                style={{ transform: open ? "rotate(90deg)" : undefined }}
              />
            </button>
          ) : (
            <span className="tree-spacer" />
          )}
          <button
            className="tree-link"
            title={
              roleRank(r.role) === 0
                ? `${r.title} · ${t("role.none")}`
                : r.title
            }
            aria-disabled={roleRank(r.role) === 0}
            aria-current={r.id === selected ? "page" : undefined}
            onClick={() => {
              if (roleRank(r.role) === 0) return;
              if (hasChildren && paged && !branches.has(r.id)) void load(r.id);
              setExpanded((old) => new Set([...old, r.id]));
              location.hash = "/r/" + r.id;
            }}
          >
            <FileIcon r={r} size="compact" />
            <span>{splitTitleIcon(r.title).text}</span>
          </button>
          {arrangingId !== r.id && roleRank(r.role) >= 3 && (
            <button
              className="hover-add icon"
              aria-label={"在" + r.title + "中创建"}
              onClick={(event) => create(r, event.currentTarget)}
            >
              <Plus size={14} />
            </button>
          )}
          {arrangingId !== r.id && accountActions && r.kind === "document" && roleRank(r.role) > 0 && (
            <button
              className="tree-more icon"
              aria-label={r.title + "的更多操作"}
              aria-haspopup="menu"
              aria-expanded={menu?.resource.id === r.id}
              onClick={(e) => setMenu(menu?.resource.id === r.id ? null : { resource: r, trigger: e.currentTarget })}
            ><MoreHorizontal size={15} /></button>
          )}
          {arrangingId === r.id && (
            <span className="tree-row-arranging" role="status">
              <LoaderCircle size={14} aria-hidden="true" />
              <span>{t("tree.arranging")}</span>
            </span>
          )}
        </div>
        {open && hasChildren && <>
          {nested.map((c) => node(c, depth + 1))}
          {branchControl(r.id, depth + 1)}
        </>}
      </div>
    );
  }
  const roots = children.get(null) ?? [];
  return (
    <div className="document-tree" inert={suspended}>
      {menu && <TreeDocumentMenu key={menu.resource.id} {...menu} close={() => setMenu(null)} changed={() => { setLocalRefresh(n => n + 1); changed?.(); }} remove={() => setTrash(menu.resource)} />}
      {trash && <ResourceActionDialog resource={trash} action="trash" close={() => setTrash(null)} saved={() => { setLocalRefresh(n => n + 1); changed?.(); }} />}
      {(error || pathError) && <Feedback message={error || pathError} tone="error" />}
      {truncated && (
        <Feedback message={t("tree.tooLarge")} tone="warning" />
      )}
      <div aria-busy={busy || branches.get(null)?.loading}>
        {roots.map((r) => node(r))}
        {branchControl(null, 0)}
      </div>
      {!roots.length && !error && !knowledgeEnabled && (!paged || branches.get(null)?.ready) && (
        <p className="subtle">{t("library.emptyTitle")}</p>
      )}
    </div>
  );
}
