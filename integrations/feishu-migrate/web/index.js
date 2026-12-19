import { styles } from "./styles.js";

const pluginId = "doca.feishu-migrate";

const statusMeta = {
  pending: ["待执行", ""],
  queued: ["待执行", ""],
  running: ["迁移中", "run"],
  paused: ["已暂停", "warn"],
  blocked: ["已阻断", "bad"],
  superseded: ["已由重建替代", "warn"],
  done: ["已完成", "good"],
  partial: ["部分完成", "warn"],
  failed: ["失败", "bad"],
  succeeded: ["已完成", "good"],
  skipped: ["已复用", ""],
};

const messages = {
  zh: { "doca.feishu-migrate.label": "飞书迁移" },
  en: { "doca.feishu-migrate.label": "Feishu migration" },
};

function component(host) {
  const React = host.React;
  const h = React.createElement;
  const { useEffect, useState, useCallback, useRef, useMemo } = React;

  function statusPill(status) {
    const [label, tone] = statusMeta[status] ?? [status, ""];
    return h("span", { className: `pill ${tone}` }, label);
  }

  const errorHints = {
    RECONCILIATION_REQUIRED:
      "先核对目标：内容完整→确认目标；内容不完整但要计入成功→确认（不完整），会在文档下追加核对说明；内容空/缺失→清理目标后重跑",
    TARGET_RESERVED: "已有占位记录：先用“确认目标/清理目标”处理原条目，再重试",
    BODY_TOO_LARGE: "内容超过 Doca 当前导入上限（初始内容最大 768 KiB）；请拆分飞书文档或表格后重试",
    TOKEN_INVALID: "飞书 token 无效或不可读：检查链接/token 与账号权限",
    TOKEN_TYPE_INVALID: "不是独立电子表格：wiki 节点请用 obj_token；Base/画板不支持",
    EXPORT_PARAM_INVALID: "飞书拒绝导出参数：检查 token/type/sub_id 或改用 wiki node token",
    EXPORT_FORBIDDEN: "没有表格导出权限：给迁移账号补权限",
    EXPORT_TASK_FAILED: "飞书导出任务失败：稍后重跑，仍失败则检查表格是否可导出",
    XLSX_INVALID: "导出的 xlsx 无法解析：检查飞书表格是否损坏",
    PARENT_NOT_MIGRATED: "父文档尚未迁移：先完成父文档，或调整条目顺序",
    HISTORY_PERMISSION_MISSING: "迁移账号缺少历史快照权限（history.create）",
    TARGET_LIBRARY_UNSAFE: "目标库不可写：需邀请可见、当前账号为 owner/manager/editor；允许受邀协作，拒绝公开/组织可见",
    HTTP_400: "飞书请求被拒绝：素材 token 可能过期，重跑该条目；仍失败检查素材/表格权限",
    HTTP_403: "飞书拒绝访问：检查迁移账号权限或文档是否已删除",
    HTTP_404: "飞书对象不存在或已删除：确认原链接仍可访问",
    HTTP_429: "飞书限流：稍后重跑",
    HTTP_500: "飞书服务错误：稍后重跑",
  };

  function errorSummary(item) {
    if (!item.errorCode) return "—";
    const hint = errorHints[item.errorCode];
    const raw = item.errorMessage ?? "";
    const short = raw.length > 140 ? `${raw.slice(0, 140)}…` : raw;
    return hint ? `${item.errorCode} · ${hint}` : `${item.errorCode} · ${short}`;
  }

  function Stat({ label, value, foot, tone = "", onClick, active = false }) {
    return h(
      "div",
      {
        className: "card stat",
        ...(onClick
          ? {
              role: "button",
              tabIndex: 0,
              style: {
                cursor: "pointer",
                boxShadow: active ? "inset 0 0 0 2px #315fbd" : undefined,
              },
              onClick,
              onKeyDown: (event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onClick();
                }
              },
            }
          : {}),
      },
      h("div", { className: "statlabel" }, label),
      h("div", { className: `statval ${tone}` }, String(value ?? 0)),
      h("div", { className: "statfoot" }, foot ?? ""),
    );
  }

  function Panel({ libraryId } = {}) {
    const libraryMode = !!libraryId;
    const libraryPath = libraryMode ? `/library-migration/${encodeURIComponent(libraryId)}` : "";
    const api = useCallback((path, init) => {
      const globalPath = path === "/me";
      return host.request(globalPath ? path : `${libraryPath}${path}`, init);
    }, [libraryPath]);
    const [libraryContext, setLibraryContext] = useState(null);
    const [adminAccess, setAdminAccess] = useState(null);
    const [page, setPage] = useState(libraryMode ? "new" : "home");
    const [jobs, setJobs] = useState([]);
    const [items, setItems] = useState([]);
    const [itemPage, setItemPage] = useState(1);
    const [itemFilter, setItemFilter] = useState("all");
    const [itemsPerPage, setItemsPerPage] = useState(20);
    const [comments, setComments] = useState([]);
    const [commentsLoaded, setCommentsLoaded] = useState(false);
    const [commentsBusy, setCommentsBusy] = useState(false);
    const [detailLoading, setDetailLoading] = useState(false);
    const [detailError, setDetailError] = useState("");
    const activeDetail = useRef(0);
    const commentRequest = useRef(0);
    const treeRequest = useRef(0);
    const jobsRequest = useRef(0);
    const detailPollBusy = useRef(false);
    const legacyScanRequest = useRef(0);
    const [commentPage, setCommentPage] = useState(1);
    const [commentsPerPage, setCommentsPerPage] = useState(20);
    const [job, setJob] = useState(null);
    const [settings, setSettings] = useState(null);
    const [me, setMe] = useState(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [step, setStep] = useState(1);
    const [sourceUrl, setSourceUrl] = useState("");
    const [includeChildren, setIncludeChildren] = useState(true);
    const [scan, setScan] = useState(null);
    const [legacyScan, setLegacyScan] = useState(null);
    const [legacyDeep, setLegacyDeep] = useState(false);
    const [legacyBusy, setLegacyBusy] = useState(false);
    const [legacyCandidatePage, setLegacyCandidatePage] = useState(1);
    // The poll can be interrupted while the server-side scan is still running.
    // Treat either state as active so the mode/actions cannot race that scan.
    const legacyActive = legacyBusy || legacyScan?.status === "running";
    const [selected, setSelected] = useState([]);
    const [scanPage, setScanPage] = useState(1);
    const [scanCollapsed, setScanCollapsed] = useState(new Set());
    const selectedTokens = useMemo(() => new Set(selected), [selected]);
    const scanItems = useMemo(() => new Map((scan?.items ?? []).map((item) => [item.token, item])), [scan]);
    const childrenByParent = useMemo(() => {
      const index = new Map();
      for (const item of scan?.items ?? []) {
        if (!item.parentToken) continue;
        if (!index.has(item.parentToken)) index.set(item.parentToken, []);
        index.get(item.parentToken).push(item);
      }
      return index;
    }, [scan]);
    const expandableParents = useMemo(
      () => new Set((scan?.items ?? [])
        .filter((item) => (childrenByParent.get(item.token)?.length ?? 0) > 0)
        .map((item) => item.token)),
      [scan, childrenByParent],
    );
    const visibleScanItems = useMemo(() => {
      const items = scan?.items ?? [];
      if (scanCollapsed.size === 0) return items;
      return items.filter((item) => {
        let parent = item.parentToken;
        while (parent) {
          if (scanCollapsed.has(parent)) return false;
          parent = scanItems.get(parent)?.parentToken;
        }
        return true;
      });
    }, [scan, scanItems, scanCollapsed]);
    const [libraries, setLibraries] = useState([]);
    const pinnedLibraryId = libraryId ??
      (new URLSearchParams((location.hash.split("?")[1] ?? "")).get("libraryId")?.trim() ?? "");
    const [targetLibraryId, setTargetLibraryId] = useState(pinnedLibraryId);
    const legacyLibraryId = libraryMode ? libraryId : targetLibraryId;
    const legacyBase = legacyLibraryId
      ? `/library-migration/${encodeURIComponent(legacyLibraryId)}`
      : "";
    const legacyApi = useCallback(
      (path, init) => host.request(`${legacyBase}${path}`, init),
      [legacyBase],
    );
    const [targetParentId, setTargetParentId] = useState("");
    const [tree, setTree] = useState([]);
    const [treeLoading, setTreeLoading] = useState(false);
    const treeOptions = useMemo(() => {
      const byId = new Map(tree.map((node) => [node.id, node]));
      return tree.map((node) => {
        const visited = new Set([node.id]);
        let parent = node.parentId;
        while (parent && !visited.has(parent) && visited.size < 100) {
          visited.add(parent);
          parent = byId.get(parent)?.parentId;
        }
        return { id: node.id, title: `${"— ".repeat(visited.size - 1)}${node.title}` };
      });
    }, [tree]);
    const [credentials, setCredentials] = useState({
      feishuUserToken: "",
      docaSessionCookie: "",
      appId: "",
      appSecret: "",
    });
    const [credentialTest, setCredentialTest] = useState(null);

    const loadJobs = useCallback(async () => {
      const requestId = ++jobsRequest.current;
      try {
        const data = await api("/jobs");
        if (requestId !== jobsRequest.current) return;
        setJobs(Array.isArray(data.items) ? data.items : []);
        setError("");
      } catch (reason) {
        if (requestId === jobsRequest.current)
          setError(reason instanceof Error ? reason.message : String(reason));
      }
    }, [api]);

    const loadSettings = useCallback(async () => {
      try {
        setSettings(await api("/settings"));
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    }, [api]);

    useEffect(() => {
      if (libraryMode) {
        let active = true;
        void api("/context").then((context) => {
          if (active) setLibraryContext({ context });
        }).catch((reason) => {
          if (active) setLibraryContext({ error: reason instanceof Error ? reason.message : String(reason) });
        });
        return () => { active = false; };
      }
      let active = true;
      void api("/me").then((user) => {
        if (!active) return;
        setMe(user);
        setAdminAccess(user?.admin === true);
        if (user?.admin === true) {
          void loadJobs();
        }
      }).catch((reason) => {
        if (!active) return;
        setAdminAccess(false);
        setError(reason instanceof Error ? reason.message : String(reason));
      });
      return () => { active = false; };
    }, [api, libraryMode, loadJobs, loadSettings]);

    const libraryReady = !!libraryContext?.context;
    useEffect(() => {
      if (libraryMode && libraryReady) {
        void loadJobs();
        void loadSettings();
      }
    }, [libraryMode, libraryReady, loadJobs, loadSettings]);

    useEffect(() => {
      if (page !== "detail" || job?.migrateJobStatus !== "running" || detailLoading || busy)
        return;
      const timer = setInterval(() => void refreshJobSummary(job), 5000);
      return () => clearInterval(timer);
    }, [page, job?.migrateJobId, job?.migrateJobStatus, detailLoading, busy]);

    useEffect(() => {
      if (!((page === "tasks" || page === "home") && jobs.some((entry) =>
        ["pending", "running"].includes(entry.migrateJobStatus)))) return;
      const timer = setInterval(() => void loadJobs(), 10000);
      return () => clearInterval(timer);
    }, [page, jobs, loadJobs]);

    useEffect(() => {
      if (settings?.appId)
        setCredentials((current) =>
          current.appId ? current : { ...current, appId: settings.appId },
        );
    }, [settings]);

    let lastToast = { message: "", at: 0 };
    const notify = (message, tone = "info") => {
      const now = Date.now();
      // Avoid stacking the same error twice on double clicks.
      if (message === lastToast.message && now - lastToast.at < 2000) return;
      lastToast = { message, at: now };
      host.toast(message, tone);
    };

    async function run(action, success) {
      setBusy(true);
      try {
        await action();
        if (success) notify(success, "success");
      } catch (reason) {
        notify(
          reason instanceof Error ? reason.message : String(reason),
          "error",
        );
      } finally {
        setBusy(false);
      }
    }

    async function openJob(target, preserveView = false) {
      const requestId = ++activeDetail.current;
      setJob(target);
      setPage("detail");
      setDetailLoading(true);
      setDetailError("");
      if (!preserveView) {
        ++commentRequest.current;
        setItems([]);
        setItemFilter("all");
        setItemPage(1);
        setComments([]);
        setCommentsLoaded(false);
        setCommentsBusy(false);
        setCommentPage(1);
      }
      const path = `/jobs/${encodeURIComponent(target.migrateJobId)}`;
      try {
        const [summary, result] = await Promise.all([api(path), api(`${path}/items`)]);
        if (requestId !== activeDetail.current) return;
        setJob(summary);
        setItems(Array.isArray(result.items) ? result.items : []);
      } catch (reason) {
        if (requestId === activeDetail.current)
          setDetailError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (requestId === activeDetail.current) setDetailLoading(false);
      }
    }

    async function refreshJobSummary(target) {
      if (detailPollBusy.current) return;
      detailPollBusy.current = true;
      const requestId = activeDetail.current;
      try {
        const summary = await api(`/jobs/${encodeURIComponent(target.migrateJobId)}`);
        if (requestId !== activeDetail.current) return;
        setJob(summary);
        if (summary.migrateJobStatus !== target.migrateJobStatus &&
            ["done", "partial", "failed", "blocked", "paused"].includes(summary.migrateJobStatus)) {
          const result = await api(`/jobs/${encodeURIComponent(target.migrateJobId)}/items`);
          if (requestId === activeDetail.current)
            setItems(Array.isArray(result.items) ? result.items : []);
        }
      } catch (reason) {
        if (requestId === activeDetail.current)
          setDetailError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        detailPollBusy.current = false;
      }
    }

    async function loadComments(target) {
      const requestId = ++commentRequest.current;
      setCommentsBusy(true);
      try {
        const result = await api(`/jobs/${encodeURIComponent(target.migrateJobId)}/comments`);
        if (requestId !== commentRequest.current) return;
        setComments(Array.isArray(result.comments) ? result.comments : []);
        setCommentsLoaded(true);
      } catch (reason) {
        if (requestId === commentRequest.current)
          notify(reason instanceof Error ? reason.message : String(reason), "error");
      } finally {
        if (requestId === commentRequest.current) setCommentsBusy(false);
      }
    }

    function invalidateScan() {
      setScan(null);
      setSelected([]);
      setScanPage(1);
      setScanCollapsed(new Set());
    }

    async function loadLibraries() {
      try {
        const data = await api("/libraries");
        const list = Array.isArray(data.items) ? data.items : [];
        setLibraries(list);
        if (!targetLibraryId && list[0]) setTargetLibraryId(list[0].id);
      } catch (reason) {
        notify(
          reason instanceof Error ? reason.message : String(reason),
          "error",
        );
      }
    }

    async function loadTree(libraryId) {
      const requestId = ++treeRequest.current;
      setTargetParentId("");
      setTree([]);
      if (!libraryId) { setTreeLoading(false); return; }
      setTreeLoading(true);
      try {
        const data = await api(libraryMode ? "/tree" : `/libraries/${encodeURIComponent(libraryId)}/tree`);
        if (requestId === treeRequest.current) setTree(Array.isArray(data.items) ? data.items : []);
      } catch (reason) {
        if (requestId === treeRequest.current)
          notify(reason instanceof Error ? reason.message : String(reason), "error");
      } finally {
        if (requestId === treeRequest.current) setTreeLoading(false);
      }
    }

    useEffect(() => {
      if (!libraryMode && page === "new") void loadLibraries();
      if (!libraryMode && page === "legacy") void loadLibraries();
    }, [libraryMode, page]);

    useEffect(() => {
      legacyScanRequest.current += 1;
      setLegacyBusy(false);
      if (legacyScan?.status === "running" && legacyScan.scanId && legacyScan.libraryId) {
        void host.request(
          `/library-migration/${encodeURIComponent(legacyScan.libraryId)}/legacy-sheets/scan/${encodeURIComponent(legacyScan.scanId)}/cancel`,
          { method: "POST" },
        ).catch(() => {});
      }
      if (page === "legacy") {
        setLegacyScan(null);
        setLegacyCandidatePage(1);
      }
    }, [page, targetLibraryId]);

    useEffect(() => {
      if (page === "new" && targetLibraryId && (!libraryMode || libraryReady)) {
        void loadTree(targetLibraryId);
        return () => { ++treeRequest.current; };
      }
    }, [libraryMode, libraryReady, page, targetLibraryId]);

    async function scanSource() {
      if (!sourceUrl.trim()) {
        notify("请填写飞书文档/表格链接或 token", "warning");
        return;
      }
      if (!libraryMode && !targetLibraryId) {
        notify("请先选择目标知识库", "warning");
        return;
      }
      invalidateScan();
      await run(async () => {
        const result = await api("/feishu/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: sourceUrl.trim(),
            includeChildren,
            targetLibraryId: targetLibraryId || pinnedLibraryId,
          }),
        });
        setScan({ ...result, source: sourceUrl.trim(), includeChildren });
        setSelected((result.items ?? []).map((item) => item.token));
        setStep(2);
      });
    }

    function toggleSelected(item) {
      setSelected((current) => {
        if (!current.includes(item.token)) {
          const next = new Set(current);
          let cursor = item;
          while (cursor && !next.has(cursor.token)) {
            next.add(cursor.token);
            cursor = cursor.parentToken ? scanItems.get(cursor.parentToken) : undefined;
          }
          return [...next];
        }
        const next = new Set(current);
        next.delete(item.token);
        // Removing a parent must remove its descendants so hierarchy stays valid.
        const queue = [item.token];
        for (let i = 0; i < queue.length; i += 1) {
          for (const child of childrenByParent.get(queue[i]) ?? []) {
            if (next.delete(child.token))
              queue.push(child.token);
          }
        }
        return [...next];
      });
    }

    async function createJob() {
      if (!scan || selected.length === 0) {
        notify("请至少选择一个可迁移条目", "warning");
        return;
      }
      if (!targetLibraryId) {
        notify("请选择目标知识库", "warning");
        return;
      }
      const notesByParent = new Map();
      for (const note of scan.unsupportedItems ?? []) {
        if (!notesByParent.has(note.parentToken)) notesByParent.set(note.parentToken, []);
        notesByParent.get(note.parentToken).push({
          title: `${note.title}（${note.type}）`,
          ...(note.url ? { url: note.url } : {}),
        });
      }
      const items = scan.items
        .filter((item) => selectedTokens.has(item.token))
        .map((item) => ({
          token: item.token,
          type: item.type,
          title: item.title,
          ...(item.url ? { url: item.url } : {}),
          ...(item.parentToken && selectedTokens.has(item.parentToken)
            ? { parentToken: item.parentToken }
            : {}),
          level: item.level,
          notes: [
            ...(notesByParent.get(item.token) ?? []),
            ...(item.level === 0 ? notesByParent.get(null) ?? [] : []),
          ],
        }));
      if (items.length === 0) {
        notify("没有可迁移条目", "warning");
        return;
      }
      await run(async () => {
        await api("/jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceObjectType: scan.root.type,
            sourceObjectToken: scan.root.token,
            sourceObjectTitle: scan.root.title,
            sourceUrl: scan.source,
            sourceMode: scan.includeChildren ? "children" : "single",
            includeChildren: scan.includeChildren,
            targetLibraryId,
            ...(targetParentId ? { targetParentId } : {}),
            scanSummary: scan.summary,
            items,
          }),
        });
        setStep(1);
        setScan(null);
        setSourceUrl("");
        await loadJobs();
        setPage("tasks");
      }, "迁移任务已创建");
    }

    async function jobAction(target, action, success) {
      const requestId = activeDetail.current;
      await run(async () => {
        await api(
          `/jobs/${encodeURIComponent(target.migrateJobId)}/${action}`,
          { method: "POST" },
        );
        await loadJobs();
        if (requestId === activeDetail.current && job?.migrateJobId === target.migrateJobId)
          await openJob(target, true);
      }, success);
    }

    async function itemAction(target, item, action, body) {
      const requestId = activeDetail.current;
      let result;
      await run(async () => {
        result = await api(
          `/jobs/${encodeURIComponent(target.migrateJobId)}/items/${encodeURIComponent(item.migrateItemId)}/${action}`,
          {
            method: "POST",
            ...(body
              ? {
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(body),
                }
              : {}),
          },
        );
        if (requestId === activeDetail.current) await openJob(target, true);
        await loadJobs();
      }, "操作已提交");
      return result;
    }

    async function confirmTarget(target, item, incomplete = false) {
      const detected = item.resourceId ?? "";
      let resourceId = detected;
      if (detected) {
        if (
          !window.confirm(
            incomplete
              ? `确认把当前目标文档标记为迁移完成？\n${detected}\n\n该文档内容可能不完整，确认后会在文档下追加一条说明供人工核对；内容为空或缺失请取消，改用“清理目标”后重跑。`
              : `确认复用当前目标文档？\n${detected}\n\n内容完整请点“确定”；内容为空或缺失请取消，改用“清理目标”后重跑。`,
          )
        )
          return;
      } else {
        resourceId = window.prompt(
          [
            "该条目没有已记录的目标文档 ID。",
            "目标 ID 是Doca资源 ID（打开文档地址 #/r/ 后面的 UUID），不是飞书 token。",
            "不确定时请取消，改用“清理目标”清除旧记录后重跑，不要猜 ID。",
          ].join("\n"),
          "",
        ) ?? "";
      }
      if (!resourceId.trim()) return;
      const result = await itemAction(target, item, "confirm-target", {
        resourceId: resourceId.trim(),
        ...(incomplete ? { incomplete: true } : {}),
      });
      if (incomplete && result && result.note === false)
        notify("已标记完成，但核对说明写入失败，请手动在目标文档留下备注", "info");
    }

    async function resetTarget(target, item) {
      const message =
        item.errorCode === "TARGET_RESERVED"
          ? "将清理该来源旧占位关联的目标文档并重新迁移。确认继续？"
          : "将删除当前目标文档并清除来源映射，然后重新迁移。确认继续？";
      if (!window.confirm(message)) return;
      await itemAction(target, item, "reset-target");
    }

    async function clearFailedTargets(target, count) {
      if (!window.confirm(
        `将清理当前任务中 ${count} 个失败条目的目标文档并重新排队。成功、已复用和跳过条目不处理；有子文档、其他任务映射或仍在运行的目标会跳过。继续？`,
      )) return;
      const requestId = activeDetail.current;
      await run(async () => {
        const result = await api(
          `/jobs/${encodeURIComponent(target.migrateJobId)}/clear-failed-targets`,
          { method: "POST" },
        );
        if (requestId === activeDetail.current && job?.migrateJobId === target.migrateJobId)
          await openJob(target, true);
        await loadJobs();
        const parts = [`已清理 ${result.cleared} 个目标`];
        if (result.skipped) parts.push(`跳过 ${result.skipped} 个`);
        if (result.errors?.length) {
          const first = result.errors[0];
          parts.push(`${result.errors.length} 个失败：${first?.title ?? ""}（${first?.message ?? "未知错误"}）`);
        }
        if (!result.resumed) parts.push("任务未自动继续，请修复阻断后点“继续”");
        notify(parts.join("；"), result.errors?.length || result.skipped ? "warning" : "success");
      });
    }

    async function clearFeishuUserToken() {
      try {
        await api("/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clearFeishuUserToken: true }),
        });
        setCredentials((current) => ({ ...current, feishuUserToken: "" }));
        notify("已清除 user_access_token", "success");
        await loadSettings();
      } catch (reason) {
        notify(
          reason instanceof Error ? reason.message : String(reason),
          "error",
        );
      }
    }

    async function saveCredentials() {
      try {
        await api("/settings", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(credentials.feishuUserToken.trim()
              ? { feishuUserToken: credentials.feishuUserToken }
              : {}),
            ...(credentials.appId.trim()
              ? { appId: credentials.appId.trim() }
              : {}),
            ...(credentials.appSecret.trim()
              ? { appSecret: credentials.appSecret.trim() }
              : {}),
          }),
        });
        notify("凭证已保存", "success");
        setCredentials({
          feishuUserToken: "",
          docaSessionCookie: "",
          appId: credentials.appId.trim() || settings?.appId || "",
          appSecret: "",
        });
        await loadSettings();
      } catch (reason) {
        notify(
          reason instanceof Error ? reason.message : String(reason),
          "error",
        );
      }
    }

    function downloadJson(name, data) {
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    }

    async function downloadReport(target) {
      await run(async () => {
        const report = await api(
          `/jobs/${encodeURIComponent(target.migrateJobId)}/report`,
        );
        downloadJson(`feishu-migration-${target.migrateJobId}.json`, report);
      });
    }

    const active = jobs.filter((entry) =>
      ["running", "paused", "blocked"].includes(entry.migrateJobStatus),
    );
    const succeeded = jobs.reduce(
      (sum, entry) => sum + Number(entry.succeededItemCnt ?? 0),
      0,
    );
    const failed = jobs.reduce(
      (sum, entry) => sum + Number(entry.failedItemCnt ?? 0),
      0,
    );

    function jobTable(rows) {
      if (rows.length === 0)
        return h("div", { className: "empty" }, "暂无迁移任务");
      return h(
        "div",
        { className: "tablewrap" },
        h(
          "table",
          null,
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              ["来源", "目标库", "状态", "进度", "当前卡点", "操作"].map((label) =>
                h("th", { key: label }, label),
              ),
            ),
          ),
          h(
            "tbody",
            null,
            rows.map((entry) =>
              h(
                "tr",
                { key: entry.migrateJobId },
                h(
                  "td",
                  null,
                  h("b", null, entry.sourceObjectTitle),
                  h("div", { className: "tiny muted" }, entry.sourceObjectType),
                ),
                h("td", { className: "small" }, entry.targetLibraryId),
                h("td", null, statusPill(entry.migrateJobStatus)),
                h(
                  "td",
                  { className: "small" },
                  `成功 ${entry.succeededItemCnt} · 失败 ${entry.failedItemCnt} · 跳过 ${entry.skippedItemCnt} · 待执行 ${Math.max(0, Number(entry.totalItemCnt) - Number(entry.succeededItemCnt) - Number(entry.failedItemCnt) - Number(entry.skippedItemCnt))} · 共 ${entry.totalItemCnt}`,
                ),
                h(
                  "td",
                  { className: "small" },
                  entry.errorMessage || entry.scanTruncated
                    ? h("span", { title: entry.errorMessage }, entry.errorMessage ?? "来源扫描不完整")
                    : "—",
                ),
                h(
                  "td",
                  null,
                  h(
                    "button",
                    { className: "btn small", onClick: () => openJob(entry) },
                    "详情",
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }

    const navItems = [
      ["home", "迁移概览"],
      ["new", "新建导入"],
      ["tasks", "导入任务"],
      ...(libraryMode ? [["credentials", "凭证与授权"]] : []),
      ["legacy", "旧内嵌表格"],
    ];

    function header() {
      return h(
        "div",
        { className: "pagehead" },
        h(
          "div",
          null,
          h("h1", null, "飞书知识库导入"),
          h("p", null, libraryMode ? `迁入 ${libraryContext?.context?.title ?? "当前知识库"}` : "从授权读取到原生资源写入，一站式迁移管理。"),
        ),
        h(
          "div",
          { className: "actions" },
          h(
            "button",
            {
              className: "btn",
              onClick: () => {
                if (page === "legacy" && legacyBase) {
                  if (!legacyActive) void scanLegacySheets();
                  return;
                }
                void loadJobs();
                if (libraryMode) void loadSettings();
              },
              disabled: busy || (page === "legacy" && (!legacyBase || legacyActive)),
            },
            "刷新",
          ),
          h(
            "button",
            { className: "btn primary", onClick: () => setPage("new") },
            "新建导入",
          ),
        ),
      );
    }

    function homePage() {
      return h(
        "div",
        { className: "stack" },
        h(
          "section",
          { className: "hero" },
          h(
            "div",
            null,
            h("span", { className: "pill run" }, "一次性迁移"),
            h("h2", null, "把飞书文档迁入Doca"),
            h(
              "p",
              null,
              "凭据校验、目标库检查、文档转换、素材回填和逐条结果都在一个任务里完成。先确认目标库，再执行写入。",
            ),
            h(
              "div",
              { className: "actions" },
              h(
                "button",
                { className: "btn primary", onClick: () => setPage("new") },
                "开始新建任务",
              ),
              libraryMode && h(
                "button",
                { className: "btn", onClick: () => setPage("credentials") },
                "配置凭证",
              ),
            ),
          ),
          h(
            "div",
            { className: "hero-visual" },
            h(
              "div",
              null,
              h("b", null, "飞书云文档"),
              h("span", { className: "tiny muted" }, "只读 API"),
            ),
            h("span", { className: "muted" }, "→"),
            h(
              "div",
              null,
              h("b", null, "Doca知识库"),
              h("span", { className: "tiny muted" }, "原生资源"),
            ),
          ),
        ),
        h(
          "div",
          { className: "grid four" },
          h(Stat, { label: "导入任务", value: jobs.length, foot: "当前实例" }),
          h(Stat, {
            label: "运行 / 暂停中",
            value: active.length,
            foot: "含等待处理",
            tone: "blue",
          }),
          h(Stat, {
            label: "成功条目",
            value: succeeded,
            foot: "累计",
            tone: "green",
          }),
          h(Stat, {
            label: "失败条目",
            value: failed,
            foot: "需处理",
            tone: "amber",
          }),
        ),
        h(
          "section",
          { className: "card card-pad" },
          h(
            "div",
            { className: "cardhead" },
            h(
              "div",
              null,
              h("h2", null, "最近导入任务"),
              h("div", { className: "subtitle" }, "按创建时间倒序"),
            ),
          ),
          jobTable(jobs.slice(0, 5)),
        ),
        error ? h("div", { className: "notice bad" }, error) : null,
      );
    }

    function newPage() {
      const supported = visibleScanItems;
      const scanPageCount = Math.max(1, Math.ceil(supported.length / 50));
      const currentScanPage = Math.min(scanPage, scanPageCount);
      const selectedCount = selected.length;
      return h(
        "div",
        { className: "stack" },
        h(
          "section",
          { className: "card card-pad" },
          h("h2", null, "新建导入任务"),
          h(
            "p",
            { className: "subtitle" },
            libraryMode ? "填写飞书链接，扫描并选择要导入当前知识库的内容。" : "填写飞书父文档，扫描目录，选择目标库和父节点后执行。",
          ),
          h(
            "div",
            { className: "tabs", style: { padding: "8px 0 0" } },
            [
              [1, "1 选择来源"],
              [2, "2 扫描预览"],
              [3, "3 目标与确认"],
            ].map(([id, label]) =>
              h(
                "button",
                {
                  key: id,
                  className: `tab ${step === id ? "active" : ""}`,
                  disabled: busy || (id > 1 && !scan) || (id === 3 && !selected.length),
                  onClick: () => setStep(id),
                },
                label,
              ),
            ),
          ),
          step === 1
            ? h(
                "div",
                null,
                h(
                  "div",
                  { className: "field" },
                  h(
                    "label",
                    { className: "label" },
                    "飞书文档 / 表格 / 知识库链接或 token",
                  ),
                  h("input", {
                    className: "input",
                    value: sourceUrl,
                    placeholder:
                      "https://example.feishu.cn/wiki/... 、/sheets/... 或 token",
                    disabled: busy,
                    onChange: (event) => { setSourceUrl(event.target.value); invalidateScan(); },
                  }),
                ),
                h(
                  "label",
                  { className: "checkline" },
                  h("input", {
                    type: "checkbox",
                    checked: includeChildren,
                    disabled: busy,
                    onChange: (event) => { setIncludeChildren(event.target.checked); invalidateScan(); },
                  }),
                  h("span", null, "包含子节点（递归扫描目录）"),
                ),
                !libraryMode && h(
                  "div",
                  { className: "field" },
                  h("label", { className: "label" }, "目标知识库"),
                  h(
                    "select",
                    {
                      className: "input",
                      value: targetLibraryId,
                      onChange: (event) => {
                        invalidateScan();
                        setTargetParentId("");
                        setTree([]);
                        setTargetLibraryId(event.target.value);
                      },
                    },
                    h("option", { value: "" }, "请选择目标知识库"),
                    libraries.map((library) =>
                      h("option", { key: library.id, value: library.id }, library.title),
                    ),
                  ),
                ),
                h(
                  "div",
                  { className: "notice" },
                  libraryMode
                    ? `当前目标库：${libraryContext?.context?.title ?? "当前知识库"}`
                    : "扫描使用所选目标知识库自己的飞书凭证。",
                ),
                h(
                  "div",
                  { className: "actions" },
                  h(
                    "button",
                    {
                      className: "btn primary",
                      disabled: busy || (!libraryMode && !targetLibraryId),
                      onClick: scanSource,
                    },
                    busy ? "扫描中…" : "扫描目录",
                  ),
                ),
                busy && h(
                  "p",
                  { className: "help" },
                  "正在递归扫描飞书目录树；目录较多时会并发读取多个子目录，请稍候。",
                ),
              )
            : step === 2
              ? h(
                  "div",
                  null,
                  h(
                    "div",
                    { className: "between", style: { marginBottom: 10 } },
                    h(
                      "div",
                      null,
                      h("b", null, scan?.root?.title ?? "扫描结果"),
                      h(
                        "div",
                        { className: "tiny muted" },
                        `共 ${scan?.summary?.total ?? 0} 项，可迁移 ${scan?.summary?.supported ?? 0} 项`,
                      ),
                    ),
                    scan?.summary?.truncated
                      ? h("span", { className: "pill warn" }, "已截断")
                      : null,
                  ),
                  scan?.summary?.truncated && h("p", { className: "notice warn" },
                    "部分子目录未能读取。可以迁移已找到的条目，任务会标记为部分完成。"),
                  scan?.unsupportedItems?.length
                    ? h(
                        "div",
                        { className: "notice warn" },
                        `不支持迁移（${scan.unsupportedItems.length} 项）：${scan.unsupportedItems.slice(0, 10)
                          .map(
                            (item) =>
                              `${item.title}（${item.type}${item.reason ? `：${item.reason}` : ""}）`,
                          )
                          .join("、")}`,
                      )
                    : null,
                  (scan?.items?.length ?? 0) > 0 && expandableParents.size > 0 && h(
                    "div",
                    { className: "actions", style: { marginBottom: "8px" } },
                    h("button", { className: "btn small", onClick: () => { setScanCollapsed(new Set(expandableParents)); setScanPage(1); } }, "折叠全部"),
                    h("button", { className: "btn small", onClick: () => { setScanCollapsed(new Set()); setScanPage(1); } }, "展开全部"),
                    h("span", { className: "help" }, `当前显示 ${supported.length} / ${scan?.items?.length ?? 0} 项`),
                  ),
                  supported.length === 0
                    ? h("div", { className: "empty" }, "没有可迁移的文档或表格")
                    : h(
                        "div",
                        { className: "tablewrap" },
                        h(
                          "table",
                          null,
                          h(
                            "thead",
                            null,
                            h(
                              "tr",
                              null,
                              ["选择", "标题", "类型", "源链接"].map(
                                (label) => h("th", { key: label }, label),
                              ),
                            ),
                          ),
                          h(
                            "tbody",
                            null,
                            supported.slice((currentScanPage - 1) * 50, currentScanPage * 50).map((item) =>
                              h(
                                "tr",
                                { key: item.token },
                                h(
                                  "td",
                                  null,
                                  h("input", {
                                    type: "checkbox",
                                    checked: selectedTokens.has(item.token),
                                    onChange: () => toggleSelected(item),
                                  }),
                                ),
                                h(
                                  "td",
                                  null,
                                  h(
                                    "div",
                                    {
                                      className: "scan-tree-title",
                                      style: { paddingLeft: `${(item.level ?? 0) * 16}px` },
                                    },
                                    expandableParents.has(item.token)
                                      ? h("button", {
                                          className: "btn small",
                                          style: { marginRight: "6px", minWidth: "24px", padding: "2px 6px" },
                                          title: scanCollapsed.has(item.token) ? "展开" : "折叠",
                                          onClick: () => {
                                            setScanCollapsed((current) => {
                                              const next = new Set(current);
                                              if (next.has(item.token)) next.delete(item.token);
                                              else next.add(item.token);
                                              return next;
                                            });
                                            setScanPage(1);
                                          },
                                        }, scanCollapsed.has(item.token) ? "▸" : "▾")
                                      : h("span", { style: { display: "inline-block", width: "24px" } }),
                                    h("span", null, item.title),
                                  ),
                                ),
                                h("td", { className: "small" }, item.type),
                                h(
                                  "td",
                                  { className: "small" },
                                  item.url
                                    ? h(
                                        "a",
                                        {
                                          href: item.url,
                                          target: "_blank",
                                          rel: "noopener noreferrer",
                                        },
                                        "打开",
                                      )
                                    : "—",
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                  supported.length > 50 && h("div", { className: "row" },
                    h("button", { className: "btn small", disabled: currentScanPage === 1, onClick: () => setScanPage(currentScanPage - 1) }, "上一页"),
                    h("span", null, `第 ${currentScanPage} / ${scanPageCount} 页`),
                    h("button", { className: "btn small", disabled: currentScanPage * 50 >= supported.length, onClick: () => setScanPage(currentScanPage + 1) }, "下一页"),
                  ),
                  h(
                    "div",
                    { className: "actions" },
                    h(
                      "button",
                      { className: "btn", onClick: () => setStep(1) },
                      "上一步",
                    ),
                    h(
                      "button",
                      {
                        className: "btn primary",
                        disabled: selectedCount === 0,
                        onClick: () => setStep(3),
                      },
                      `下一步（已选 ${selectedCount}）`,
                    ),
                  ),
                )
              : h(
                  "div",
                  null,
                  h(
                    "div",
                    { className: "field" },
                    h("label", { className: "label" }, "目标知识库"),
                    h(
                      "div",
                      { className: "notice" },
                      `目标知识库：${
                        libraryContext?.context?.title ??
                        libraries.find((library) => library.id === targetLibraryId)?.title ??
                        targetLibraryId ??
                        "未选择"
                      }`,
                    ),
                  ),
                  h(
                    "div",
                    { className: "field" },
                    h("label", { className: "label" }, "目标父节点"),
                    h(
                      "select",
                      {
                        className: "input",
                        value: targetParentId,
                        onChange: (event) =>
                          setTargetParentId(event.target.value),
                      },
                      h("option", { value: "" }, treeLoading ? "正在读取目录…" : "知识库根目录"),
                      treeOptions.map((node) => h("option", { key: node.id, value: node.id }, node.title)),
                    ),
                  ),
                  h(
                    "div",
                    { className: "notice" },
                    `将导入 ${selectedCount} 项；目标：${libraryContext?.context?.title ?? libraries.find((item) => item.id === targetLibraryId)?.title ?? "未选择"}`,
                  ),
                  libraryMode && h("p", { className: "help" }, "迁入后的可见范围由目标知识库决定。"),
                  h(
                    "div",
                    { className: "actions" },
                    h(
                      "button",
                      { className: "btn", onClick: () => setStep(2) },
                      "上一步",
                    ),
                    h(
                      "button",
                      {
                        className: "btn primary",
                        disabled: busy,
                        onClick: createJob,
                      },
                      busy ? "创建中…" : "确认并开始导入",
                    ),
                  ),
                ),
        ),
      );
    }

    function tasksPage() {
      return h(
        "div",
        { className: "stack" },
        h(
          "section",
          { className: "card card-pad" },
          h(
            "div",
            { className: "cardhead" },
            h(
              "div",
              null,
              h("h2", null, "导入任务"),
              h(
                "div",
                { className: "subtitle" },
                "暂停、继续、重跑失败项或查看详情",
              ),
            ),
          ),
          error ? h("div", { className: "notice bad", role: "alert" }, error) : null,
          jobTable(jobs),
        ),
      );
    }

    async function testCredentials() {
      await run(async () => {
        const result = await api("/settings/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(credentials.appId.trim() ? { appId: credentials.appId.trim() } : {}),
            ...(credentials.appSecret.trim() ? { appSecret: credentials.appSecret } : {}),
            ...(credentials.feishuUserToken.trim()
              ? { feishuUserToken: credentials.feishuUserToken }
              : {}),
          }),
        });
        setCredentialTest(result);
      }, "凭证测试完成");
    }

    async function applyPermissions() {
      if (!window.confirm(
        "将向企业管理员提交当前应用版本中尚未授权的全部 API 权限申请。管理员审核通过后才生效。继续？",
      )) return;
      const permissionUrl = feishuAppPage("auth");
      // Pre-open a tab during the click so a successful API call can navigate it
      // without being blocked by popup policy. Do NOT pass noopener here: with
      // noopener the browser returns null and we lose the handle, leaving a
      // blank tab that can never be navigated. Detach opener before navigating.
      const popup = permissionUrl
        ? window.open("about:blank", "_blank")
        : null;
      setBusy(true);
      try {
        const result = await api("/settings/apply", { method: "POST" });
        if (popup && permissionUrl) {
          popup.opener = null;
          popup.location.href = permissionUrl;
        } else if (permissionUrl) {
          window.open(permissionUrl, "_blank", "noopener,noreferrer");
        }
        notify(
          result?.message ?? "已提交全部权限申请，等待企业管理员审核",
          "success",
        );
      } catch (reason) {
        popup?.close();
        notify(
          reason instanceof Error ? reason.message : String(reason),
          "error",
        );
      } finally {
        setBusy(false);
      }
    }

    const feishuAppScopes = [
      ["docx:document:readonly", "读取飞书云文档正文块"],
      ["docs:document.content:read", "读取云文档正文内容"],
      ["drive:drive:readonly", "读取云空间文件、评论和素材"],
      ["drive:drive.metadata:readonly", "读取云空间文件元数据"],
      ["drive:file:download", "下载云空间文件、素材"],
      ["drive:export:readonly", "导出飞书表格为 XLSX"],
      ["docs:document:export", "导出云文档为 XLSX"],
      ["docs:document.comment:read", "读取云文档评论"],
      ["sheets:spreadsheet:readonly", "读取飞书电子表格结构和单元格"],
      ["wiki:wiki:readonly", "读取知识库节点"],
      ["wiki:node:read", "读取知识库子节点"],
      ["wiki:node:retrieve", "查询知识库节点信息"],
      ["contact:contact.base:readonly", "查询飞书通讯录用户"],
    ];
    const feishuUserScopes = [
      ["docs:document.media:download", "下载文档图片和附件（user token 用）"],
      ["wiki:space:read", "读取知识空间（user token 用）"],
      ["board:whiteboard:node:read", "读取画板并导出图片（user token 用）"],
      ["contact:user.base:readonly", "读取用户姓名等基础字段（user token 用）"],
    ];

    const permissionImportJson = JSON.stringify({
      scopes: {
        tenant: feishuAppScopes.map(([scope]) => scope),
        user: feishuUserScopes.map(([scope]) => scope),
      },
    }, null, 2);

    async function copyPermissionJson() {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(permissionImportJson);
        } else {
          const area = document.createElement("textarea");
          area.value = permissionImportJson;
          area.style.position = "fixed";
          area.style.opacity = "0";
          document.body.appendChild(area);
          area.select();
          const copied = document.execCommand("copy");
          document.body.removeChild(area);
          if (!copied) throw new Error("浏览器不允许复制");
        }
        notify("权限 JSON 已复制，可粘贴到飞书“批量导入权限”", "success");
      } catch (reason) {
        notify(reason instanceof Error ? reason.message : String(reason), "error");
      }
    }
    const feishuAppPermissionUrl = (scope, tokenType = "tenant") => {
      const appId = (settings?.appId || credentials.appId || "").trim();
      if (!appId) return "";
      const query = new URLSearchParams({ q: scope, token_type: tokenType });
      return `https://open.feishu.cn/app/${encodeURIComponent(appId)}/auth?${query.toString()}`;
    };
    const feishuAppPage = (page) => {
      const appId = (settings?.appId || credentials.appId || "").trim();
      if (!appId) return "";
      const suffix = page === "auth" ? "?token_type=tenant" : "";
      return `https://open.feishu.cn/app/${encodeURIComponent(appId)}/${page}${suffix}`;
    };
    const scopeRow = (tokenType) => ([scope, purpose]) =>
      h(
        "div",
        { className: "between small", style: { padding: "4px 0" } },
        h("span", null, h("code", null, scope), ` · ${purpose}`),
        feishuAppPermissionUrl(scope, tokenType)
          ? h(
              "a",
              {
                href: feishuAppPermissionUrl(scope, tokenType),
                target: "_blank",
                rel: "noopener noreferrer",
              },
              "去飞书开通",
            )
          : h("span", { className: "muted" }, "先填写 App ID"),
      );

    async function scanLegacySheets() {
      if (!legacyBase) {
        notify("请先选择目标知识库", "warning");
        return;
      }
      const requestId = ++legacyScanRequest.current;
      setLegacyBusy(true);
      try {
        const started = await legacyApi("/legacy-sheets/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deep: legacyDeep }),
        });
        if (requestId !== legacyScanRequest.current) return;
        setLegacyCandidatePage(1);
        setLegacyScan({ status: "running", scanId: started.scanId, libraryId: legacyLibraryId, candidates: [] });
        for (;;) {
          const state = await legacyApi(`/legacy-sheets/scan/${encodeURIComponent(started.scanId)}`);
          if (requestId !== legacyScanRequest.current) return;
          setLegacyScan(state);
          if (state.status === "done") {
            notify("旧内嵌表格扫描完成", "success");
            return;
          }
          if (state.status === "failed") throw new Error(state.error || "扫描失败");
          if (state.status === "cancelled") {
            notify("旧内嵌表格扫描已取消", "info");
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      } catch (reason) {
        if (requestId === legacyScanRequest.current)
          notify(reason instanceof Error ? reason.message : String(reason), "error");
      } finally {
        if (requestId === legacyScanRequest.current) setLegacyBusy(false);
      }
    }

    async function cancelLegacyScan() {
      if (!legacyScan?.scanId) return;
      try {
        await legacyApi(`/legacy-sheets/scan/${encodeURIComponent(legacyScan.scanId)}/cancel`, {
          method: "POST",
        });
      } catch (reason) {
        notify(reason instanceof Error ? reason.message : String(reason), "error");
      }
    }

    async function rebuildLegacy(candidate) {
      if (!legacyBase) {
        notify("请先选择目标知识库", "warning");
        return;
      }
      const missing = candidate.missingLegacyChildIds?.length ?? 0;
      const warning = candidate.requiresConfirmation
        ? `\n\n该候选需要人工确认：${missing ? `有 ${missing} 个旧表格链接目标已不存在；` : ""}目标子树内存在未映射的 spreadsheet。确认后才继续。`
        : "";
      if (!window.confirm(
        `将把旧目标“${candidate.targetTitle}”及其旧内嵌表格移入回收站，并重新创建迁移任务。\n旧目标 ID：${candidate.targetResourceId}\n父节点 ID：${candidate.targetParentId ?? "根目录"}\n源文档 token：${candidate.sourceObjectToken}\n旧任务：${candidate.jobId ?? "未知"}；重建后将标记为已由重建替代，不能继续。\n源飞书文档不会修改。${warning}`,
      )) return;
      const requestId = legacyScanRequest.current;
      setLegacyBusy(true);
      try {
        const result = await legacyApi("/legacy-sheets/rebuild", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceObjectToken: candidate.sourceObjectToken,
            sourceObjectType: candidate.sourceObjectType,
            targetResourceId: candidate.targetResourceId,
            confirmIncomplete: candidate.requiresConfirmation === true,
          }),
        });
        setLegacyScan((current) => current ? {
          ...current,
          candidates: (current.candidates ?? []).filter(
            (entry) => entry.targetResourceId !== candidate.targetResourceId,
          ),
        } : current);
        notify(`已创建重建任务 ${result.migrateJobId}`, "success");
        void loadJobs();
      } catch (reason) {
        if (requestId === legacyScanRequest.current)
          notify(reason instanceof Error ? reason.message : String(reason), "error");
      } finally {
        if (requestId === legacyScanRequest.current) setLegacyBusy(false);
      }
    }

    async function rebuildAllLegacy() {
      if (!legacyBase || legacyActive || busy) return;
      const pending = [...(legacyScan?.candidates ?? [])];
      if (pending.length === 0) return;
      const needsConfirmation = pending.filter((candidate) => candidate.requiresConfirmation).length;
      if (!window.confirm(
        `将逐一清理并重建 ${pending.length} 个候选：旧目标和旧内嵌表格移入回收站，删除旧 mapping，并为每个候选创建新的迁移任务。${needsConfirmation ? `其中 ${needsConfirmation} 个候选需要人工确认，已一并确认。` : ""}\n\n源飞书文档不会修改；旧任务的评论、权限和手工编辑不会迁移。继续？`,
      )) return;
      const requestId = legacyScanRequest.current;
      setLegacyBusy(true);
      let rebuilt = 0;
      try {
        for (const candidate of pending) {
          if (requestId !== legacyScanRequest.current) return;
          await legacyApi("/legacy-sheets/rebuild", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sourceObjectToken: candidate.sourceObjectToken,
              sourceObjectType: candidate.sourceObjectType,
              targetResourceId: candidate.targetResourceId,
              confirmIncomplete: candidate.requiresConfirmation === true,
            }),
          });
          rebuilt += 1;
          setLegacyScan((current) => current ? {
            ...current,
            candidates: (current.candidates ?? []).filter(
              (entry) => entry.targetResourceId !== candidate.targetResourceId,
            ),
          } : current);
        }
        notify(`已创建 ${rebuilt} 个重建任务`, "success");
        await loadJobs();
      } catch (reason) {
        if (requestId === legacyScanRequest.current)
          notify(
            `已完成 ${rebuilt} 个，后续失败：${reason instanceof Error ? reason.message : String(reason)}`,
            "error",
          );
      } finally {
        if (requestId === legacyScanRequest.current) setLegacyBusy(false);
      }
    }

    function legacyPage() {
      const candidates = legacyScan?.candidates ?? [];
      const pageSize = 20;
      const totalPages = Math.max(1, Math.ceil(candidates.length / pageSize));
      const currentPage = Math.min(legacyCandidatePage, totalPages);
      const pageCandidates = candidates.slice(
        (currentPage - 1) * pageSize,
        currentPage * pageSize,
      );
      return h(
        "div",
        { className: "stack" },
        h(
          "section",
          { className: "card card-pad" },
          h("h2", null, "旧内嵌表格"),
          !libraryMode && h(
            "div",
            { className: "field" },
            h("label", { className: "label" }, "目标知识库"),
            h(
              "select",
              {
                className: "input",
                value: targetLibraryId,
                onChange: (event) => setTargetLibraryId(event.target.value),
              },
              h("option", { value: "" }, "请选择目标知识库"),
              libraries.map((entry) =>
                h("option", { key: entry.id, value: entry.id }, entry.title),
              ),
            ),
          ),
          h(
            "p",
            { className: "subtitle" },
            "识别旧版迁移创建的外部内嵌表格；扫描后需人工确认，再执行清理重建。",
          ),
          h(
            "div",
            { className: "notice" },
            "先扫描目标库和旧目标正文链接。旧表格是旧目标的同级节点，不是子节点；结果需确认后再进入重建。",
          ),
          h(
            "div",
            { className: "actions", style: { marginBottom: "12px" } },
            h(
              "label",
              { className: "help", style: { display: "flex", alignItems: "center", gap: "6px" } },
              h("input", {
                type: "checkbox",
                checked: legacyDeep,
                disabled: legacyActive,
                onChange: (event) => {
                  setLegacyDeep(!!event.target.checked);
                  setLegacyScan(null);
                  setLegacyCandidatePage(1);
                },
              }),
              "深度扫描（读取全部已映射目标正文，较慢）",
            ),
            h(
              "button",
              { className: "btn primary", disabled: legacyActive || busy, onClick: () => void scanLegacySheets() },
              legacyActive ? "扫描中…" : "扫描旧内嵌表格",
            ),
            candidates.length > 0 && h(
              "button",
              {
                className: "btn danger",
                disabled: legacyActive || busy,
                onClick: () => void rebuildAllLegacy(),
              },
              `一键清理重建（${candidates.length}）`,
            ),
            legacyScan?.status === "running" && h(
              "button",
              { className: "btn", disabled: busy || !legacyActive, onClick: () => void cancelLegacyScan() },
              "取消扫描",
            ),
          ),
          legacyScan && h(
            "div",
            { className: "notice" },
            legacyScan.status === "running"
              ? `扫描中：已读取 ${legacyScan.readTargets ?? 0}/${legacyScan.totalTargets ?? 0} 个目标正文。`
              : legacyScan.status === "failed"
                ? `扫描失败：${legacyScan.error ?? "未知错误"}`
                : legacyScan.status === "cancelled"
                  ? "扫描已取消。"
                  : `已扫描 ${legacyScan.scannedMappings} 条映射、${legacyScan.treeNodes} 个目标库节点；读取 ${legacyScan.readTargets} 个正文，找出 ${legacyScan.candidates?.length ?? 0} 个候选${legacyScan.deep ? "（深度扫描）" : "（按可疑父节点筛选）"}。${legacyScan.unreadableTargets ? ` 有 ${legacyScan.unreadableTargets} 个正文读取失败，结果可能不完整。` : ""}`,
          ),
          legacyScan?.status === "done" && candidates.length === 0
            ? h("p", { className: "help" }, "没有发现需要处理的旧内嵌表格。")
            : h(
                "div",
                { className: "tablewrap" },
                h(
                  "table",
                  null,
                  h(
                    "thead",
                    null,
                    h("tr", null,
                      h("th", null, "目标文档"),
                      h("th", null, "源文档 token"),
                      h("th", null, "旧内嵌表格"),
                      h("th", null, "识别方式"),
                      h("th", null, "状态"),
                      h("th", null, "操作"),
                    ),
                  ),
                  h(
                    "tbody",
                    null,
                    pageCandidates.map((candidate) =>
                      h(
                        "tr",
                        { key: candidate.targetResourceId },
                        h("td", null, candidate.targetTitle),
                        h("td", null,
                          candidate.sourceObjectTitle
                            ? h("div", null, candidate.sourceObjectTitle, " ", h("code", null, candidate.sourceObjectToken))
                            : h("code", null, candidate.sourceObjectToken),
                        ),
                        h("td", null,
                          candidate.legacyChildTitles?.length
                            ? candidate.legacyChildTitles.join("、")
                            : `${candidate.legacyChildIds.length} 个旧表格`,
                        ),
                        h("td", null, candidate.match === "content-link" ? "旧目标正文链接" : candidate.match),
                        h("td", null, candidate.requiresConfirmation ? "需人工确认" : "已识别"),
                        h("td", null,
                          h("button", {
                            className: "btn small",
                            disabled: legacyActive || busy,
                            onClick: () => void rebuildLegacy(candidate),
                          }, "清理并重建"),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
          candidates.length > 0 && h(
            "div",
            { className: "actions", style: { marginTop: "10px" } },
            h("button", { className: "btn small", disabled: currentPage === 1, onClick: () => setLegacyCandidatePage(currentPage - 1) }, "上一页"),
            h("span", { className: "help" }, `第 ${currentPage} / ${totalPages} 页，共 ${candidates.length} 个候选`),
            h("button", { className: "btn small", disabled: currentPage >= totalPages, onClick: () => setLegacyCandidatePage(currentPage + 1) }, "下一页"),
          ),
        ),
      );
    }

    function credentialsPage() {
      return h(
        "div",
        { className: "stack" },
        h(
          "section",
          { className: "card card-pad" },
          h("h2", null, "凭证与授权"),
          h(
            "p",
            { className: "subtitle" },
            "凭证由宿主插件凭证服务保存，页面只显示配置状态。",
          ),
          h(
            "div",
            { className: "notice" },
            `当前知识库：${libraryContext?.context?.title ?? "当前知识库"}。此处凭证只用于该知识库的飞书读取；Doca写入仍使用当前用户的登录会话。`,
          ),
          h(
            "div",
            { className: "notice" },
            `当前知识库飞书认证：${settings?.feishuAuthMode === "app" ? "应用凭证" : settings?.feishuTokenConfigured ? "user token" : "未配置"}。`,
          ),
          h(
            "div",
            { className: "field" },
            h("label", { className: "label" }, "飞书 App ID"),
            h("input", {
              className: "input",
              value: credentials.appId,
              placeholder: "cli_xxx",
              onChange: (event) =>
                setCredentials({ ...credentials, appId: event.target.value }),
            }),
          ),
          h(
            "div",
            { className: "field" },
            h("label", { className: "label" }, "飞书 App Secret"),
            h("input", {
              className: "input",
              type: "password",
              value: credentials.appSecret,
              placeholder: settings?.appSecretConfigured
                ? "已配置，留空保持不变"
                : "填写 App Secret",
              onChange: (event) =>
                setCredentials({ ...credentials, appSecret: event.target.value }),
            }),
            h("div", { className: "help" }, "配置 App ID/Secret 后自动换取 tenant token，无需每 2 小时更新用户 token。"),
          ),
          h(
            "div",
            { className: "notice" },
            h("strong", null, "飞书应用权限"),
            h("div", { className: "help" },
              "飞书不支持通过链接自动开通应用权限。点击下方入口打开权限管理，由应用管理员逐项开通。",
            ),
            h(
              "div",
              { className: "actions", style: { margin: "8px 0" } },
              feishuAppPage("auth")
                ? h(
                    "a",
                    {
                      className: "btn primary",
                      href: feishuAppPage("auth"),
                      target: "_blank",
                      rel: "noopener noreferrer",
                    },
                    "打开飞书权限管理",
                  )
                : h("span", { className: "muted" }, "先填写 App ID"),
              h(
                "button",
                {
                  className: "btn",
                  disabled: busy,
                  onClick: () => void copyPermissionJson(),
                },
                "复制权限 JSON",
              ),
            ),
            h("div", { className: "help" },
              "应用凭证模式请先在飞书开放平台的“应用身份权限 tenant_access_token”页签开通；user_access_token 回退对应“用户身份权限 user_access_token”页签。只开通权限还不够，应用还必须被加入目标文档或知识库，才能读取内容。",
            ),
            h("div", { className: "section-label" }, "应用身份权限（tenant_access_token）"),
            ...feishuAppScopes.map(scopeRow("tenant")),
            h("div", { className: "section-label", style: { marginTop: "12px" } }, "用户身份权限（user_access_token）"),
            ...feishuUserScopes.map(scopeRow("user")),
          ),
          h(
            "div",
            { className: "notice" },
            h("strong", null, "知识库自助迁移"),
            h("div", null, "知识库所有者和管理者可从设置页发起。飞书读取使用站点配置的凭证，Doca写入使用发起人的登录会话。"),
          ),
          h(
            "div",
            { className: "field" },
            h("label", { className: "label" }, "飞书 user_access_token（可选，应用无权读取来源时作为回退）"),
            h("input", {
              className: "input",
              type: "password",
              value: credentials.feishuUserToken,
              onChange: (event) =>
                setCredentials({
                  ...credentials,
                  feishuUserToken: event.target.value,
                }),
            }),
          ),
          h(
            "div",
            { className: "tiny muted" },
            "不填时，来源文档需要授权给飞书应用；填写且有效时，可作为应用凭证无权读取来源时的回退。",
          ),
          h(
            "div",
            { className: "row" },
            h(
              "button",
              {
                className: "btn primary",
                disabled:
                  busy ||
                  (!credentials.feishuUserToken.trim() &&
                    !(
                      credentials.appId.trim() &&
                      (credentials.appSecret.trim() ||
                        settings?.appSecretConfigured)
                    )),
                onClick: saveCredentials,
              },
              "保存凭证",
            ),
            settings?.feishuTokenConfigured
              ? h(
                  "button",
                  {
                    className: "btn",
                    disabled: busy,
                    onClick: clearFeishuUserToken,
                  },
                  "清除 user_access_token",
                )
              : null,
            h(
              "button",
              {
                className: "btn",
                disabled: busy,
                onClick: testCredentials,
              },
              "测试凭证",
            ),
          ),
          credentialTest
            ? h(
                "div",
                { className: "stack" },
                h("div", { className: "subtitle" },
                  `测试时间：${credentialTest.checkedAt ?? ""}`),
                ...(credentialTest.checks ?? []).map((check) =>
                  h(
                    "div",
                    {
                      className: `notice ${check.status === "failed" ? "bad" : check.status === "warning" ? "warn" : ""}`,
                    },
                    h("strong", null, `${check.label}：${check.status}`),
                    h("div", null, check.message),
                    check.expiresAt
                      ? h("div", { className: "help" }, `过期时间：${check.expiresAt}`)
                      : null,
                    check.principal
                      ? h("div", { className: "help" }, `人员：${check.principal}`)
                      : null,
                  ),
                ),
              )
            : null,
        ),
      );
    }

    function detailPage() {
      if (!job) return h("div", { className: "empty" }, "请选择任务");
      const failures = items.filter((item) => item.status === "failed");
      const manualErrorCodes = new Set([
        "RECONCILIATION_REQUIRED",
        "TARGET_RESERVED",
      ]);
      const retryableFailures = failures.filter(
        (item) => !manualErrorCodes.has(item.errorCode),
      );
      const filteredItems =
        itemFilter === "all"
          ? items
          : items.filter((item) => item.status === itemFilter);
      const pageCount = Math.max(1, Math.ceil(filteredItems.length / itemsPerPage));
      const currentPage = Math.min(itemPage, pageCount);
      const pageItems = filteredItems.slice(
        (currentPage - 1) * itemsPerPage,
        currentPage * itemsPerPage,
      );
      const itemFilterSelect = h(
        "select",
        {
          value: itemFilter,
          "aria-label": "筛选条目状态",
          onChange: (event) => {
            setItemFilter(event.target.value);
            setItemPage(1);
          },
        },
        h("option", { value: "all" }, `全部 (${items.length})`),
        h("option", { value: "failed" }, `失败 (${failures.length})`),
        h("option", { value: "succeeded" }, `成功 (${items.filter((item) => item.status === "succeeded").length})`),
        h("option", { value: "queued" }, `待执行 (${items.filter((item) => item.status === "queued").length})`),
        h("option", { value: "running" }, `迁移中 (${items.filter((item) => item.status === "running").length})`),
        h("option", { value: "skipped" }, `跳过/复用 (${items.filter((item) => item.status === "skipped").length})`),
      );
      const pagination = h(
        "div",
        { className: "row" },
        h(
          "span",
          { className: "subtitle" },
          `${filteredItems.length} 条${
            itemFilter === "all" ? "" : ` / 共 ${items.length} 条`
          } · 第 ${currentPage} / ${pageCount} 页`,
        ),
        h(
          "select",
          {
            value: itemsPerPage,
            "aria-label": "每页条数",
            onChange: (event) => {
              setItemsPerPage(Number(event.target.value));
              setItemPage(1);
            },
          },
          ...[20, 50, 100, 200].map((size) =>
            h("option", { value: size, key: size }, `每页 ${size} 条`),
          ),
        ),
        h(
          "button",
          {
            className: "btn small",
            disabled: currentPage <= 1,
            onClick: () => setItemPage(currentPage - 1),
          },
          "上一页",
        ),
        h(
          "button",
          {
            className: "btn small",
            disabled: currentPage >= pageCount,
            onClick: () => setItemPage(currentPage + 1),
          },
          "下一页",
        ),
      );
      const commentPageCount = Math.max(1, Math.ceil(comments.length / commentsPerPage));
      const currentCommentPage = Math.min(commentPage, commentPageCount);
      const commentItems = comments.slice(
        (currentCommentPage - 1) * commentsPerPage,
        currentCommentPage * commentsPerPage,
      );
      const commentPagination = h(
        "div",
        { className: "row" },
        h(
          "span",
          { className: "subtitle" },
          `${comments.length} 条 · 第 ${currentCommentPage} / ${commentPageCount} 页`,
        ),
        h(
          "select",
          {
            value: commentsPerPage,
            "aria-label": "评论每页条数",
            onChange: (event) => {
              setCommentsPerPage(Number(event.target.value));
              setCommentPage(1);
            },
          },
          ...[20, 50, 100].map((size) =>
            h("option", { value: size, key: size }, `每页 ${size} 条`),
          ),
        ),
        h(
          "button",
          {
            className: "btn small",
            disabled: currentCommentPage <= 1,
            onClick: () => setCommentPage(currentCommentPage - 1),
          },
          "上一页",
        ),
        h(
          "button",
          {
            className: "btn small",
            disabled: currentCommentPage >= commentPageCount,
            onClick: () => setCommentPage(currentCommentPage + 1),
          },
          "下一页",
        ),
      );
      return h(
        "div",
        { className: "stack" },
        h(
          "div",
          { className: "pagehead" },
          h(
            "div",
            null,
            h("h1", null, "导入任务详情"),
            h("p", null, `${job.sourceObjectTitle} → ${job.targetLibraryId}`),
          ),
          h(
            "div",
            { className: "actions" },
            h(
              "button",
              {
                className: "btn",
                onClick: () => {
                  ++activeDetail.current;
                  ++commentRequest.current;
                  setPage("tasks");
                  void loadJobs();
                },
              },
              "返回任务",
            ),
            h("button", { className: "btn", disabled: busy || detailLoading, onClick: () => openJob(job, true) }, "刷新进度"),
            h(
              "button",
              {
                className: "btn",
                disabled: busy,
                onClick: () => jobAction(job, "pause"),
              },
              "暂停",
            ),
            h(
              "button",
              {
                className: "btn",
                disabled: busy,
                onClick: () => jobAction(job, "resume"),
              },
              "继续",
            ),
            failures.length > 0
              ? h(
                  "button",
                  {
                    className: "btn",
                    disabled: busy || detailLoading,
                    title:
                      "清理所有失败条目的目标文档并重新排队；不处理成功、已复用和跳过条目",
                    onClick: () => clearFailedTargets(job, failures.length),
                  },
                  `一键清理目标（${failures.length}）`,
                )
              : null,
            retryableFailures.length > 0
              ? h(
                  "button",
                  {
                    className: "btn",
                    disabled: busy,
                    title:
                      "只重置 failed 条目并启动任务；blocked 任务请先修复阻断原因，queued/running 可直接重跑",
                    onClick: () => jobAction(job, "retry-failed"),
                  },
                  "重跑失败项",
                )
              : null,
          ),
        ),
        (job.errorMessage || job.scanTruncated) && h("p", { className: "notice warn" },
          job.errorMessage ?? "来源扫描不完整，仅处理扫描到并选中的条目。"),
        detailLoading && h("p", { role: "status" }, "正在读取任务明细…"),
        detailError && h("p", { role: "alert", className: "notice bad" }, detailError),
        job.migrateJobStatus === "blocked"
          ? h(
              "div",
              { className: "notice warn" },
              "任务已阻断：先修复凭证/权限或核对目标文档，再点“继续”。“重跑失败项”只重置可自动重试的 failed 条目；queued/running 时可直接重跑。",
            )
          : null,
        failures.length > 0 && retryableFailures.length === 0
          ? h(
              "div",
              { className: "notice warn" },
              "当前失败项需要人工处理：可在上方点“一键清理目标”清理所有失败目标，或在条目行选择“确认目标”（内容完整）或“清理目标”（内容为空/缺失）后重跑。",
            )
          : null,
        h(
          "div",
          { className: "grid four" },
          h(Stat, {
            label: "总条目",
            value: job.totalItemCnt,
            foot: "计划",
            active: itemFilter === "all",
            onClick: () => {
              setItemFilter("all");
              setItemPage(1);
            },
          }),
          h(Stat, {
            label: "成功",
            value: job.succeededItemCnt,
            foot: "已完成",
            tone: "green",
            active: itemFilter === "succeeded",
            onClick: () => {
              setItemFilter("succeeded");
              setItemPage(1);
            },
          }),
          h(Stat, {
            label: "失败",
            value: job.failedItemCnt,
            foot: "需处理",
            tone: "red",
            active: itemFilter === "failed",
            onClick: () => {
              setItemFilter("failed");
              setItemPage(1);
            },
          }),
          h(Stat, {
            label: "跳过/复用",
            value: job.skippedItemCnt,
            foot: "已有映射",
            active: itemFilter === "skipped",
            onClick: () => {
              setItemFilter("skipped");
              setItemPage(1);
            },
          }),
        ),
        h(
          "section",
          { className: "card card-pad" },
          h(
            "div",
            { className: "cardhead" },
            h("h2", null, "条目结果"),
            h("div", { className: "row" }, itemFilterSelect, pagination),
          ),
          h(
            "div",
            { className: "tablewrap" },
            h(
              "table",
              null,
              h(
                "thead",
                null,
                h(
                  "tr",
                  null,
                  [
                    "标题",
                    "层级",
                    "类型",
                    "状态",
                    "统计",
                    "目标文档",
                    "错误",
                    "操作",
                  ].map((label) => h("th", { key: label }, label)),
                ),
              ),
              h(
                "tbody",
                null,
                pageItems.map((item) =>
                  h(
                    "tr",
                    { key: item.migrateItemId },
                    h("td", null, h("b", null, item.sourceObjectTitle)),
                    h("td", { className: "small" }, String(item.level ?? 0)),
                    h("td", { className: "small" }, item.sourceObjectType),
                    h("td", null, statusPill(item.status)),
                    h(
                      "td",
                      { className: "small" },
                      item.status === "succeeded"
                        ? `${item.stats?.blockCnt ?? 0} 块 / ${item.stats?.imageCnt ?? 0} 图 / ${item.stats?.commentCnt ?? 0} 评论${
                            item.notes?.length
                              ? ` / ${item.notes.length} 项未迁移`
                              : ""
                          }`
                        : "—",
                    ),
                    h(
                      "td",
                      { className: "small" },
                      item.resourceId
                        ? h(
                            "div",
                            null,
                            h(
                              "a",
                              {
                                href: `/#/r/${encodeURIComponent(item.resourceId)}`,
                                target: "_blank",
                                rel: "noopener noreferrer",
                              },
                              "打开文档",
                            ),
                            h(
                              "div",
                              {
                                className: "tiny muted",
                                title: item.resourceId,
                              },
                              "ID ",
                              item.resourceId.slice(0, 8),
                              "…",
                            ),
                          )
                        : "—",
                    ),
                    h(
                      "td",
                      { className: "small" },
                      item.errorCode
                        ? h(
                            "span",
                            {
                              className: "red",
                              title: item.errorMessage ?? "",
                              style: {
                                display: "inline-block",
                                maxWidth: 360,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                verticalAlign: "bottom",
                              },
                            },
                            errorSummary(item),
                          )
                        : item.notes?.length
                          ? h(
                              "span",
                              {
                                className: "amber",
                                title: item.notes
                                  .map((note) => note.title)
                                  .join("；"),
                                style: {
                                  display: "inline-block",
                                  maxWidth: 360,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                  verticalAlign: "bottom",
                                },
                              },
                              `提示：${item.notes
                                .map((note) => note.title)
                                .join("；")}`,
                            )
                          : "—",
                    ),
                    h(
                      "td",
                      null,
                      item.status === "skipped" ||
                      (item.status === "failed" &&
                        ["RECONCILIATION_REQUIRED", "TARGET_RESERVED"].includes(
                          item.errorCode,
                        ))
                        ? h(
                            "div",
                            { className: "row" },
                            item.status === "failed" &&
                            ["RECONCILIATION_REQUIRED", "TARGET_RESERVED"].includes(
                              item.errorCode,
                            )
                              ? h(
                                  "button",
                                  {
                                    className: "btn small",
                                    title:
                                      "内容已完整：输入目标文档 ID，复用已有文档",
                                    onClick: () => confirmTarget(job, item),
                                  },
                                  "确认目标",
                                )
                              : null,
                            item.status === "failed" &&
                            ["RECONCILIATION_REQUIRED", "TARGET_RESERVED"].includes(
                              item.errorCode,
                            )
                              ? h(
                                  "button",
                                  {
                                    className: "btn small",
                                    title:
                                      "内容不完整但仍要计入成功：标记完成，并在目标文档追加一条核对说明",
                                    onClick: () => confirmTarget(job, item, true),
                                  },
                                  "确认（不完整）",
                                )
                              : null,
                            h(
                              "button",
                              {
                                className: "btn small",
                                title:
                                  "内容为空/不完整：删除旧文档、清来源 mapping 后重跑",
                                onClick: () => resetTarget(job, item),
                              },
                              "清理目标",
                            ),
                          )
                        : null,
                    ),
                  ),
                ),
              ),
            ),
            filteredItems.length === 0
              ? !detailLoading && !detailError && h("div", { className: "empty" }, itemFilter === "all" ? "暂无条目" : "当前筛选没有条目")
              : pagination,
          ),
        ),
        !commentsLoaded && h("button", { className: "btn", disabled: commentsBusy || detailLoading, onClick: () => loadComments(job) },
          commentsBusy ? "正在读取评论…" : "查看评论记录"),
        commentsLoaded && comments.length === 0 && h("p", { className: "empty" }, "暂无评论记录"),
        comments.length > 0
          ? h(
              "section",
              { className: "card card-pad" },
              h(
                "div",
                { className: "cardhead" },
                h("h2", null, "评论记录"),
                commentPagination,
              ),
              h(
                "div",
                { className: "list" },
                commentItems.map((comment) =>
                  h(
                    "div",
                    {
                      key: comment.sourceCommentId,
                      className: "between small",
                      style: {
                        padding: "6px 0",
                        borderBottom: "1px solid #edf1f6",
                      },
                    },
                    h(
                      "span",
                      null,
                      `${comment.displayNo}. ${comment.authorName ?? "未知用户"}`,
                    ),
                    h(
                      "span",
                      { className: "muted" },
                      `${comment.replyCnt} 条回复`,
                    ),
                  ),
                ),
              ),
              commentPagination,
            )
          : null,
      );
    }

    if (!libraryMode && adminAccess === null)
      return h("p", { role: "status" }, "正在检查迁移管理权限…");
    if (!libraryMode && !adminAccess)
      return h("p", { role: "alert" }, "请从你有管理权限的知识库设置页发起迁移。");
    if (libraryMode && !libraryReady)
      return h("p", { role: libraryContext?.error ? "alert" : "status" },
        libraryContext?.error ?? "正在检查迁移权限…");

    const content =
      page === "home"
        ? homePage()
        : page === "new"
          ? newPage()
          : page === "tasks"
            ? tasksPage()
            : page === "credentials"
              ? credentialsPage()
              : page === "legacy"
                ? legacyPage()
                : detailPage();

    return h(
      "div",
      { className: "plugin-feishu-migrate" },
      h("style", null, styles),
      h(
        "div",
        {
          className: "content",
          style: { padding: 0, maxWidth: 1280, margin: "0 auto" },
        },
        page !== "detail" ? header() : null,
        h(
          "div",
          { className: "tabs", style: { padding: "0 0 12px" } },
          navItems.map(([id, label]) =>
            h(
              "button",
              {
                key: id,
                className: `tab ${page === id ? "active" : ""}`,
                disabled: busy,
                onClick: () => {
                  if (page === "detail") { ++activeDetail.current; ++commentRequest.current; }
                  setPage(id);
                },
              },
              label,
            ),
          ),
        ),
        content,
      ),
    );
  }

  return Panel;
}

function LibraryMigrationButton({ host, resource }) {
  const React = host.React;
  const h = React.createElement;
  const id = resource?.id;
  const role = resource?.role;
  if (!id || (role !== "owner" && role !== "manager")) return null;
  return h("button", {
    type: "button",
    className: "library-migration-button",
    onClick: () => host.navigate(`/plugins/${pluginId}/feishu-migrate/library/${encodeURIComponent(id)}`),
  }, "飞书迁移");
}

export default async function (host) {
  const Panel = component(host);
  return {
    manifest: {
      pluginId,
      version: "0.1.164",
      targets: ["web"],
      adminPanels: [`${pluginId}.panel`],
    },
    messages: [{ id: `${pluginId}.messages`, pluginId, messages }],
    views: [
      {
        id: `${pluginId}.library-settings-view`,
        pluginId,
        title: { zh: "飞书迁移", en: "Feishu migration" },
        supportedContexts: ["library"],
        render: (context) =>
          context.resource
            ? host.React.createElement(LibraryMigrationButton, {
                host,
                resource: context.resource,
              })
            : null,
      },
    ],
    placements: [
      {
        id: `${pluginId}.library-settings-placement`,
        pluginId,
        slot: "library.settings.actions",
        viewId: `${pluginId}.library-settings-view`,
        conditions: { resourceKinds: ["library"] },
      },
    ],
    routes: [
      {
        id: `${pluginId}.library-page`,
        pluginId,
        path: `/plugins/${pluginId}/feishu-migrate/library/:libraryId`,
        render: (_context, match) => host.React.createElement(Panel, {
          key: match.params.libraryId,
          libraryId: match.params.libraryId,
        }),
      },
      {
        id: `${pluginId}.page`,
        pluginId,
        path: `/plugins/${pluginId}/feishu-migrate`,
        render: () => host.React.createElement(Panel),
      },
    ],
    adminPanels: [
      {
        id: `${pluginId}.panel`,
        pluginId,
        tab: "feishu-migrate",
        group: "system",
        labelKey: "doca.feishu-migrate.label",
        render: () => host.React.createElement(Panel),
      },
    ],
  };
}
