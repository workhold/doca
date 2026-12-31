import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Archive,
  ArrowDownWideNarrow,
  Bot,
  Check,
  ChevronRight,
  ExternalLink,
  FileImage,
  Globe,
  Image,
  KeyRound,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanText,
  Search,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Waypoints,
  X,
} from "lucide-react";
import { Input, InputNumber, Select, Switch } from "antd";
import {
  providerPreset,
  webServiceProviders,
} from "@core/modules/ai/providers.js";
import type { MessageKey, MessageValues } from "@doca/i18n";
import { useI18n } from "@web/shared/i18n.js";
import { api } from "@web/shared/api.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { SettingsTabs } from "@web/features/settings/settings-tabs.js";
import "./ai-hub-unified.css";

type Slot =
  | "chat"
  | "search_summary"
  | "vision"
  | "image_generation"
  | "embedding"
  | "rerank";
type Capability = Slot;
type Connection = {
  id: string;
  source: "direct" | "gateway";
  providerFamily: string;
  gatewayKind: string | null;
  protocol: string;
  origin: string;
  basePath: string;
  name: string;
  enabled: boolean;
  revision: number;
  hasCredential: boolean;
  archivedAt?: string | null;
};
type Model = {
  id: string;
  connectionId: string;
  upstreamModel: string;
  alias: string;
  capabilities: Capability[];
  dimensions: number | null;
  contextLimit: number;
  maxOutput: number;
  inputRate: number;
  outputRate: number;
  imageRate: number;
  pdfEnabled: boolean;
  memberSelectable: boolean;
  enabled: boolean;
  revision: number;
  archivedAt?: string | null;
};
type Service = {
  id: string;
  kind: "web_search" | "web_fetch";
  provider: string;
  baseUrl: string | null;
  enabled: boolean;
  revision: number;
  hasCredential: boolean;
};
type Policy = {
  id?: string;
  chat_member_switch_enabled?: boolean;
  display_mode?: "alias" | "real";
  history_rounds?: number;
  max_steps?: number;
  memory_enabled?: boolean;
  image_generate_model_id?: string | null;
  image_reference_model_id?: string | null;
  image_edit_model_id?: string | null;
  web_search_service_id?: string | null;
  web_fetch_service_id?: string | null;
  revision?: number;
};
type SlotBinding = {
  slot: Slot;
  modelId: string | null;
  legacyModelId: string | null;
  fallbackConfigured: boolean;
  revision: number;
};
type HubData = {
  connections: Connection[];
  models: Model[];
  services: Service[];
  policy: Policy | null;
};
type RebuildOperation = {
  operationId: string;
  status: string;
  targetModelId: string;
  dimensions: number | null;
  retained: boolean;
  swapConfirmed: boolean;
  error?: string | null;
  createdAt: string;
  updatedAt: string;
};
type LegacyPreview = {
  activeImportId: string | null;
  available: boolean;
  digest: string | null;
  revision: number;
  vendors: {
    id: string;
    provider: string;
    baseUrl?: string;
    hasKey: boolean;
  }[];
  models: {
    id: string;
    vendorId: string;
    model: string;
    alias: string;
    capabilities: Record<string, boolean>;
  }[];
  policy?: { display: string; historyRounds: number; maxSteps: number };
  warnings: string[];
};
type FormKind =
  "connection" | "model" | "slot" | "service" | "rotate" | "legacy";
type ConnectionDraft = {
  source: "direct" | "gateway";
  providerFamily: string;
  gatewayKind: string | null;
  protocol: string;
  origin: string;
  basePath: string;
  name: string;
  credential: string;
};

const slots: Slot[] = [
  "chat",
  "search_summary",
  "vision",
  "image_generation",
  "embedding",
  "rerank",
];
const protocols = [
  "openai_compatible",
  "openai_responses",
  "anthropic",
  "gemini",
] as const;
const gatewayKinds = [
  "new-api",
  "magpie",
  "bifrost",
  "litellm",
  "openai-compatible",
] as const;
const directProviders = [
  "deepseek",
  "openai",
  "anthropic",
  "google",
  "azure",
  "qwen",
  "siliconflow",
  "ollama",
];
const slotIcons = {
  chat: MessageSquare,
  search_summary: ScanText,
  vision: Image,
  image_generation: FileImage,
  embedding: Waypoints,
  rerank: ArrowDownWideNarrow,
};
const capabilityList: Capability[] = [
  "chat",
  "search_summary",
  "vision",
  "image_generation",
  "embedding",
  "rerank",
];

function text(
  t: (key: MessageKey, values?: MessageValues) => string,
  key: string,
  values?: MessageValues,
) {
  return t(key as MessageKey, values);
}
function errorCode(error: unknown) {
  const value = error as { payload?: { message?: unknown }; message?: unknown };
  const message = value?.payload?.message ?? value?.message;
  return typeof message === "string" ? message : "ai_hub_request_failed";
}
function safeError(
  t: (key: MessageKey, values?: MessageValues) => string,
  error: unknown,
) {
  const code = errorCode(error);
  const known: Record<string, string> = {
    ai_hub_revision_conflict: "aiHub.conflict",
    ai_hub_legacy_revision_conflict: "aiHub.conflict",
    ai_hub_legacy_digest_conflict: "aiHub.conflict",
    ai_hub_rebuild_required: "aiHub.rebuildRequired",
    ai_hub_probe_failed: "aiHub.probeFailed",
    ai_hub_origin_not_allowed: "aiHub.originPolicy",
    ai_hub_connection_unavailable: "aiHub.connectionUnavailable",
    ai_hub_model_unavailable: "aiHub.unavailable",
    ai_hub_index_unconfirmed: "aiHub.blocked",
    ai_hub_reference_exists: "aiHub.referenceExists",
    ai_hub_credential_required_for_endpoint_change:
      "aiHub.credentialEndpointChange",
  };
  return text(t, known[code] ?? "aiHub.requestFailed");
}
function path(suffix: string) {
  return `/admin/ai/hub/unified${suffix}`;
}
function rebuildPath(suffix = "") {
  return `/admin/ai/hub/embedding-rebuilds${suffix}`;
}

function SectionHeading({
  icon: Icon,
  title,
  help,
  action,
}: {
  icon: typeof Server;
  title: string;
  help?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="ai-hub-section-heading">
      <div className="ai-hub-section-title">
        <span className="ai-hub-section-icon">
          <Icon size={18} />
        </span>
        <div>
          <h3>{title}</h3>
          {help && <p className="subtle">{help}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

function ConfirmDialog({
  title,
  message,
  confirm,
  close,
  busy,
}: {
  title: string;
  message: string;
  confirm: () => void;
  close: () => void;
  busy?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      title={title}
      close={() => !busy && close()}
      className="ai-hub-dialog ai-hub-confirm"
    >
      <p>{message}</p>
      <footer>
        <button disabled={busy} onClick={close}>
          {t("common.cancel")}
        </button>
        <button className="primary" disabled={busy} onClick={confirm}>
          {busy ? t("common.loading") : t("common.confirm")}
        </button>
      </footer>
    </Dialog>
  );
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
          : "openai_compatible",
    origin: endpoint?.origin ?? "",
    basePath: endpoint && endpoint.pathname !== "/" ? endpoint.pathname : "/v1",
    credential: "",
  };
}

function ConnectionDialog({
  connection,
  close,
  saved,
}: {
  connection?: Connection;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<ConnectionDraft>(
    connection
      ? {
          source: connection.source,
          providerFamily: connection.providerFamily,
          gatewayKind: connection.gatewayKind,
          protocol: connection.protocol,
          origin: connection.origin,
          basePath: connection.basePath,
          name: connection.name,
          credential: "",
        }
      : { ...connectionDefaults("direct"), name: "" },
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [discoverBusy, setDiscoverBusy] = useState(false),
    [discovered, setDiscovered] = useState<string[]>([]);
  const isEdit = !!connection;
  const discovery = useRef<AbortController | null>(null);
  useEffect(() => () => discovery.current?.abort(), []);
  const ready =
    !!draft.credential &&
    !!draft.origin.trim() &&
    !!draft.basePath.trim() &&
    (draft.source === "direct" || !!draft.gatewayKind);
  function changeTarget(value: Partial<ConnectionDraft>) {
    // A pending discovery response must never populate another destination.
    discovery.current?.abort();
    setDiscoverBusy(false);
    setDiscovered([]);
    setError("");
    setDraft((current) => ({ ...current, credential: "", ...value }));
  }
  async function discover() {
    if (busy || discoverBusy || !ready || !draft.gatewayKind) return;
    const controller = new AbortController();
    discovery.current = controller;
    setDiscoverBusy(true);
    setError("");
    try {
      const result = await api<{
        models: { id: string }[];
        truncated: boolean;
      }>(
        "/admin/ai/hub/discover",
        "POST",
        {
          gateway: draft.gatewayKind,
          origin: draft.origin,
          basePath: draft.basePath,
          apiKey: draft.credential,
        },
        controller.signal,
      );
      if (!controller.signal.aborted)
        setDiscovered(result.models.map((model) => model.id));
    } catch (e) {
      if (!controller.signal.aborted) setError(safeError(t, e));
    } finally {
      if (!controller.signal.aborted) setDiscoverBusy(false);
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError("");
    try {
      if (isEdit) {
        await api(path(`/connections/${connection.id}/rotate`), "POST", {
          revision: connection.revision,
          credential: draft.credential,
        });
      } else {
        await api(path("/connections"), "POST", {
          ...draft,
          gatewayKind: draft.source === "gateway" ? draft.gatewayKind : null,
          credential: draft.credential || undefined,
        });
      }
      await saved();
      close();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={t(isEdit ? "aiHub.rotateTitle" : "aiHub.addConnection")}
      close={() => !busy && close()}
      className="ai-hub-dialog"
    >
      <form onSubmit={submit}>
        {!isEdit && (
          <>
            <label>
              {t("aiHub.connectionKind")}
              <Select
                value={draft.source}
                onChange={(source) => changeTarget(connectionDefaults(source))}
                options={[
                  { value: "direct", label: t("aiHub.directProvider") },
                  {
                    value: "gateway",
                    label: t("aiHub.externalGateway"),
                  },
                ]}
              />
            </label>
            <label>
              {t("aiHub.providerFamily")}
              <Select
                showSearch
                value={draft.providerFamily}
                onChange={(providerFamily) =>
                  changeTarget(
                    connectionDefaults(
                      draft.source,
                      providerFamily,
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
            {draft.source === "gateway" && (
              <label>
                {t("aiHub.gatewayKind")}
                <Select
                  value={draft.gatewayKind}
                  onChange={(gatewayKind) =>
                    changeTarget(
                      connectionDefaults("gateway", "compatible", gatewayKind),
                    )
                  }
                  options={gatewayKinds.map((value) => ({
                    value,
                    label: value,
                  }))}
                />
              </label>
            )}
            <label>
              {t("aiHub.protocol")}
              <Select
                value={draft.protocol}
                onChange={(protocol) => changeTarget({ protocol })}
                options={protocols.map((value) => ({
                  value,
                  label: text(t, `aiHub.protocol.${value}`),
                }))}
              />
            </label>
            <label>
              {t("aiHub.connectionName")}
              <Input
                required
                maxLength={120}
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              {t("aiHub.origin")}
              <Input
                required
                type="url"
                value={draft.origin}
                onChange={(e) => changeTarget({ origin: e.target.value })}
              />
            </label>
            <label>
              {t("aiHub.basePath")}
              <Input
                required
                value={draft.basePath}
                onChange={(e) => changeTarget({ basePath: e.target.value })}
              />
            </label>
          </>
        )}
        <label>
          {t("aiHub.apiKey")}
          <Input.Password
            autoComplete="new-password"
            placeholder={
              isEdit
                ? t("aiHub.keyRotatePlaceholder")
                : t("aiHub.apiKeyPlaceholder")
            }
            value={draft.credential}
            onChange={(e) => changeTarget({ credential: e.target.value })}
          />
        </label>
        <p className="subtle">{t("aiHub.secretNote")}</p>
        {!isEdit && draft.source === "gateway" && (
          <div className="ai-hub-discovery">
            <button
              type="button"
              disabled={busy || discoverBusy || !ready}
              onClick={() => void discover()}
            >
              {discoverBusy ? t("common.loading") : t("aiHub.discoverModels")}
            </button>
            {!!discovered.length && (
              <p className="subtle" role="status">
                {t("aiHub.discoveredModels", { count: discovered.length })}
                <br />
                {discovered.join(", ")}
              </p>
            )}
          </div>
        )}
        {error && (
          <div role="alert" className="ai-hub-alert">
            {error}
          </div>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            {t("common.cancel")}
          </button>
          <button className="primary" disabled={busy || !ready} type="submit">
            {busy ? t("common.loading") : t("common.confirm")}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function ModelDialog({
  connection,
  model,
  close,
  saved,
}: {
  connection: Connection;
  model?: Model;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() =>
    model
      ? { ...model }
      : {
          upstreamModel: "",
          alias: "",
          capabilities: ["chat"] as Capability[],
          dimensions: null as number | null,
          contextLimit: 8192,
          maxOutput: 1024,
          inputRate: 1,
          outputRate: 1,
          imageRate: 1,
          pdfEnabled: false,
          memberSelectable: false,
        },
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const patch = (value: Partial<typeof draft>) =>
    setDraft((current) => ({ ...current, ...value }));
  const allowed = (cap: Capability) =>
    !(
      connection.protocol === "anthropic" || connection.protocol === "gemini"
    ) || !["embedding", "rerank"].includes(cap);
  function toggle(cap: Capability) {
    const next = draft.capabilities.includes(cap)
      ? draft.capabilities.filter((value) => value !== cap)
      : [...draft.capabilities, cap];
    patch({ capabilities: next });
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (model)
        await api(path(`/models/${model.id}`), "PATCH", {
          revision: model.revision,
          alias: draft.alias,
          contextLimit: draft.contextLimit,
          maxOutput: draft.maxOutput,
          inputRate: draft.inputRate,
          outputRate: draft.outputRate,
          imageRate: draft.imageRate,
          pdfEnabled: draft.pdfEnabled,
          memberSelectable: draft.memberSelectable,
        });
      else {
        const upstreamModels = draft.upstreamModel
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean);
        for (const upstreamModel of upstreamModels) {
          const created = await api<{ id: string }>(
            path(`/connections/${connection.id}/models`),
            "POST",
            {
              ...draft,
              upstreamModel,
              alias:
                upstreamModels.length > 1 || !draft.alias.trim()
                  ? upstreamModel
                  : draft.alias.trim(),
              dimensions: draft.capabilities.includes("embedding")
                ? draft.dimensions
                : null,
            },
          );
          // New models remain disabled until their capability-specific probe
          // succeeds. Never make a candidate eligible without this check.
          await api(path(`/models/${created.id}/probe`), "POST");
        }
      }
      await saved();
      close();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={t(model ? "aiHub.editModel" : "aiHub.addModel")}
      close={() => !busy && close()}
      className="ai-hub-dialog"
    >
      <form onSubmit={submit}>
        <label>
          {t("aiHub.modelId")}
          <Input.TextArea
            required
            rows={model ? 1 : 2}
            value={draft.upstreamModel}
            disabled={!!model}
            placeholder={model ? undefined : "model-a, model-b"}
            onChange={(e) => patch({ upstreamModel: e.target.value })}
          />
        </label>
        <label>
          {t("aiHub.modelAlias")}
          <Input
            required
            value={draft.alias}
            onChange={(e) => patch({ alias: e.target.value })}
          />
        </label>
        <fieldset>
          <legend>{t("aiHub.capabilities")}</legend>
          <div className="ai-hub-capability-grid">
            {capabilityList.map((cap) => (
              <label key={cap} className={!allowed(cap) ? "disabled" : ""}>
                <input
                  type="checkbox"
                  disabled={!allowed(cap) || !!model}
                  checked={draft.capabilities.includes(cap)}
                  onChange={() => toggle(cap)}
                />
                {text(t, `aiHub.slot.${cap}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {draft.capabilities.includes("embedding") && (
          <label>
            {t("aiHub.dimensions")}
            <InputNumber
              min={1}
              value={draft.dimensions ?? undefined}
              onChange={(value) =>
                patch({ dimensions: typeof value === "number" ? value : null })
              }
            />
          </label>
        )}
        <div className="ai-hub-form-grid">
          <label>
            {t("aiHub.contextLimit")}
            <InputNumber
              min={1000}
              value={draft.contextLimit}
              onChange={(value) =>
                patch({ contextLimit: Number(value) || 8192 })
              }
            />
          </label>
          <label>
            {t("aiHub.maxOutput")}
            <InputNumber
              min={32}
              value={draft.maxOutput}
              onChange={(value) => patch({ maxOutput: Number(value) || 1024 })}
            />
          </label>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.pdfEnabled}
            onChange={(e) => patch({ pdfEnabled: e.target.checked })}
          />
          {t("aiHub.pdfEnabled")}
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.memberSelectable}
            onChange={(e) => patch({ memberSelectable: e.target.checked })}
          />
          {t("aiHub.memberSelectable")}
        </label>
        {error && (
          <div role="alert" className="ai-hub-alert">
            {error}
          </div>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            {t("common.cancel")}
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              !draft.upstreamModel ||
              !draft.alias ||
              !draft.capabilities.length
            }
            type="submit"
          >
            {busy ? t("common.loading") : t("common.confirm")}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function slotStatus(
  binding: SlotBinding,
  hasChatBinding: boolean,
  t: ReturnType<typeof useI18n>["t"],
) {
  if (binding.modelId) return t("aiHub.unavailable");
  if (binding.legacyModelId) return t("aiHub.legacyFallback");
  if (!binding.fallbackConfigured) return t("aiHub.notConfigured");
  if (binding.slot === "search_summary")
    return t(hasChatBinding ? "aiHub.usesChat" : "aiHub.legacyFallback");
  return text(t, `aiHub.fallback.${binding.slot}`);
}

function SlotDialog({
  slot,
  binding,
  models,
  addConnection,
  close,
  saved,
}: {
  slot: Slot;
  binding: SlotBinding;
  models: Model[];
  addConnection?: () => void;
  close: () => void;
  saved: (queued?: boolean) => Promise<void>;
}) {
  const { t } = useI18n();
  const choices = models.filter(
    (model) => model.capabilities.includes(slot) && model.enabled,
  );
  const [selected, setSelected] = useState(
    binding.modelId ?? choices[0]?.id ?? "",
  );
  const [consent, setConsent] = useState(false),
    [rebuild, setRebuild] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit() {
    if (!selected && !binding.modelId) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ operationId?: string }>(
        path(`/slots/${slot}`),
        "PUT",
        {
          revision: binding.revision,
          modelId: selected || null,
          confirmExternal: true,
          ...(rebuild ? { confirmRebuild: true } : {}),
        },
      );
      await saved(!!result.operationId);
      close();
    } catch (e) {
      const code = errorCode(e);
      if (slot === "embedding" && code === "ai_hub_rebuild_required")
        setRebuild(true);
      else setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  const Icon = slotIcons[slot];
  return (
    <Dialog
      title={text(t, `aiHub.slot.${slot}`)}
      close={() => !busy && close()}
      className="ai-hub-dialog modal-compact"
    >
      <div className="ai-hub-slot-dialog-icon">
        <Icon size={22} />
      </div>
      {choices.length ? (
        <label>
          {t("aiHub.chooseModel")}
          <Select
            showSearch
            optionFilterProp="label"
            value={selected || undefined}
            onChange={(value) => {
              setSelected(value);
              setRebuild(false);
            }}
            options={choices.map((model) => ({
              value: model.id,
              label: `${model.alias} · ${model.upstreamModel}`,
            }))}
          />
        </label>
      ) : (
        <div className="ai-hub-setup">
          <strong>{t("aiHub.noEligibleModel")}</strong>
          <p className="subtle">
            {t(addConnection ? "aiHub.setupModelHint" : "aiHub.testModelHint")}
          </p>
        </div>
      )}
      {selected && (
        <p className="ai-hub-notice">{text(t, `aiHub.slotNotice.${slot}`)}</p>
      )}
      {rebuild && (
        <div role="alert" className="ai-hub-alert">
          {t("aiHub.rebuildConfirm")}
        </div>
      )}
      {!rebuild && selected && (
        <label className="check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          {t("aiHub.externalizationConsent")}
        </label>
      )}
      {error && (
        <div role="alert" className="ai-hub-alert">
          {error}
        </div>
      )}
      <footer>
        {binding.modelId && !rebuild && (
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => {
              setSelected("");
              setConsent(true);
            }}
          >
            {t("aiHub.unbind")}
          </button>
        )}
        <button disabled={busy} onClick={close}>
          {t("common.cancel")}
        </button>
        {!choices.length && !binding.modelId ? (
          addConnection && (
            <button type="button" className="primary" onClick={addConnection}>
              <Plus size={16} />
              {t("aiHub.addConnection")}
            </button>
          )
        ) : (
          <button
            className="primary"
            disabled={busy || (!rebuild && !consent)}
            onClick={() => void submit()}
          >
            {busy
              ? t("common.loading")
              : rebuild
                ? t("aiHub.rebuildNow")
                : t("common.confirm")}
          </button>
        )}
      </footer>
    </Dialog>
  );
}

function ServiceDialog({
  service,
  close,
  saved,
}: {
  service?: Service;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(
    service
      ? { ...service, credential: "" }
      : {
          kind: "web_search" as Service["kind"],
          provider: "",
          baseUrl: "",
          credential: "",
        },
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const providers: readonly string[] = webServiceProviders[draft.kind];
  const requiresNewKey =
    service?.hasCredential &&
    (draft.provider !== service.provider ||
      (draft.baseUrl || null) !== service.baseUrl);
  const canSave =
    providers.includes(draft.provider) &&
    (!requiresNewKey || !!draft.credential);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave || busy) return;
    setBusy(true);
    setError("");
    try {
      if (service)
        await api(path(`/services/${service.id}`), "PATCH", {
          revision: service.revision,
          provider: draft.provider,
          baseUrl: draft.baseUrl || null,
          ...(draft.credential ? { credential: draft.credential } : {}),
        });
      else
        await api(path("/services"), "POST", {
          kind: draft.kind,
          provider: draft.provider,
          baseUrl: draft.baseUrl || null,
          credential: draft.credential || undefined,
        });
      await saved();
      close();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={t(service ? "aiHub.editService" : "aiHub.addService")}
      close={() => !busy && close()}
      className="ai-hub-dialog"
    >
      <form onSubmit={submit}>
        <label>
          {t("aiHub.serviceKind")}
          <Select
            disabled={!!service}
            value={draft.kind}
            onChange={(kind) =>
              setDraft({
                ...draft,
                kind,
                provider: "",
                baseUrl: "",
                credential: "",
              })
            }
            options={[
              { value: "web_search", label: t("aiHub.webSearch") },
              { value: "web_fetch", label: t("aiHub.webFetch") },
            ]}
          />
        </label>
        <label>
          {t("aiHub.serviceProvider")}
          <Select
            value={draft.provider || undefined}
            options={providers.map((value) => ({ value, label: value }))}
            onChange={(provider) =>
              setDraft({ ...draft, provider, baseUrl: "", credential: "" })
            }
          />
        </label>
        <label>
          {t("aiHub.serviceBaseUrl")}
          <Input
            type="url"
            value={draft.baseUrl ?? ""}
            onChange={(e) =>
              setDraft({ ...draft, baseUrl: e.target.value, credential: "" })
            }
          />
        </label>
        <label>
          {t("aiHub.apiKey")}
          <Input.Password
            autoComplete="new-password"
            value={draft.credential}
            placeholder={
              requiresNewKey
                ? t("aiHub.credentialEndpointChange")
                : service?.hasCredential
                  ? t("aiHub.keyRotatePlaceholder")
                  : ""
            }
            onChange={(e) =>
              setDraft((current) => ({
                ...current,
                credential: e.target.value,
              }))
            }
          />
        </label>
        {error && (
          <div role="alert" className="ai-hub-alert">
            {error}
          </div>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            {t("common.cancel")}
          </button>
          <button className="primary" disabled={busy || !canSave} type="submit">
            {busy ? t("common.loading") : t("common.confirm")}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}

function legacyWarningKey(code: string): MessageKey {
  switch (code) {
    case "legacy_credentials_are_imported_only_as_encrypted_records":
      return "aiHub.legacyEncryptedHint";
    case "protocol_and_capabilities_require_probe":
      return "aiHub.legacyProbeHint";
    case "legacy_items_skipped":
      return "aiHub.legacySkippedHint";
    default:
      return "aiHub.legacyUnknownHint";
  }
}

function LegacyBanner({
  preview,
  updatePreview,
  showConnections,
  refresh,
  notify,
}: {
  preview: LegacyPreview;
  updatePreview: (changes: Partial<LegacyPreview>) => void;
  showConnections: () => void;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [legacyPreviewOpen, setLegacyPreviewOpen] = useState(false);
  const importId = preview.activeImportId;
  const warnings = [...new Set(preview.warnings.map(legacyWarningKey))];
  const skipped = preview.warnings.includes("legacy_items_skipped");
  if (!preview.available && !skipped) return null;
  async function runImport() {
    if (!preview.digest || importId) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ id: string; status: string }>(
        path("/legacy/import"),
        "POST",
        {
          sourceDigest: preview.digest,
          sourceRevision: preview.revision,
          confirm: true,
        },
      );
      const partial = result.status === "completed_with_warnings";
      updatePreview({
        activeImportId: result.id,
        ...(partial && !skipped
          ? { warnings: [...preview.warnings, "legacy_items_skipped"] }
          : {}),
      });
      setLegacyPreviewOpen(false);
      notify(t(partial ? "aiHub.legacyPartial" : "aiHub.imported"));
      await refresh();
    } catch (e) {
      if (errorCode(e) === "ai_hub_legacy_no_importable_items") {
        setLegacyPreviewOpen(false);
        notify("");
        updatePreview({ available: false, warnings: ["legacy_items_skipped"] });
        return;
      }
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  async function rollback() {
    if (!importId) return;
    setBusy(true);
    setError("");
    try {
      await api(path("/legacy/rollback"), "POST", { importId, confirm: true });
      updatePreview({ activeImportId: null });
      notify(t("aiHub.rolledBack"));
      await refresh();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <section className="ai-hub-migration" role="status">
        <div>
          <ShieldCheck size={20} />
          <div>
            <strong>{t("aiHub.legacyTitle")}</strong>
            <p>
              {!preview.available
                ? t("aiHub.legacyManualOnly")
                : importId
                  ? t("aiHub.legacyActiveHint")
                  : t("aiHub.legacyHelp", { count: preview.models.length })}
            </p>
            {preview.available && (
              <small>
                {t(
                  skipped ? "aiHub.legacySkippedHint" : "aiHub.legacyNoSecrets",
                )}
              </small>
            )}
          </div>
        </div>
        <div className="ai-hub-inline-actions">
          {preview.available && (
            <button
              className={importId ? undefined : "primary"}
              disabled={busy || !preview.digest}
              onClick={() => {
                setError("");
                setLegacyPreviewOpen(true);
              }}
            >
              {t(importId ? "aiHub.legacyPreview" : "aiHub.previewImport")}
            </button>
          )}
          {skipped && (
            <button
              className={preview.available ? undefined : "primary"}
              disabled={busy}
              onClick={showConnections}
            >
              {t("aiHub.connectionsTitle")}
              <ChevronRight size={15} />
            </button>
          )}
          {importId && (
            <button
              className="danger"
              disabled={busy}
              onClick={() => void rollback()}
            >
              {t("aiHub.rollbackImport")}
            </button>
          )}
        </div>
        {error && !legacyPreviewOpen && (
          <div role="alert" className="ai-hub-alert">
            {error}
          </div>
        )}
      </section>
      {legacyPreviewOpen && (
        <Dialog
          title={t("aiHub.legacyTitle")}
          close={() => !busy && setLegacyPreviewOpen(false)}
          className="ai-hub-dialog ai-hub-legacy-preview-dialog modal-compact"
        >
          <p className="ai-hub-notice">{t("aiHub.legacyNoSecrets")}</p>
          <div className="ai-hub-legacy-preview">
            <div>
              <strong>{t("aiHub.provider")}</strong>
              <ul>
                {preview.vendors.map((vendor) => (
                  <li key={vendor.id}>
                    {vendor.provider}
                    {vendor.baseUrl ? ` · ${vendor.baseUrl}` : ""}
                    {vendor.hasKey ? ` · ${t("aiHub.hasKey")}` : ""}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <strong>{t("aiHub.modelId")}</strong>
              <ul>
                {preview.models.map((model) => (
                  <li key={model.id}>
                    {model.alias || model.model} · {model.model}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {!!warnings.length && (
            <div className="ai-hub-alert">
              <strong>{t("aiHub.legacyWarnings")}</strong>
              <ul>
                {warnings.map((key) => (
                  <li key={key}>{t(key)}</li>
                ))}
              </ul>
            </div>
          )}
          {error && (
            <div role="alert" className="ai-hub-alert">
              {error}
            </div>
          )}
          <footer>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                setLegacyPreviewOpen(false);
              }}
            >
              {t(importId ? "dialog.close" : "common.cancel")}
            </button>
            {!importId && (
              <button
                className="primary"
                disabled={busy || !preview.digest}
                onClick={() => void runImport()}
              >
                {busy ? t("common.loading") : t("aiHub.legacyImport")}
              </button>
            )}
          </footer>
        </Dialog>
      )}
    </>
  );
}

function RebuildOperations({
  items,
  refresh,
}: {
  items: RebuildOperation[];
  refresh: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pendingCleanup, setPendingCleanup] = useState<string | null>(null);
  const canCancel = (status: string) =>
    ["queued", "building", "draining"].includes(status);
  const blocked = items.some(
    (item) =>
      canCancel(item.status) ||
      ["cancelling", "swapping", "verifying", "ambiguous"].includes(
        item.status,
      ),
  );
  const retained = (item: RebuildOperation) =>
    item.status === "completed" && item.retained && item.swapConfirmed;
  const target = items.find(
    (item) => item.operationId === pendingCleanup && retained(item),
  );
  if (!items.length) return null;
  async function cancel(operationId: string) {
    setBusy(operationId);
    setError("");
    try {
      await api(rebuildPath(`/${operationId}/cancel`), "POST");
      await refresh();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(null);
    }
  }
  async function cleanup(operationId: string) {
    setPendingCleanup(null);
    setBusy(operationId);
    setError("");
    try {
      await api(rebuildPath(`/${operationId}/retained`), "DELETE", {
        confirm: true,
      });
      await refresh();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="ai-hub-card ai-hub-operations" aria-live="polite">
      <SectionHeading
        icon={Activity}
        title={t("aiHub.rebuilds")}
        help={t("aiHub.rebuildsHelp")}
      />
      {error && (
        <div role="alert" className="ai-hub-alert">
          {error}
        </div>
      )}
      {target && !blocked && (
        <ConfirmDialog
          title={t("aiHub.cleanupOldIndex")}
          message={t("aiHub.cleanupHelp")}
          confirm={() => void cleanup(target.operationId)}
          close={() => setPendingCleanup(null)}
        />
      )}
      {items.map((item) => (
        <div className="ai-hub-operation" key={item.operationId}>
          <div>
            <strong>{item.status}</strong>
            <small>
              {item.dimensions ? `${item.dimensions}d · ` : ""}
              {new Date(item.updatedAt).toLocaleString()}
            </small>
            {item.status === "ambiguous" && (
              <p role="alert" className="ai-hub-alert">
                {t("aiHub.rebuildAmbiguous")}
              </p>
            )}
          </div>
          {canCancel(item.status) && (
            <button
              disabled={busy === item.operationId}
              onClick={() => void cancel(item.operationId)}
            >
              {t("common.cancel")}
            </button>
          )}
          {retained(item) && (
            <button
              disabled={!!busy || blocked}
              onClick={() => setPendingCleanup(item.operationId)}
            >
              <Trash2 size={14} /> {t("aiHub.cleanupOldIndex")}
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

function PolicyCard({
  policy,
  models,
  services,
  save,
}: {
  policy: Policy | null;
  models: Model[];
  services: Service[];
  save: (value: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => ({
    chatMemberSwitchEnabled: !!policy?.chat_member_switch_enabled,
    displayMode: policy?.display_mode ?? "alias",
    historyRounds: policy?.history_rounds ?? 6,
    maxSteps: policy?.max_steps ?? 12,
    memoryEnabled: policy?.memory_enabled !== false,
    imageGenerateModelId: policy?.image_generate_model_id ?? null,
    imageReferenceModelId: policy?.image_reference_model_id ?? null,
    imageEditModelId: policy?.image_edit_model_id ?? null,
    webSearchServiceId: policy?.web_search_service_id ?? null,
    webFetchServiceId: policy?.web_fetch_service_id ?? null,
  }));
  const [busy, setBusy] = useState(false);
  const imageModels = models.filter((m) =>
    m.capabilities.includes("image_generation"),
  );
  const invalidOverride = [
    draft.imageGenerateModelId,
    draft.imageReferenceModelId,
    draft.imageEditModelId,
  ].some((id) => id != null && !imageModels.some((model) => model.id === id));
  async function submit() {
    if (busy || invalidOverride) return;
    setBusy(true);
    try {
      await save({ ...draft, revision: policy?.revision ?? 0 });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ai-hub-card">
      <SectionHeading
        icon={Settings2}
        title={t("aiHub.policyTitle")}
        help={t("aiHub.policyHelp")}
      />
      <div className="ai-hub-form-grid">
        <label>
          {t("aiHub.displayMode")}
          <Select
            value={draft.displayMode}
            onChange={(displayMode) => setDraft((v) => ({ ...v, displayMode }))}
            options={[
              { value: "alias", label: t("aiHub.displayAlias") },
              { value: "real", label: t("aiHub.displayReal") },
            ]}
          />
        </label>
        <label>
          {t("aiHub.historyRounds")}
          <InputNumber
            min={1}
            max={50}
            value={draft.historyRounds}
            onChange={(value) =>
              setDraft((v) => ({ ...v, historyRounds: Number(value) || 6 }))
            }
          />
        </label>
        <label>
          {t("aiHub.maxSteps")}
          <InputNumber
            min={1}
            max={100}
            value={draft.maxSteps}
            onChange={(value) =>
              setDraft((v) => ({ ...v, maxSteps: Number(value) || 12 }))
            }
          />
        </label>
      </div>
      <div className="ai-hub-switch-row">
        <Switch
          checked={draft.chatMemberSwitchEnabled}
          onChange={(chatMemberSwitchEnabled) =>
            setDraft((v) => ({ ...v, chatMemberSwitchEnabled }))
          }
        />
        {t("aiHub.memberSwitch")}
      </div>
      <div className="ai-hub-switch-row">
        <Switch
          checked={draft.memoryEnabled}
          onChange={(memoryEnabled) =>
            setDraft((v) => ({ ...v, memoryEnabled }))
          }
        />
        {t("aiHub.memoryEnabled")}
      </div>
      {invalidOverride && (
        <div role="alert" className="ai-hub-alert">
          {t("aiHub.invalidImageOverride")}
        </div>
      )}
      <div className="ai-hub-subgrid">
        {(["generate", "reference", "edit"] as const).map((operation) => (
          <label key={operation}>
            {text(t, `aiHub.imageOverride.${operation}`)}
            <Select
              allowClear
              labelRender={({ label }) => label ?? t("aiHub.unavailable")}
              value={
                operation === "generate"
                  ? (draft.imageGenerateModelId ?? undefined)
                  : operation === "reference"
                    ? (draft.imageReferenceModelId ?? undefined)
                    : (draft.imageEditModelId ?? undefined)
              }
              onChange={(value) =>
                setDraft((v) => ({
                  ...v,
                  [operation === "generate"
                    ? "imageGenerateModelId"
                    : operation === "reference"
                      ? "imageReferenceModelId"
                      : "imageEditModelId"]: value ?? null,
                }))
              }
              options={imageModels.map((m) => ({
                value: m.id,
                label: m.alias,
              }))}
            />
          </label>
        ))}
      </div>
      <div className="ai-hub-subgrid">
        {(["web_search", "web_fetch"] as const).map((kind) => (
          <label key={kind}>
            {kind === "web_search" ? t("aiHub.webSearch") : t("aiHub.webFetch")}
            <Select
              allowClear
              value={
                (kind === "web_search"
                  ? draft.webSearchServiceId
                  : draft.webFetchServiceId) ?? undefined
              }
              onChange={(value) =>
                setDraft((v) => ({
                  ...v,
                  [kind === "web_search"
                    ? "webSearchServiceId"
                    : "webFetchServiceId"]: value ?? null,
                }))
              }
              options={services
                .filter((s) => s.kind === kind)
                .map((s) => ({ value: s.id, label: s.provider }))}
            />
          </label>
        ))}
      </div>
      <footer className="ai-hub-card-footer">
        <button
          className="primary"
          disabled={busy || invalidOverride}
          onClick={() => void submit()}
        >
          {busy ? t("common.loading") : t("aiHub.saveStrategy")}
        </button>
      </footer>
    </section>
  );
}

function OfficialSkills() {
  const { t } = useI18n();
  const [state, setState] = useState<{
      revision: number;
      skills: any[];
    }>(),
    [busy, setBusy] = useState(false),
    [edit, setEdit] = useState<any>(null),
    [error, setError] = useState("");
  async function load() {
    const result = await api<{ revision: number; skills: any[] }>(
      "/admin/ai/hub/unified/official-skills",
    );
    setState(result);
  }
  useEffect(() => {
    void load().catch((e) => setError(safeError(t, e)));
  }, []);
  async function saveSkill() {
    if (!edit || !state) return;
    setBusy(true);
    try {
      const skills = state.skills.some((s: any) => s.id === edit.id)
        ? state.skills.map((s: any) => (s.id === edit.id ? edit : s))
        : [...state.skills, edit];
      await api("/admin/ai/hub/unified/official-skills", "PUT", {
        revision: state.revision,
        skills,
      });
      setEdit(null);
      await load();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setBusy(false);
    }
  }
  if (!state)
    return (
      <section className="ai-hub-card">
        <p>{error || t("common.loading")}</p>
      </section>
    );
  return (
    <section className="ai-hub-skills">
      <SectionHeading
        icon={Sparkles}
        title={t("aiHub.skillsTitle")}
        help={t("aiHub.skillsHelp")}
        action={
          <button
            className="primary"
            onClick={() =>
              setEdit({
                id: `official-${crypto.randomUUID()}`,
                name: "",
                description: "",
                content: "",
                formats: [],
                enabled: true,
              })
            }
          >
            <Plus size={16} />
            {t("aiHub.addSkill")}
          </button>
        }
      />
      {error && <Feedback message={error} tone="error" />}
      <div className="ai-hub-skill-list">
        {state.skills.map((skill: any) => (
          <article className="ai-hub-card ai-hub-skill" key={skill.id}>
            <div>
              <h4>{skill.name}</h4>
              <p>{skill.description}</p>
            </div>
            <span className={`ai-hub-status ${skill.enabled ? "on" : ""}`}>
              {skill.enabled ? t("aiHub.enabled") : t("aiHub.disabled")}
            </span>
            <button onClick={() => setEdit({ ...skill })}>
              <Pencil size={14} />
              {t("aiHub.edit")}
            </button>
          </article>
        ))}
      </div>
      {!state.skills.length && (
        <div className="ai-hub-empty">
          <Sparkles size={30} />
          <h3>{t("aiHub.noSkills")}</h3>
        </div>
      )}
      {edit && (
        <Dialog
          title={t("aiHub.editSkill")}
          close={() => !busy && setEdit(null)}
          className="ai-hub-dialog"
        >
          <label>
            {t("aiHub.skillName")}
            <Input
              value={edit.name}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
          </label>
          <label>
            {t("aiHub.skillDescription")}
            <Input
              value={edit.description}
              onChange={(e) =>
                setEdit({ ...edit, description: e.target.value })
              }
            />
          </label>
          <label>
            {t("aiHub.skillContent")}
            <Input.TextArea
              rows={10}
              value={edit.content}
              onChange={(e) => setEdit({ ...edit, content: e.target.value })}
            />
          </label>
          <footer>
            <button disabled={busy} onClick={() => setEdit(null)}>
              {t("common.cancel")}
            </button>
            <button
              className="primary"
              disabled={busy || !edit.name || !edit.content}
              onClick={() => void saveSkill()}
            >
              {busy ? t("common.loading") : t("common.confirm")}
            </button>
          </footer>
        </Dialog>
      )}
    </section>
  );
}

export function AIHubUnified({ onSkills }: { onSkills?: boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState(onSkills ? "skills" : "hub");
  const [data, setData] = useState<HubData | null>(null),
    [bindings, setBindings] = useState<SlotBinding[]>([]),
    [operations, setOperations] = useState<RebuildOperation[]>([]),
    [legacy, setLegacy] = useState<LegacyPreview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [dialog, setDialog] = useState<{ kind: FormKind; value?: any } | null>(
      null,
    ),
    [probeBusy, setProbeBusy] = useState<string | null>(null),
    [pendingConfirm, setPendingConfirm] = useState<{
      title: string;
      message: string;
      run: () => Promise<void>;
    } | null>(null),
    [confirmBusy, setConfirmBusy] = useState(false);
  const loadSequence = useRef(0);
  const connectionsCard = useRef<HTMLElement>(null);
  async function load() {
    const sequence = ++loadSequence.current;
    setBusy(true);
    setError("");
    try {
      const [hub, slotResult, preview, rebuilds] = await Promise.all([
        api<HubData>(path("/connections")),
        api<{ slots: SlotBinding[] }>(path("/slots")),
        api<LegacyPreview>(path("/legacy/preview")),
        api<{ items: RebuildOperation[] }>(rebuildPath()),
      ]);
      if (sequence !== loadSequence.current) return;
      setData(hub);
      setBindings(slotResult.slots);
      setLegacy(preview);
      setOperations(rebuilds.items);
    } catch (e) {
      if (sequence === loadSequence.current) setError(safeError(t, e));
    } finally {
      if (sequence === loadSequence.current) setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    if (
      !operations.some((item) =>
        ["queued", "building", "draining", "cancelling"].includes(item.status),
      )
    )
      return;
    const timer = window.setInterval(() => void load(), 2500);
    return () => window.clearInterval(timer);
  }, [
    operations.map((item) => `${item.operationId}:${item.status}`).join(","),
  ]);
  const modelById = useMemo(
    () => new Map((data?.models ?? []).map((model) => [model.id, model])),
    [data],
  );
  async function savePolicy(value: Record<string, unknown>) {
    try {
      await api(path("/policy"), "PUT", value);
      setNotice(t("aiHub.saved"));
      await load();
    } catch (e) {
      setError(safeError(t, e));
    }
  }
  async function probeModel(modelId: string) {
    setProbeBusy(modelId);
    setError("");
    try {
      const result = await api<{ elapsedMs?: number }>(
        path(`/models/${modelId}/probe`),
        "POST",
      );
      setNotice(t("aiHub.passed", { ms: result.elapsedMs ?? 0 }));
      await load();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setProbeBusy(null);
    }
  }
  if (tab === "skills")
    return (
      <section className="ai-hub-unified ai-management">
        <div className="ai-hub-heading">
          <div>
            <h2>{t("aiHub.title")}</h2>
            <p className="subtle">{t("aiHub.lead")}</p>
          </div>
          <button className="ai-hub-refresh" onClick={() => void load()}>
            <RefreshCw size={15} />
            {t("aiHub.refresh")}
          </button>
        </div>
        <SettingsTabs
          label={t("aiHub.tabs")}
          value={tab}
          onChange={setTab}
          items={[
            ["hub", t("aiHub.title")],
            ["skills", t("aiHub.skillsTab")],
          ]}
        />
        <OfficialSkills />
      </section>
    );
  if (!data)
    return (
      <section className="ai-hub-unified ai-management">
        <p>{error || t("common.loading")}</p>
      </section>
    );
  const hasConnections = data.connections.length > 0;
  const activeConnectionIds = new Set(
    data.connections.filter((c) => c.enabled && !c.archivedAt).map((c) => c.id),
  );
  const eligibleModels = data.models.filter(
    (m) =>
      m.enabled && !m.archivedAt && activeConnectionIds.has(m.connectionId),
  );
  const hasChatBinding = bindings.some(
    (item) => item.slot === "chat" && (item.modelId || item.legacyModelId),
  );
  const openConnection = () => setDialog({ kind: "connection" });
  const addConnectionButton = (
    <button className="primary" onClick={openConnection}>
      <Plus size={16} />
      {t("aiHub.addConnection")}
    </button>
  );
  return (
    <>
      <section className="ai-hub-unified ai-management">
        <div className="ai-hub-heading">
          <div>
            <h2>{t("aiHub.title")}</h2>
            <p className="subtle">{t("aiHub.lead")}</p>
          </div>
          <button
            className="ai-hub-refresh"
            onClick={() => void load()}
            disabled={busy}
          >
            <RefreshCw size={15} />
            {t("aiHub.refresh")}
          </button>
        </div>
        <SettingsTabs
          label={t("aiHub.tabs")}
          value={tab}
          onChange={setTab}
          items={[
            ["hub", t("aiHub.title")],
            ["skills", t("aiHub.skillsTab")],
          ]}
        />
        {legacy && (
          <LegacyBanner
            key={`${legacy.digest}-${legacy.revision}`}
            preview={legacy}
            updatePreview={(changes) =>
              setLegacy((current) =>
                current?.digest === legacy.digest
                  ? { ...current, ...changes }
                  : current,
              )
            }
            showConnections={() => {
              connectionsCard.current?.focus({ preventScroll: true });
              connectionsCard.current?.scrollIntoView?.({ block: "start" });
            }}
            refresh={load}
            notify={setNotice}
          />
        )}
        {error && <Feedback message={error} tone="error" />}
        {notice && (
          <div className="ai-hub-success" role="status">
            <Check size={15} />
            {notice}
          </div>
        )}
        <section className="ai-hub-card">
          <SectionHeading
            icon={Activity}
            title={t("aiHub.slotsTitle")}
            help={t("aiHub.slotsHelp")}
          />
          <div className="ai-hub-slot-grid">
            {slots.map((slot) => {
              const binding = bindings.find((item) => item.slot === slot) ?? {
                slot,
                modelId: null,
                legacyModelId: null,
                fallbackConfigured: false,
                revision: 0,
              };
              const model = binding.modelId
                ? modelById.get(binding.modelId)
                : undefined;
              const Icon = slotIcons[slot];
              return (
                <article
                  className="ai-hub-slot-card"
                  data-slot={slot}
                  key={slot}
                >
                  <div className="ai-hub-slot-icon">
                    <Icon size={18} />
                  </div>
                  <div className="ai-hub-slot-copy" id={`hub-slot-${slot}`}>
                    <strong>{text(t, `aiHub.slot.${slot}`)}</strong>
                    <span>
                      {model?.alias ?? slotStatus(binding, hasChatBinding, t)}
                    </span>
                    {model && <small>{model.upstreamModel}</small>}
                  </div>
                  <button
                    className="icon"
                    aria-label={t("aiHub.editSlot")}
                    aria-describedby={`hub-slot-${slot}`}
                    onClick={() =>
                      setDialog({ kind: "slot", value: { slot, binding } })
                    }
                  >
                    <Pencil size={15} />
                  </button>
                </article>
              );
            })}
          </div>
        </section>
        <section className="ai-hub-card" ref={connectionsCard} tabIndex={-1}>
          <SectionHeading
            icon={Server}
            title={t("aiHub.connectionsTitle")}
            help={hasConnections ? t("aiHub.connectionsHelp") : undefined}
            action={hasConnections && addConnectionButton}
          />
          {!hasConnections ? (
            <div className="ai-hub-empty">
              <div>
                <strong>{t("aiHub.emptyTitle")}</strong>
                <p className="subtle">{t("aiHub.emptyHelp")}</p>
              </div>
              {addConnectionButton}
            </div>
          ) : (
            <div className="ai-hub-connection-list">
              {data.connections.map((connection) => (
                <article className="ai-hub-connection" key={connection.id}>
                  <div className="ai-hub-connection-icon">
                    <Server size={19} />
                  </div>
                  <div className="ai-hub-connection-main">
                    <div className="ai-hub-row-title">
                      <h4>{connection.name}</h4>
                      <span
                        className={`ai-hub-status ${connection.enabled ? "on" : ""}`}
                      >
                        {connection.enabled
                          ? t("aiHub.enabled")
                          : t("aiHub.disabled")}
                      </span>
                    </div>
                    <p>
                      {connection.source === "gateway"
                        ? connection.gatewayKind
                        : connection.providerFamily}{" "}
                      · {connection.protocol}
                    </p>
                    <small>
                      {connection.origin}
                      {connection.basePath} ·{" "}
                      {connection.hasCredential
                        ? t("aiHub.keyConfigured")
                        : t("aiHub.keyMissing")}
                    </small>
                  </div>
                  <div className="ai-hub-inline-actions">
                    <button
                      onClick={() =>
                        setDialog({ kind: "rotate", value: connection })
                      }
                    >
                      <RotateCcw size={14} />
                      {t("aiHub.rotate")}
                    </button>
                    <button
                      className="danger"
                      onClick={() =>
                        setPendingConfirm({
                          title: t("aiHub.archiveConnection"),
                          message: t("aiHub.archiveConnectionHelp"),
                          run: async () => {
                            await api(
                              `/admin/ai/hub/unified/connections/${connection.id}`,
                              "DELETE",
                              {
                                revision: connection.revision,
                                confirm: true,
                              },
                            );
                            await load();
                          },
                        })
                      }
                    >
                      <Archive size={14} />
                      {t("aiHub.archive")}
                    </button>
                  </div>
                  <div className="ai-hub-model-list">
                    {data.models
                      .filter((model) => model.connectionId === connection.id)
                      .map((model) => (
                        <div className="ai-hub-model-row" key={model.id}>
                          <Bot size={15} />
                          <span>
                            <strong>{model.alias}</strong>
                            <small>
                              {model.upstreamModel} ·{" "}
                              {model.capabilities
                                .map((cap) => text(t, `aiHub.slot.${cap}`))
                                .join(" · ")}
                            </small>
                          </span>
                          {!model.enabled && <em>{t("aiHub.unverified")}</em>}
                          {model.enabled ? (
                            <button
                              className="icon"
                              aria-label={t("aiHub.probe")}
                              title={t("aiHub.probe")}
                              disabled={probeBusy === model.id}
                              onClick={() => void probeModel(model.id)}
                            >
                              <RefreshCw
                                size={14}
                                className={
                                  probeBusy === model.id ? "spinning" : ""
                                }
                              />
                            </button>
                          ) : (
                            <button
                              className="ai-hub-probe-button"
                              disabled={probeBusy === model.id}
                              onClick={() => void probeModel(model.id)}
                            >
                              <ShieldCheck size={14} />
                              {probeBusy === model.id
                                ? t("common.loading")
                                : t("aiHub.probe")}
                            </button>
                          )}
                          <button
                            className="icon"
                            aria-label={t("aiHub.editModel")}
                            onClick={() =>
                              setDialog({
                                kind: "model",
                                value: { connection, model },
                              })
                            }
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            className="icon danger"
                            aria-label={t("aiHub.archiveModel")}
                            onClick={() =>
                              setPendingConfirm({
                                title: t("aiHub.archiveModel"),
                                message: t("aiHub.archiveModelHelp"),
                                run: async () => {
                                  await api(
                                    `/admin/ai/hub/unified/models/${model.id}`,
                                    "DELETE",
                                    {
                                      revision: model.revision,
                                      confirm: true,
                                    },
                                  );
                                  await load();
                                },
                              })
                            }
                          >
                            <Archive size={14} />
                          </button>
                        </div>
                      ))}
                    <button
                      className="ai-hub-add-model"
                      onClick={() =>
                        setDialog({ kind: "model", value: { connection } })
                      }
                    >
                      <Plus size={14} />
                      {t("aiHub.addModel")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
        <section className="ai-hub-card">
          <SectionHeading
            icon={Globe}
            title={t("aiHub.servicesTitle")}
            help={t("aiHub.servicesHelp")}
            action={
              <button
                className="primary"
                onClick={() => setDialog({ kind: "service" })}
              >
                <Plus size={16} />
                {t("aiHub.addService")}
              </button>
            }
          />
          <div className="ai-hub-service-list">
            {data.services.map((service) => (
              <article className="ai-hub-service-row" key={service.id}>
                <Globe size={17} />
                <div>
                  <strong>
                    {service.kind === "web_search"
                      ? t("aiHub.webSearch")
                      : t("aiHub.webFetch")}
                  </strong>
                  <small>
                    {service.provider}
                    {service.baseUrl ? ` · ${service.baseUrl}` : ""}
                  </small>
                </div>
                <span
                  className={`ai-hub-status ${service.enabled ? "on" : ""}`}
                >
                  {service.enabled ? t("aiHub.enabled") : t("aiHub.disabled")}
                </span>
                <button
                  className="icon"
                  aria-label={t("aiHub.editService")}
                  onClick={() => setDialog({ kind: "service", value: service })}
                >
                  <Pencil size={14} />
                </button>
                <button
                  className="icon danger"
                  aria-label={t("aiHub.archiveService")}
                  onClick={() =>
                    setPendingConfirm({
                      title: t("aiHub.archiveService"),
                      message: t("aiHub.archiveServiceHelp"),
                      run: async () => {
                        await api(
                          `/admin/ai/hub/unified/services/${service.id}`,
                          "DELETE",
                          { revision: service.revision, confirm: true },
                        );
                        await load();
                      },
                    })
                  }
                >
                  <Archive size={14} />
                </button>
              </article>
            ))}
          </div>
        </section>
        <RebuildOperations items={operations} refresh={load} />
        <PolicyCard
          key={data.policy?.revision ?? 0}
          policy={data.policy}
          models={eligibleModels}
          services={data.services}
          save={savePolicy}
        />
      </section>
      {dialog?.kind === "connection" && (
        <ConnectionDialog
          connection={dialog.value}
          close={() => setDialog(null)}
          saved={load}
        />
      )}
      {dialog?.kind === "rotate" && (
        <ConnectionDialog
          connection={dialog.value}
          close={() => setDialog(null)}
          saved={load}
        />
      )}
      {dialog?.kind === "model" && (
        <ModelDialog
          connection={dialog.value.connection}
          model={dialog.value.model}
          close={() => setDialog(null)}
          saved={load}
        />
      )}
      {dialog?.kind === "slot" && (
        <SlotDialog
          slot={dialog.value.slot}
          binding={dialog.value.binding}
          addConnection={hasConnections ? undefined : openConnection}
          models={eligibleModels}
          close={() => setDialog(null)}
          saved={async (queued) => {
            if (queued) setNotice(t("aiHub.rebuildQueued"));
            await load();
          }}
        />
      )}
      {dialog?.kind === "service" && (
        <ServiceDialog
          service={dialog.value}
          close={() => setDialog(null)}
          saved={load}
        />
      )}
      {pendingConfirm && (
        <ConfirmDialog
          title={pendingConfirm.title}
          message={pendingConfirm.message}
          busy={confirmBusy}
          close={() => !confirmBusy && setPendingConfirm(null)}
          confirm={() => {
            setConfirmBusy(true);
            void pendingConfirm
              .run()
              .then(() => setPendingConfirm(null))
              .catch((e) => setError(safeError(t, e)))
              .finally(() => setConfirmBusy(false));
          }}
        />
      )}
    </>
  );
}

export function AIAdminUnified() {
  return <AIHubUnified />;
}
