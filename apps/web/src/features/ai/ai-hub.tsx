import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  Image,
  MessageSquare,
  Network,
  Plus,
  RefreshCw,
  ScanText,
  Server,
  Waypoints,
} from "lucide-react";
import { htmlLang, type MessageKey } from "@doca/i18n";
import type {
  HubBinding,
  HubCatalogModel,
  HubSlot,
} from "@core/modules/ai/hub.js";
import { useI18n } from "@web/shared/i18n.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { HubEntryDialog, type HubEntryInitial } from "./hub-entry.js";
import { HubCatalogBrowser } from "./hub-catalog.js";
import { HubAssignment } from "./hub-assignment.js";
import {
  gatewayNames,
  hubApi,
  hubError,
  operationsPath,
  running,
  slots,
  type Diagnostics,
  type HubCatalog,
  type Operation,
} from "./hub-client.js";
import "./ai-hub.css";

const icons = {
  chat: MessageSquare,
  embedding: Waypoints,
  rerank: ArrowDownWideNarrow,
  vision: Image,
  search_summary: ScanText,
};
type Data = {
  catalog: HubCatalog;
  diagnostics: Diagnostics;
  operations: Operation[];
};
type Action =
  | { kind: "cancel" | "cleanup"; op: Operation }
  | { kind: "discover"; model: HubCatalogModel };
type Editor =
  | { kind: "assign"; slot: HubSlot; binding: HubBinding }
  | { kind: "add"; initial: HubEntryInitial }
  | Action;

function Confirmation({
  action,
  close,
  refresh,
  conflict,
  add,
}: {
  action: Action;
  close: () => void;
  refresh: () => void;
  conflict: () => void;
  add: (initial: HubEntryInitial) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const cancel = action.kind === "cancel";
  const label =
    action.kind === "discover"
      ? "aiHub.discover"
      : cancel
        ? "aiHub.cancelRebuild"
        : "aiHub.cleanup";
  async function confirm() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      if (action.kind === "discover") {
        const { id, origin, basePath, provider, gateway } = action.model;
        const result = await hubApi<{
          models: { id: string }[];
          truncated: boolean;
        }>("/discover", "POST", { modelId: id }, controller.signal);
        if (!controller.signal.aborted)
          add({
            source: "gateway",
            gateway,
            origin,
            basePath,
            provider,
            discovered: result.models.map((m) => m.id),
            truncated: result.truncated,
          });
      } else {
        const path =
          operationsPath + "/" + encodeURIComponent(action.op.operationId);
        if (cancel)
          await hubApi(path + "/cancel", "POST", undefined, controller.signal);
        else
          await hubApi(
            path + "/retained",
            "DELETE",
            { confirm: true },
            controller.signal,
          );
        if (!controller.signal.aborted) refresh();
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      if (hubError(e) === "aiHub.conflict") conflict();
      else setError(hubError(e));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <Dialog
      className="hub-confirm-dialog modal-compact"
      title={t(label)}
      close={() => {
        if (!busy || action.kind === "discover") close();
      }}
    >
      {action.kind === "discover" ? (
        <>
          <strong>{action.model.alias}</strong>
          <div>
            {action.model.origin}
            {action.model.basePath}
          </div>
          <p>{t("aiHub.discoverHelp")}</p>
        </>
      ) : (
        <>
          <p>{t(cancel ? "aiHub.cancelHelp" : "aiHub.cleanupHelp")}</p>
          <code>{action.op.operationId}</code>
        </>
      )}
      {error && (
        <div className="hub-warning" role="alert">
          {t(error)}
        </div>
      )}
      <footer>
        <button disabled={busy && action.kind !== "discover"} onClick={close}>
          {t("common.cancel")}
        </button>
        <button
          disabled={busy}
          className="primary"
          onClick={() => void confirm()}
        >
          {t(busy ? "common.loading" : label)}
        </button>
      </footer>
    </Dialog>
  );
}

function Rebuilds({
  data,
  disabled,
  edit,
}: {
  data: Data;
  disabled: boolean;
  edit: (action: Action) => void;
}) {
  const { t, locale } = useI18n();
  const { operations, catalog } = data;
  if (!operations.length) return null;
  const active = operations.some(running);
  return (
    <section className="hub-operations">
      <div className="ai-section-heading">
        <h3>{t("aiHub.history")}</h3>
      </div>
      <div className="hub-list">
        {operations.map((op) => {
          const target = catalog.models.find((m) => m.id === op.targetModelId);
          return (
            <div className="hub-row" key={op.operationId}>
              <div className="hub-info">
                <strong>{t(`aiHub.state.${op.status}`)}</strong>
                <span>
                  {target?.alias} ·{" "}
                  {t("aiHub.dimensions", { count: op.dimensions })}
                </span>
                <small>
                  {new Date(op.updatedAt).toLocaleString(htmlLang(locale))} ·{" "}
                  {op.operationId}
                </small>
                {op.status === "ambiguous" && (
                  <div role="alert" className="hub-warning">
                    {t("aiHub.ambiguous")}
                  </div>
                )}
                {op.retained && <small>{t("aiHub.retained")}</small>}
              </div>
              {["queued", "building", "draining"].includes(op.status) && (
                <button
                  disabled={disabled}
                  className="hub-cancel"
                  onClick={() => edit({ kind: "cancel", op })}
                >
                  {t("aiHub.cancelRebuild")}
                </button>
              )}
              {op.status === "completed" &&
                op.retained &&
                op.swapConfirmed &&
                !active && (
                  <button
                    disabled={disabled}
                    className="hub-cleanup"
                    onClick={() => edit({ kind: "cleanup", op })}
                  >
                    {t("aiHub.cleanup")}
                  </button>
                )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function AIHub() {
  const { t } = useI18n();
  const [data, setData] = useState<Data>();
  const [editor, edit] = useState<Editor>();
  const [error, setError] = useState<MessageKey>();
  const [notice, setNotice] = useState<MessageKey>();
  const [loading, setLoading] = useState(true);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (message?: MessageKey) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setLoading(true);
    setNotice(undefined);
    edit(undefined);
    try {
      // Read history first. A completed swap must never be paired with a
      // catalog fetched before it committed. Active swaps are polled below.
      const history = await hubApi<{ items: Operation[] }>(
        operationsPath,
        "GET",
        undefined,
        signal,
      );
      if (signal.aborted) return;
      const [catalog, diagnostics] = await Promise.all([
        hubApi<HubCatalog>("", "GET", undefined, signal),
        hubApi<Diagnostics>("/diagnostics", "GET", undefined, signal),
      ]);
      if (signal.aborted) return;
      setData({ catalog, diagnostics, operations: history.items });
      setNotice(message);
      setError(undefined);
    } catch (e) {
      if (!signal.aborted) setError(hubError(e));
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  // Poll only the compact status list. Read bindings again on transition to a
  // terminal state, and keep any open form pinned to its original revision.
  useEffect(() => {
    if (!data || loading || error || !data.operations.some(running)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const { items } = await hubApi<{ items: Operation[] }>(
          operationsPath,
          "GET",
          undefined,
          signal,
        );
        if (signal.aborted) return;
        if (
          data.operations.some(
            (op) =>
              running(op) &&
              !items.some(
                (next) => next.operationId === op.operationId && running(next),
              ),
          )
        ) {
          const [catalog, diagnostics] = await Promise.all([
            hubApi<HubCatalog>("", "GET", undefined, signal),
            hubApi<Diagnostics>("/diagnostics", "GET", undefined, signal),
          ]);
          if (!signal.aborted)
            setData({ catalog, diagnostics, operations: items });
        } else setData({ ...data, operations: items });
      } catch (e) {
        if (!signal.aborted) setError(hubError(e));
      }
    }, 2500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [data, error, loading]);
  function conflict() {
    edit(undefined);
    setNotice(undefined);
    setError("aiHub.conflict");
  }
  const disabled = loading || !!error;
  const close = () => edit(undefined);
  const add = (initial: HubEntryInitial) => edit({ kind: "add", initial });
  const catalog = data?.catalog;
  return (
    <section className="ai-hub" aria-label={t("aiHub.title")}>
      <div className="ai-section-heading">
        <h3>{t("aiHub.slots")}</h3>
        <div className="hub-actions">
          <button
            className="hub-reload"
            disabled={loading}
            onClick={() => void load()}
          >
            <RefreshCw size={15} />
            {t(loading ? "common.loading" : "aiAdmin.refreshConfig")}
          </button>
          <button
            className="primary hub-add"
            disabled={disabled}
            onClick={() => add({})}
          >
            <Plus size={16} />
            {t("aiAdmin.addModel")}
          </button>
        </div>
      </div>
      {error && (
        <div className="hub-warning" role="alert">
          {t(error)}
        </div>
      )}
      {notice && (
        <p role="status" className="hub-success">
          {t(notice)}
        </p>
      )}
      {catalog && data && (
        <>
          <div className="hub-list">
            {slots.map((slot) => {
              const Icon = icons[slot];
              const binding = catalog.slots[slot];
              const selected = catalog.models.find(
                (m) => m.id === binding.modelId,
              );
              const diagnostic = data.diagnostics.slots[slot];
              const unavailable =
                diagnostic.revision === binding.revision &&
                diagnostic.status === "unavailable";
              return (
                <div data-slot={slot} key={slot} className="hub-row">
                  <div className="hub-task">
                    <Icon size={17} />
                    <strong>{t(`aiHub.slot.${slot}`)}</strong>
                  </div>
                  <div className="hub-info">
                    {selected ? (
                      <>
                        <strong>{selected.alias}</strong>
                        <small>
                          {selected.model} · {selected.id.slice(4, 12)}
                        </small>
                      </>
                    ) : (
                      <span>
                        {binding.modelId
                          ? t("aiHub.unavailable")
                          : t(`aiHub.fallback.${slot}`)}
                      </span>
                    )}
                    {unavailable && (
                      <small className="hub-alert">
                        {t("aiHub.unavailable")}
                      </small>
                    )}
                  </div>
                  <button
                    className="hub-edit"
                    disabled={
                      disabled ||
                      (slot === "embedding" && data.operations.some(running))
                    }
                    onClick={() => edit({ kind: "assign", slot, binding })}
                  >
                    {t(binding.modelId ? "aiHub.change" : "aiHub.assign")}
                  </button>
                </div>
              );
            })}
          </div>
          <Rebuilds data={data} edit={edit} disabled={disabled} />
          <div className="ai-section-heading">
            <h3>
              {t("aiHub.configured")} · {catalog.models.length}
            </h3>
          </div>
          {!catalog.models.length ? (
            <p className="subtle">{t("aiHub.empty")}</p>
          ) : (
            <div className="hub-list">
              {catalog.models.map((m) => {
                const Icon = m.gateway ? Network : Server;
                return (
                  <div key={m.id} className="hub-row">
                    <Icon size={17} />
                    <div className="hub-info">
                      <strong>
                        {m.alias} · {m.model}
                      </strong>
                      <small>
                        {m.gateway
                          ? gatewayNames[m.gateway]
                          : t("aiHub.direct") +
                            " · " +
                            t(`aiAdmin.provider.${m.provider}`)}{" "}
                        · {m.origin}
                        {m.basePath} · {m.id.slice(4, 12)}
                      </small>
                      <small>
                        {t(
                          m.hasKey
                            ? "aiAdmin.keyConfigured"
                            : m.provider === "ollama"
                              ? "aiAdmin.localConnection"
                              : "aiAdmin.keyMissing",
                        )}{" "}
                        ·{" "}
                        {m.capabilities
                          .map((s) => t(`aiHub.slot.${s}`))
                          .join(" · ")}
                      </small>
                    </div>
                    {m.gateway && (
                      <button
                        className="hub-discover-saved"
                        disabled={disabled}
                        onClick={() => edit({ kind: "discover", model: m })}
                      >
                        {t("aiHub.discover")}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <HubCatalogBrowser
            key={catalog.metadata.revision}
            catalog={catalog}
            add={add}
            disabled={disabled}
          />
          {editor?.kind === "add" ? (
            <HubEntryDialog
              initial={editor.initial}
              providers={catalog.providers}
              gateways={catalog.gateways}
              close={close}
              saved={() => void load("aiHub.saved")}
            />
          ) : editor?.kind === "assign" ? (
            <HubAssignment
              slot={editor.slot}
              binding={editor.binding}
              models={catalog.models}
              close={close}
              conflict={conflict}
              changed={(queued) =>
                void load(queued ? undefined : "aiHub.updated")
              }
            />
          ) : (
            editor && (
              <Confirmation
                action={editor}
                close={close}
                refresh={() => void load()}
                conflict={conflict}
                add={add}
              />
            )
          )}
        </>
      )}
    </section>
  );
}
