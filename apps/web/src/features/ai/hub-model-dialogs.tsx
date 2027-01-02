import { useEffect, useRef, useState, useId } from "react";
import { Input, InputNumber, Select } from "antd";
import { providerPreset, supportsHubChatEffort } from "@core/modules/ai/providers.js";
import { useI18n } from "@web/shared/i18n.js";
import { api } from "@web/shared/api.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import {
  safeError,
  errorCode,
  path,
  text,
  protocols,
  directProviders,
  gatewayKinds,
  capabilityList,
  type Connection,
  type ConnectionDraft,
  type Model,
  type Slot,
  type Capability,
} from "./hub-view.js";
import "./hub-model-dialogs.css";

type Discovery = {
  models: { id: string }[];
  protocols?: string[];
  truncated: boolean;
};
type Candidate = Pick<
  Model,
  "upstreamModel" | "alias" | "capabilities" | "dimensions"
> & { reasoning: boolean };
type FailedItem = { request: Candidate; reason: string };
type Batch = {
  connectionId: string;
  total: number;
  completed: number;
  failed: FailedItem[];
};

// Successful writes must never be replayed after a later model failed. Keep
// only failed model requests here, never the connection creation payload.
function useModelBatch(finish: (id: string) => Promise<void>) {
  const { t } = useI18n();
  const [batch, setBatch] = useState<Batch | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(
    connectionId: string,
    requests: Candidate[],
    total = requests.length,
  ) {
    setBusy(true);
    const result: Batch = {
      connectionId,
      total,
      completed: total - requests.length,
      failed: [],
    };
    setBatch({ ...result });
    try {
      for (const request of requests) {
        try {
          await api(
            path(`/connections/${connectionId}/models`),
            "POST",
            request,
          );
        } catch (error) {
          result.failed = [
            ...result.failed,
            {
              request,
              reason:
                errorCode(error) === "ai_hub_model_exists"
                  ? t("aiHub.batch.duplicate")
                  : safeError(t, error),
            },
          ];
        }
        result.completed++;
        setBatch({ ...result });
      }
      if (!result.failed.length) await finish(connectionId);
    } finally {
      setBusy(false);
    }
  }
  const done = () => {
    if (batch && !busy) void finish(batch.connectionId);
  };
  const panel = batch && (
    <Dialog
      title={t("aiHub.batch.import")}
      className="ai-hub-dialog ai-hub-model-dialog"
      close={done}
    >
      <p role="status">
        {t("aiHub.batch.progress", {
          success: batch.completed - batch.failed.length,
          failed: batch.failed.length,
          total: batch.total,
        })}
      </p>
      <progress
        className="hub-import-progress"
        max={batch.total}
        value={batch.completed}
      />
      <p className="subtle">{t("aiHub.batch.pending")}</p>
      {!!batch.failed.length && (
        <ul className="ai-hub-alert hub-import-errors">
          {batch.failed.map(({ request, reason }) => (
            <li key={request.upstreamModel}>
              <strong>{request.upstreamModel}</strong> · {reason}
            </li>
          ))}
        </ul>
      )}
      <footer>
        <button type="button" onClick={done} disabled={busy}>
          {t("dialog.close")}
        </button>
        {!!batch.failed.length && (
          <button
            className="primary"
            disabled={busy}
            type="button"
            onClick={() =>
              void run(
                batch.connectionId,
                batch.failed.map((f) => f.request),
                batch.total,
              )
            }
          >
            {t("aiHub.batch.retryFailed")}
          </button>
        )}
      </footer>
    </Dialog>
  );
  return { run, panel };
}

function connectionDefaults(
  source: Connection["source"],
  providerFamily = source === "direct" ? "deepseek" : "compatible",
  gatewayKind: string | null = null,
) {
  const preset = providerPreset(providerFamily);
  const endpoint = preset.baseUrl ? new URL(preset.baseUrl) : null;
  return {
    source,
    providerFamily,
    gatewayKind,
    protocol:
      preset.protocol === "google"
        ? "gemini"
        : preset.protocol === "anthropic"
          ? "anthropic"
          : preset.protocol === "openai"
            ? "openai_responses"
            : "openai_compatible",
    origin: endpoint?.origin ?? "",
    basePath: endpoint && endpoint.pathname !== "/" ? endpoint.pathname : "/v1",
    credential: "",
  };
}

// UI hint only. Server validation and DNS pinning apply to every request.
function localKeyOptional({ origin, providerFamily, source }: ConnectionDraft) {
  if (
    source !== "gateway" &&
    providerFamily !== "ollama" &&
    providerFamily !== "compatible"
  )
    return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    return false;
  if (["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)) return true;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) return false;
  const [a, b] = url.hostname.split(".").map(Number);
  return (
    a === 10 || (a === 192 && b === 168) || (a === 172 && b! >= 16 && b! <= 31)
  );
}

function allowed(protocol: string, cap: Capability) {
  return (
    !["anthropic", "gemini"].includes(protocol) ||
    !["embedding", "rerank"].includes(cap)
  );
}
function validDimensions(value: number | null) {
  return (
    value !== null && Number.isInteger(value) && value >= 1 && value <= 65536
  );
}
function Dimensions({
  value,
  onChange,
  disabled,
}: {
  value: number | null;
  onChange: (next: number | null) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <label>
      {t("aiHub.batch.dimensions")}
      <InputNumber
        min={1}
        max={65536}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    </label>
  );
}
export function ConnectionDialog({
  connection,
  close,
  saved,
  initialSlot,
}: {
  connection?: Connection;
  close: () => void;
  saved: (connectionId: string) => Promise<void>;
  initialSlot?: Slot;
}) {
  const { t } = useI18n();
  const formId = useId();
  const [draft, setDraft] = useState<ConnectionDraft>({
    ...connectionDefaults("direct"),
    name: "",
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pending, setPending] = useState<"protocol" | "models" | null>(null);
  const [discovered, setDiscovered] = useState<Discovery | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [capability, setCapability] = useState<Capability>(
    initialSlot ?? "chat",
  );
  const [dimensions, setDimensions] = useState<number | null>(null);
  const batch = useModelBatch(saved);
  const discovery = useRef<AbortController | null>(null);
  useEffect(() => () => discovery.current?.abort(), []);
  const keyOptional = !connection && localKeyOptional(draft);
  const ready = !!connection
    ? !!draft.credential.trim()
    : (!!draft.credential.trim() || keyOptional) &&
      !!draft.origin.trim() &&
      !!draft.basePath.trim() &&
      (draft.source === "direct" || !!draft.gatewayKind);
  const validSelection =
    !selected.length ||
    (allowed(draft.protocol, capability) &&
      (capability !== "embedding" || validDimensions(dimensions)));
  const canSubmit =
    ready &&
    validSelection &&
    (!connection ? !!draft.name.trim() : true) &&
    !busy &&
    !pending;
  function changeTarget(value: Partial<ConnectionDraft>) {
    discovery.current?.abort();
    setPending(null);
    setDiscovered(null);
    setSelected([]);
    setError("");
    setDraft((current) => ({ ...current, credential: "", ...value }));
  }
  async function discover(action: "protocol" | "models") {
    if (busy || pending || !ready) return;
    const controller = new AbortController();
    discovery.current = controller;
    setError("");
    setPending(action);
    try {
      const result = await api<Discovery>(
        "/admin/ai/hub/discover",
        "POST",
        {
          origin: draft.origin,
          basePath: draft.basePath,
          protocol: draft.protocol,
          providerFamily: draft.providerFamily,
          gateway: draft.gatewayKind || "openai-compatible",
          apiKey: draft.credential || undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setDiscovered(result);
      const hits = new Set(result.models.map((m) => m.id));
      setSelected((current) => current.filter((id) => hits.has(id)));
    } catch (e) {
      if (!controller.signal.aborted) setError(safeError(t, e));
    } finally {
      if (!controller.signal.aborted) setPending(null);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    try {
      if (connection) {
        await api(path(`/connections/${connection.id}/rotate`), "POST", {
          revision: connection.revision,
          credential: draft.credential,
        });
        setDraft((current) => ({ ...current, credential: "" }));
        await saved(connection.id);
        return;
      }
      const created = await api<Connection>(path("/connections"), "POST", {
        ...draft,
        credential: draft.credential || undefined,
      });
      setDraft((current) => ({ ...current, credential: "" }));
      if (selected.length) {
        await batch.run(
          created.id,
          selected.map((id) => ({
            upstreamModel: id,
            alias: id.slice(0, 120),
            capabilities: [capability],
            dimensions: capability === "embedding" ? dimensions : null,
            reasoning: false,
          })),
        );
      } else await saved(created.id);
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  if (batch.panel) return batch.panel;
  const protocolNames = discovered?.protocols
    ?.filter((p) => protocols.some((id) => id === p))
    .map((p) => text(t, `aiHub.protocol.${p}`));
  return (
    <Dialog
      title={t(connection ? "aiHub.rotateTitle" : "aiHub.addConnection")}
      close={() => !busy && close()}
      className="ai-hub-dialog ai-hub-model-dialog"
    >
      <form id={formId} onSubmit={submit}>
        {connection ? (
          <>
            <strong>{connection.name}</strong>
            <p className="ai-hub-notice">{t("aiHub.rotateKeyHelp")}</p>
          </>
        ) : (
          <>
            <div className="ai-hub-form-grid">
              <label>
                {t("aiHub.connectionKind")}
                <Select
                  disabled={busy}
                  value={draft.source}
                  onChange={(source) =>
                    changeTarget(connectionDefaults(source))
                  }
                  options={[
                    { value: "direct", label: t("aiHub.directProvider") },
                    { value: "gateway", label: t("aiHub.externalGateway") },
                  ]}
                />
              </label>
              <label>
                {t("aiHub.providerFamily")}
                <Select
                  showSearch
                  disabled={busy || draft.source === "gateway"}
                  value={draft.providerFamily}
                  onChange={(provider) =>
                    changeTarget(
                      connectionDefaults(
                        draft.source,
                        provider,
                        draft.gatewayKind,
                      ),
                    )
                  }
                  options={(draft.source === "direct"
                    ? directProviders
                    : ["compatible"]
                  ).map((value) => ({ value, label: value }))}
                />
              </label>
            </div>
            {draft.source === "gateway" && (
              <label>
                {t("aiHub.gatewayKind")}
                <Select
                  disabled={busy}
                  value={draft.gatewayKind}
                  onChange={(kind) =>
                    changeTarget(
                      connectionDefaults("gateway", "compatible", kind),
                    )
                  }
                  options={gatewayKinds.map((value) => ({
                    value,
                    label: value,
                  }))}
                />
              </label>
            )}
            <div className="ai-hub-form-grid">
              <label>
                {t("aiHub.connectionName")}
                <Input
                  disabled={busy}
                  required
                  maxLength={120}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <label>
                {t("aiHub.protocol")}
                <Select
                  disabled={busy}
                  value={draft.protocol}
                  onChange={(protocol) => changeTarget({ protocol })}
                  options={protocols.map((value) => ({
                    value,
                    label: text(t, `aiHub.protocol.${value}`),
                  }))}
                />
              </label>
            </div>
            <p className="subtle">{t("aiHub.batch.immutable")}</p>
            <div className="ai-hub-form-grid">
              <label>
                {t("aiHub.origin")}
                <Input
                  required
                  type="url"
                  maxLength={512}
                  disabled={busy}
                  value={draft.origin}
                  onChange={(e) => changeTarget({ origin: e.target.value })}
                />
              </label>
              <label>
                {t("aiHub.basePath")}
                <Input
                  required
                  maxLength={200}
                  disabled={busy}
                  value={draft.basePath}
                  onChange={(e) => changeTarget({ basePath: e.target.value })}
                />
              </label>
            </div>
          </>
        )}
        <label>
          {t("aiHub.apiKey")}
          <Input.Password
            autoComplete="new-password"
            disabled={busy}
            required={!keyOptional}
            placeholder={t(
              connection
                ? "aiHub.keyRotatePlaceholder"
                : keyOptional
                  ? "aiHub.batch.optionalKey"
                  : "aiHub.apiKeyPlaceholder",
            )}
            value={draft.credential}
            onChange={(e) => changeTarget({ credential: e.target.value })}
          />
        </label>
        <p className="subtle">{t("aiHub.secretNote")}</p>
        {!connection && (
          <>
            <div className="ai-hub-inline-actions">
              <button
                type="button"
                disabled={busy || !!pending || !ready}
                onClick={() => void discover("protocol")}
              >
                {t(
                  pending === "protocol"
                    ? "common.loading"
                    : "aiHub.detectProtocol",
                )}
              </button>
              <button
                type="button"
                disabled={busy || !!pending || !ready}
                onClick={() => void discover("models")}
              >
                {t(
                  pending === "models"
                    ? "common.loading"
                    : "aiHub.discoverModels",
                )}
              </button>
            </div>
            <p className="subtle">{t("aiHub.batch.discovery")}</p>
            {discovered && (
              <>
                <p role="status" className="ai-hub-notice">
                  {protocolNames?.length
                    ? t("aiHub.batch.protocols", {
                        protocols: protocolNames.join(" · "),
                      })
                    : t("aiHub.batch.unknown")}
                </p>
                {discovered.truncated && (
                  <p className="subtle">{t("aiHub.truncated")}</p>
                )}
                {!!discovered.models.length ? (
                  <fieldset>
                    <legend>
                      {t("aiHub.discoveredModels", {
                        count: discovered.models.length,
                      })}
                    </legend>
                    <div className="hub-discovery-options">
                      {discovered.models.map(({ id }) => (
                        <label className="check" key={id}>
                          <input
                            type="checkbox"
                            disabled={busy || !!pending}
                            checked={selected.includes(id)}
                            onChange={() =>
                              setSelected((ids) =>
                                ids.includes(id)
                                  ? ids.filter((k) => k !== id)
                                  : [...ids, id],
                              )
                            }
                          />
                          <span>{id}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ) : (
                  <p className="subtle">{t("aiHub.noMatches")}</p>
                )}
                {selected.length > 0 && (
                  <>
                    <div className="ai-hub-form-grid">
                      <label>
                        {t("aiHub.capabilities")}
                        <Select
                          disabled={busy}
                          value={capability}
                          onChange={setCapability}
                          options={capabilityList.map((value) => ({
                            value,
                            label: text(t, `aiHub.slot.${value}`),
                            disabled: !allowed(draft.protocol, value),
                          }))}
                        />
                      </label>
                      {capability === "embedding" && (
                        <Dimensions
                          value={dimensions}
                          onChange={setDimensions}
                          disabled={busy}
                        />
                      )}
                    </div>
                    {!allowed(draft.protocol, capability) && (
                      <p className="ai-hub-alert">
                        {t("aiHub.batch.unsupported")}
                      </p>
                    )}
                    <p className="subtle">{t("aiHub.batch.pending")}</p>
                  </>
                )}
              </>
            )}
          </>
        )}
        {error && (
          <div role="alert" className="ai-hub-alert">
            {error}
          </div>
        )}
      </form>
      <footer>
        <button type="button" disabled={busy} onClick={close}>
          {t("common.cancel")}
        </button>
        <button
          className="primary"
          disabled={!canSubmit}
          type="submit"
          form={formId}
        >
          {busy
            ? t("common.loading")
            : selected.length
              ? t("aiHub.batch.importSelected", { total: selected.length })
              : t("common.confirm")}
        </button>
      </footer>
    </Dialog>
  );
}

export function ModelDialog({
  connection,
  connections,
  model,
  close,
  saved,
  initialSlot,
}: {
  connection: Connection;
  connections: Connection[];
  model?: Model;
  close: () => void;
  saved: () => Promise<void>;
  initialSlot?: Slot;
}) {
  const { t } = useI18n();
  const formId = useId();
  const [currentId, setCurrentId] = useState(connection.id);
  const available = connections.filter((c) => c.enabled && !c.archivedAt);
  const current = available.find((c) => c.id === currentId);
  const preferred: Capability = initialSlot ?? "chat";
  const [draft, setDraft] = useState(() => ({
    upstreamModel: model?.upstreamModel ?? "",
    alias: model?.alias ?? "",
    capabilities:
      model?.capabilities ??
      (allowed(connection.protocol, preferred) ? [preferred] : []),
    dimensions: model?.dimensions ?? null,
    contextLimit: model?.contextLimit ?? 8192,
    maxOutput: model?.maxOutput ?? 1024,
    inputRate: model?.inputRate ?? 1,
    outputRate: model?.outputRate ?? 1,
    imageRate: model?.imageRate ?? 1,
    pdfEnabled: model?.pdfEnabled ?? false,
    reasoning: model?.reasoning ?? false,
    memberSelectable: model?.memberSelectable ?? false,
  }));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const batch = useModelBatch(saved);
  const patch = (next: Partial<typeof draft>) => {
    setError("");
    setDraft((existing) => ({ ...existing, ...next }));
  };
  const capabilities = draft.capabilities;
  const supports = (cap: Capability) =>
    !!current && allowed(current.protocol, cap);
  const ids = model
    ? [model.upstreamModel]
    : [
        ...new Set(
          draft.upstreamModel
            .split(/[,，\n]/)
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ];
  const hasEmbedding = capabilities.includes("embedding");
  const canSetReasoning =
    !!current &&
    capabilities.includes("chat") &&
    supportsHubChatEffort(current.source, current.providerFamily, current.protocol);
  const canSave =
    !busy &&
    !!current &&
    ids.length > 0 &&
    ids.every((id) => id.length <= 160) &&
    (!model || !!draft.alias.trim()) &&
    capabilities.length > 0 &&
    capabilities.every(supports) &&
    (!hasEmbedding || validDimensions(draft.dimensions));
  function toggle(cap: Capability) {
    const next = capabilities.includes(cap)
      ? capabilities.filter((c) => c !== cap)
      : [...capabilities, cap];
    patch({
      capabilities: next,
      reasoning: next.includes("chat") && draft.reasoning,
      memberSelectable: next.includes("chat") && draft.memberSelectable,
    });
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave || !current) return;
    setBusy(true);
    setError("");
    const { upstreamModel: _, alias, ...options } = draft;
    const metadata = {
      ...options,
      reasoning: canSetReasoning && draft.reasoning,
      dimensions: hasEmbedding ? draft.dimensions : null,
    };
    try {
      if (model) {
        await api(path(`/models/${model.id}`), "PATCH", {
          revision: model.revision,
          alias: alias.trim(),
          ...metadata,
        });
        await saved();
      } else {
        await batch.run(
          currentId,
          ids.map((upstreamModel) => ({
            ...metadata,
            upstreamModel,
            alias:
              ids.length > 1 || !alias.trim()
                ? upstreamModel.slice(0, 120)
                : alias.trim(),
          })),
        );
      }
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  if (batch.panel) return batch.panel;
  return (
    <Dialog
      title={t(model ? "aiHub.editModel" : "aiHub.addModel")}
      close={() => !busy && close()}
      className="ai-hub-dialog ai-hub-model-dialog"
    >
      <form id={formId} onSubmit={submit}>
        <label>
          {t("aiHub.connection")}
          <Select
            disabled={!!model || busy}
            value={currentId}
            onChange={(id) => {
              const target = available.find((c) => c.id === id);
              if (!target) return;
              setCurrentId(id);
              const selected = capabilities.filter((c) =>
                allowed(target.protocol, c),
              );
              if (
                !selected.length &&
                initialSlot &&
                allowed(target.protocol, initialSlot)
              ) {
                selected.push(initialSlot);
              }
              patch({ capabilities: selected, reasoning: false });
            }}
            options={available.map((c) => ({
              value: c.id,
              label: c.name + " · " + text(t, `aiHub.protocol.${c.protocol}`),
            }))}
          />
        </label>
        <label>
          {t("aiHub.modelId")}
          <Input.TextArea
            required
            rows={model ? 1 : 2}
            disabled={!!model || busy}
            value={draft.upstreamModel}
            placeholder={model ? undefined : t("aiHub.modelIdsHelp")}
            onChange={(e) => patch({ upstreamModel: e.target.value })}
          />
        </label>
        {ids.some((id) => id.length > 160) && (
          <div role="alert" className="ai-hub-alert">
            {t("aiHub.batch.length")}
          </div>
        )}
        <label>
          {t("aiHub.modelAlias")}
          <Input
            maxLength={120}
            value={ids.length > 1 ? "" : draft.alias}
            disabled={busy || ids.length > 1}
            required={!!model}
            placeholder={model ? undefined : t("aiHub.batch.aliasHint")}
            onChange={(e) => patch({ alias: e.target.value })}
          />
        </label>
        <fieldset>
          <legend>{t("aiHub.capabilities")}</legend>
          <div className="ai-hub-capability-grid">
            {capabilityList.map((cap) => (
              <label key={cap} className={!supports(cap) ? "disabled" : ""}>
                <input
                  type="checkbox"
                  disabled={!supports(cap) || busy}
                  checked={capabilities.includes(cap)}
                  onChange={() => toggle(cap)}
                />
                {text(t, `aiHub.slot.${cap}`)}
              </label>
            ))}
          </div>
          <p className="subtle">{t("aiHub.batch.pending")}</p>
          {!supports("embedding") && (
            <p className="subtle">{t("aiHub.batch.unsupported")}</p>
          )}
        </fieldset>
        {hasEmbedding && (
          <Dimensions
            value={draft.dimensions}
            onChange={(dimensions) => patch({ dimensions })}
            disabled={busy}
          />
        )}
        <details className="hub-model-options">
          <summary>{t("aiHub.entry.advanced")}</summary>
          <div className="ai-hub-form-grid">
            <label>
              {t("aiHub.contextLimit")}
              <InputNumber
                disabled={busy}
                min={1000}
                max={10000000}
                precision={0}
                value={draft.contextLimit}
                onChange={(value) => patch({ contextLimit: value ?? 8192 })}
              />
            </label>
            <label>
              {t("aiHub.maxOutput")}
              <InputNumber
                disabled={busy}
                min={32}
                max={1000000}
                precision={0}
                value={draft.maxOutput}
                onChange={(value) => patch({ maxOutput: value ?? 1024 })}
              />
            </label>
            {(["inputRate", "outputRate", "imageRate"] as const).map((key) => (
              <label key={key}>
                {text(t, `aiusage.${key}`)}
                <InputNumber
                  disabled={busy}
                  min={0}
                  max={1000}
                  value={draft[key]}
                  onChange={(value) => patch({ [key]: value ?? 1 })}
                />
              </label>
            ))}
          </div>
        </details>
        <div className="ai-hub-inline-actions">
          <label className="check">
            <input
              type="checkbox"
              disabled={busy}
              checked={draft.pdfEnabled}
              onChange={(e) => patch({ pdfEnabled: e.target.checked })}
            />
            {t("aiHub.pdfEnabled")}
          </label>
          {canSetReasoning && (
            <label className="check">
              <input
                type="checkbox"
                disabled={busy}
                checked={draft.reasoning}
                aria-describedby={`${formId}-reasoning`}
                onChange={(e) => patch({ reasoning: e.target.checked })}
              />
              {t("aiHub.reasoning")}
            </label>
          )}
          <label className="check">
            <input
              type="checkbox"
              disabled={busy || !capabilities.includes("chat")}
              checked={draft.memberSelectable}
              onChange={(e) => patch({ memberSelectable: e.target.checked })}
            />
            {t("aiHub.memberSelectable")}
          </label>
        </div>
        {canSetReasoning && (
          <p id={`${formId}-reasoning`} className="subtle">
            {t("aiHub.reasoningHelp")}
          </p>
        )}
        {error && (
          <div role="alert" className="ai-hub-alert">
            {error}
          </div>
        )}
      </form>
      <footer>
        <button type="button" disabled={busy} onClick={close}>
          {t("common.cancel")}
        </button>
        <button
          form={formId}
          type="submit"
          className="primary"
          disabled={!canSave}
        >
          {busy ? t("common.loading") : t("common.confirm")}
        </button>
      </footer>
    </Dialog>
  );
}
