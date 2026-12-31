import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Archive,
  ArrowDownWideNarrow,
  Bot,
  Check,
  FileImage,
  Globe,
  Image,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanText,
  Server,
  Settings2,
  ShieldCheck,
  Trash2,
  Waypoints,
} from "lucide-react";
import { Dropdown, Input, InputNumber, Radio, Select, Switch } from "antd";
import { webServiceProviders } from "@core/modules/ai/providers.js";

import { useI18n } from "@web/shared/i18n.js";
import { api } from "@web/shared/api.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { Feedback } from "@web/shared/components/feedback.js";
import { SettingsTabs } from "@web/features/settings/settings-tabs.js";
import "./ai-hub-unified.css";

import { SectionHeading } from "./hub-heading.js";
import { SlotDialog, testCapability } from "./hub-slot.js";
import { HubMigration } from "./hub-migration.js";
import { ConnectionDialog, ModelDialog } from "./hub-model-dialogs.js";
import { HubSkills } from "./hub-skills.js";
import {
  slots,
  path,
  text,
  safeError,
  rebuildPath,
  policyDraft,
  verified,
  invalidImageOverride,
  type Slot,
  type Connection,
  type Model,
  type Service,
  type HubData,
  type SlotBinding,
  type RebuildOperation,
  type Policy,
  type PolicyDraft,
} from "./hub-view.js";
const slotIcons = {
  chat: MessageSquare,
  search_summary: ScanText,
  vision: Image,
  image_generation: FileImage,
  embedding: Waypoints,
  rerank: ArrowDownWideNarrow,
};
function ConfirmDialog({
  title,
  message,
  confirm,
  close,
  error,
  busy,
}: {
  title: string;
  message: string;
  confirm: () => void;
  error?: string;
  close: () => void;
  busy?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      title={title}
      close={() => !busy && close()}
      className="ai-hub-dialog ai-hub-confirm modal-compact"
    >
      <p>{message}</p>
      {error && (
        <div className="ai-hub-alert" role="alert">
          {error}
        </div>
      )}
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

const rebuilding = (item: RebuildOperation) =>
  [
    "queued",
    "building",
    "draining",
    "swapping",
    "verifying",
    "cancelling",
  ].includes(item.status);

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
    (item) => rebuilding(item) || item.status === "ambiguous",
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
    <section className="ai-hub-operations" aria-live="polite">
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

function FirstPolicyDialog({
  submit,
  close,
}: {
  submit: (enabled: boolean) => Promise<void>;
  close: () => void;
}) {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function confirm() {
    if (enabled === undefined || busy) return;
    setBusy(true);
    try {
      await submit(enabled);
      close();
    } catch (e) {
      setError(safeError(t, e));
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={t("aiHub.memberSwitch")}
      close={() => !busy && close()}
      className="ai-hub-dialog hub-first-policy modal-compact"
    >
      <p>{t("aiHub.firstChoice")}</p>
      <Radio.Group
        value={enabled}
        disabled={busy}
        onChange={(e) => setEnabled(e.target.value)}
      >
        <Radio value={true}>{t("aiHub.allowChoice")}</Radio>
        <Radio value={false}>{t("aiHub.denyChoice")}</Radio>
      </Radio.Group>
      {error && (
        <div className="ai-hub-alert" role="alert">
          {error}
        </div>
      )}
      <footer>
        <button disabled={busy} onClick={close}>
          {t("common.cancel")}
        </button>
        <button
          className="primary"
          disabled={busy || enabled === undefined}
          onClick={() => void confirm()}
        >
          {busy ? t("common.loading") : t("common.confirm")}
        </button>
      </footer>
    </Dialog>
  );
}

function ActiveServices({
  policy,
  context,
  services,
  save,
  blocked,
}: {
  policy: Policy | null;
  services: Service[];
  context: HubData["policyContext"];
  save: (value: PolicyDraft) => Promise<void>;
  blocked: boolean;
}) {
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  const draft = policyDraft(policy);
  return (
    <div className="ai-hub-subgrid hub-active-services">
      {(["web_search", "web_fetch"] as const).map((kind) => {
        const field =
          kind === "web_search" ? "webSearchServiceId" : "webFetchServiceId";
        const { fallback, unavailable } =
          kind === "web_search" ? context.webSearch : context.webFetch;
        const inherited = !fallback
          ? t("aiHub.notConfigured")
          : fallback === "builtin"
            ? t("aiHub.builtinFetch")
            : fallback === "unavailable"
              ? t("aiHub.unavailable")
              : t("aiHub.legacyService", { provider: fallback });
        return (
          <label key={field}>
            {kind === "web_search" ? t("aiHub.webSearch") : t("aiHub.webFetch")}
            <Select
              allowClear
              disabled={saving || blocked}
              value={draft[field]}
              placeholder={inherited}
              labelRender={({ label }) => label ?? t("aiHub.unavailable")}
              options={services
                .filter((s) => s.kind === kind && s.enabled)
                .map((s) => ({
                  value: s.id,
                  label: [s.provider, s.baseUrl].filter(Boolean).join(" · "),
                }))}
              onChange={async (value) => {
                setSaving(true);
                try {
                  await save({ ...draft, [field]: value ?? null });
                } finally {
                  setSaving(false);
                }
              }}
            />
            {draft[field] && (
              <small>{t("aiHub.afterClear", { service: inherited })}</small>
            )}
            {unavailable && (
              <small role="alert">
                {kind === "web_fetch"
                  ? t("aiHub.fetchFallback")
                  : t("aiHub.searchUnavailable")}
              </small>
            )}
          </label>
        );
      })}
    </div>
  );
}
function PolicyCard({
  policy,
  invalidOverride,
  save,
}: {
  policy: Policy | null;
  invalidOverride: boolean;
  save: (value: PolicyDraft) => Promise<void>;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => policyDraft(policy));
  const [busy, setBusy] = useState(false);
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
          <small>{t("aiHub.displayHelp")}</small>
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
          <small>{t("aiHub.historyHelp")}</small>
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
          <small>{t("aiHub.stepsHelp")}</small>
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
      {draft.revision === 0 ? (
        <div className="ai-hub-switch-row">
          <div>
            {t("aiHub.memberSwitch")}
            <small>{t("aiHub.beforeActivation")}</small>
          </div>
        </div>
      ) : (
        <div className="ai-hub-switch-row">
          <Switch
            aria-label={t("aiHub.memberSwitch")}
            checked={draft.chatMemberSwitchEnabled}
            onChange={(chatMemberSwitchEnabled) =>
              setDraft((v) => ({ ...v, chatMemberSwitchEnabled }))
            }
          />
          <div>
            {t("aiHub.memberSwitch")}
            <small>{t("aiHub.memberSwitchHelp")}</small>
          </div>
        </div>
      )}
      <div className="ai-hub-switch-row">
        <Switch
          aria-label={t("aiHub.memoryEnabled")}
          checked={draft.memoryEnabled}
          onChange={(memoryEnabled) =>
            setDraft((v) => ({ ...v, memoryEnabled }))
          }
        />
        <div>
          {t("aiHub.memoryEnabled")}
          <small>{t("aiHub.memoryHelp")}</small>
        </div>
      </div>
      {invalidOverride && (
        <div role="alert" className="ai-hub-alert">
          {t("aiHub.invalidImageOverride")}
        </div>
      )}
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

export function AIHubUnified({ onSkills }: { onSkills?: boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState(onSkills ? "skills" : "hub");
  const [version, setVersion] = useState(0);
  const [noticeRoot, setNoticeRoot] = useState<HTMLDivElement | null>(null);
  return (
    <section className="ai-hub-unified ai-management">
      <div className="hub-notice-root" ref={setNoticeRoot} />
      <div className="ai-hub-heading">
        <div>
          <h2>{t("aiHub.pageTitle")}</h2>
          <p className="subtle">{t("aiHub.lead")}</p>
        </div>
        <button
          className="ai-hub-refresh"
          onClick={() => setVersion((v) => v + 1)}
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
      {tab === "skills" ? (
        <HubSkills key={version} />
      ) : (
        <HubPanel key={version} noticeRoot={noticeRoot} />
      )}
    </section>
  );
}

type HubEditor =
  | {
      kind: "connection" | "rotate";
      value?: Connection;
      returnSlot?: SlotBinding;
    }
  | {
      kind: "model";
      value: { connection: Connection; model?: Model };
      returnSlot?: SlotBinding;
    }
  | {
      kind: "slot";
      value: { slot: Slot; binding: SlotBinding; resumed?: boolean };
    }
  | { kind: "service"; value?: Service };

function ModelProbe({
  model,
  busy,
  active,
  onProbe,
}: {
  model: Model;
  busy: string | null;
  active: boolean;
  onProbe: (model: Model, slot: Slot) => Promise<void>;
}) {
  const { t } = useI18n();
  const multiple = model.capabilities.length > 1;
  const count = model.capabilities.filter((cap) => verified(model, cap)).length;
  const pending = count < model.capabilities.length;
  const probe = (
    <button
      className={pending ? "ai-hub-probe-button" : "icon"}
      aria-label={t("aiHub.probe")}
      title={t("aiHub.probeHelp")}
      disabled={!!busy || !active}
      onClick={
        multiple ? undefined : () => void onProbe(model, model.capabilities[0]!)
      }
    >
      {pending ? (
        <ShieldCheck size={14} />
      ) : (
        <RefreshCw size={14} className={busy === model.id ? "spinning" : ""} />
      )}
      {pending && (busy === model.id ? t("common.loading") : t("aiHub.probe"))}
    </button>
  );
  return (
    <>
      {pending && (
        <em>
          {count
            ? t("aiHub.verifiedCount", {
                count,
                total: model.capabilities.length,
              })
            : t("aiHub.unverified")}
        </em>
      )}
      {multiple ? (
        <Dropdown
          trigger={["click"]}
          menu={{
            items: model.capabilities.map((slot) => ({
              key: slot,
              label: text(t, `aiHub.slot.${slot}`),
              icon: verified(model, slot) ? <Check size={14} /> : undefined,
              onClick: () => void onProbe(model, slot),
            })),
          }}
        >
          {probe}
        </Dropdown>
      ) : (
        probe
      )}
    </>
  );
}
function HubPanel({ noticeRoot }: { noticeRoot: HTMLDivElement | null }) {
  const { t } = useI18n();
  const [data, setData] = useState<HubData | null>(null),
    [bindings, setBindings] = useState<SlotBinding[]>([]),
    [operations, setOperations] = useState<RebuildOperation[] | null>([]),
    [historyLoading, setHistoryLoading] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [dialog, setDialog] = useState<HubEditor | null>(null),
    [probeBusy, setProbeBusy] = useState<string | null>(null),
    [firstPolicy, setFirstPolicy] = useState<PolicyDraft | null>(null),
    [pendingConfirm, setPendingConfirm] = useState<{
      title: string;
      message: string;
      run: () => Promise<void>;
      error?: string;
    } | null>(null),
    [confirmBusy, setConfirmBusy] = useState(false);
  const loadSequence = useRef(0);
  const mounted = useRef(false);
  const bindingSequence = useRef(0);
  const historyRequest = useRef<AbortController | null>(null);
  const awaitingCutover = useRef(false);
  const connectionsCard = useRef<HTMLElement>(null);
  async function fetchHub() {
    if (!mounted.current) return;
    const sequence = ++loadSequence.current;
    const bindingRead = ++bindingSequence.current;

    setError("");
    try {
      const [hub, slotResult] = await Promise.all([
        api<HubData>(path("/connections")),
        api<{ slots: SlotBinding[] }>(path("/slots")),
      ]);
      if (sequence !== loadSequence.current) return;
      setData(hub);
      if (bindingRead === bindingSequence.current)
        setBindings(slotResult.slots);
      return hub;
    } catch (e) {
      if (sequence === loadSequence.current) setError(safeError(t, e));
    }
  }
  async function load() {
    await fetchHub();
  }
  async function refreshOperations() {
    if (!mounted.current) return;
    historyRequest.current?.abort();
    const request = new AbortController();
    historyRequest.current = request;
    const { signal } = request;
    setHistoryLoading(true);
    try {
      const { items } = await api<{ items: RebuildOperation[] }>(
        rebuildPath(),
        undefined,
        undefined,
        signal,
      );
      if (signal.aborted) return;
      const running = items.some(rebuilding);
      // A completed swap can change the binding. Leave unsaved policy drafts alone.
      const missedCutover =
        operations === null && items.some((item) => item.swapConfirmed);
      if (!running && (awaitingCutover.current || missedCutover)) {
        const bindingRead = ++bindingSequence.current;
        const { slots } = await api<{ slots: SlotBinding[] }>(
          path("/slots"),
          undefined,
          undefined,
          signal,
        );
        if (signal.aborted) return;
        if (bindingRead === bindingSequence.current) setBindings(slots);
      }
      awaitingCutover.current = running;
      setOperations(items);
    } catch {
      if (!signal.aborted) setOperations(null);
    } finally {
      if (!signal.aborted) setHistoryLoading(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    void load();
    void refreshOperations();
    return () => {
      mounted.current = false;
      loadSequence.current++;
      historyRequest.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (historyLoading || !operations?.some(rebuilding)) return;
    const timer = window.setTimeout(() => void refreshOperations(), 2500);
    return () => window.clearTimeout(timer);
  }, [operations, historyLoading]);
  const modelById = useMemo(
    () => new Map((data?.models ?? []).map((model) => [model.id, model])),
    [data],
  );
  async function putPolicy(value: PolicyDraft) {
    await api(path("/policy"), "PUT", value);
    setNotice(t("aiHub.changesSaved"));
    await load();
  }
  async function savePolicy(value: PolicyDraft) {
    if (value.revision === 0) return setFirstPolicy(value);
    try {
      await putPolicy(value);
    } catch (e) {
      setError(safeError(t, e));
    }
  }

  async function probeModel(model: Model, slot: Slot) {
    setProbeBusy(model.id);
    setError("");
    setNotice("");
    try {
      const ms = await testCapability(model, slot);
      setNotice(t("aiHub.passed", { ms }));
      await load();
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setProbeBusy(null);
    }
  }
  if (!data) return <p>{error || t("common.loading")}</p>;
  const activeConnections = data.connections.filter(
    (c) => c.enabled && !c.archivedAt,
  );
  const activeModels = data.models.filter(
    (m) =>
      !m.archivedAt && activeConnections.some((c) => c.id === m.connectionId),
  );
  const policy = data.policy ?? data.policyContext.defaults;
  const invalidOverride = invalidImageOverride(
    policyDraft(policy),
    activeModels,
  );
  const hasConnections = data.connections.length > 0;
  function returnFromEditor(binding?: SlotBinding) {
    setDialog(
      binding
        ? {
            kind: "slot",
            value: { slot: binding.slot, binding, resumed: true },
          }
        : null,
    );
  }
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
              <article className="ai-hub-slot-card" data-slot={slot} key={slot}>
                <div className="ai-hub-slot-icon">
                  <Icon size={18} />
                </div>
                <div className="ai-hub-slot-copy" id={`hub-slot-${slot}`}>
                  <strong>{text(t, `aiHub.slot.${slot}`)}</strong>
                  <span>
                    {model && verified(model, slot)
                      ? model.alias
                      : slotStatus(binding, hasChatBinding, t)}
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
        {operations === null ? (
          <section className="ai-hub-operations">
            <div className="ai-hub-alert" role="alert">
              {t("aiHub.rebuildHistoryFailed")}
            </div>
            <button
              disabled={historyLoading}
              onClick={() => void refreshOperations()}
            >
              {t("shell.retry")}
            </button>
          </section>
        ) : (
          <RebuildOperations items={operations} refresh={refreshOperations} />
        )}
      </section>
      <section className="ai-hub-card" ref={connectionsCard} tabIndex={-1}>
        <SectionHeading
          icon={Server}
          title={t("aiHub.connectionsTitle")}
          help={hasConnections ? t("aiHub.connectionsHelp") : undefined}
          action={
            <div className="ai-hub-inline-actions">
              {hasConnections && addConnectionButton}
              <HubMigration
                noticeRoot={noticeRoot}
                refresh={load}
                notify={setNotice}
                showConnections={() => {
                  connectionsCard.current?.focus({ preventScroll: true });
                  connectionsCard.current?.scrollIntoView?.({ block: "start" });
                }}
              />
            </div>
          }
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

                        <ModelProbe
                          model={model}
                          busy={probeBusy}
                          active={connection.enabled}
                          onProbe={probeModel}
                        />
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
        <ActiveServices
          context={data.policyContext}
          save={savePolicy}
          policy={policy}
          services={data.services}
          blocked={invalidOverride}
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
              <span className={`ai-hub-status ${service.enabled ? "on" : ""}`}>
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

      <PolicyCard
        key={data.policy?.revision ?? 0}
        policy={policy}
        invalidOverride={invalidOverride}
        save={savePolicy}
      />
      {(dialog?.kind === "connection" || dialog?.kind === "rotate") && (
        <ConnectionDialog
          connection={dialog.value}
          initialSlot={dialog.returnSlot?.slot}
          close={() => returnFromEditor(dialog.returnSlot)}
          saved={async (id) => {
            const updated = await fetchHub();
            const connection = updated?.connections.find((c) => c.id === id);
            if (
              dialog.returnSlot &&
              connection &&
              !updated?.models.some((m) => m.connectionId === id)
            ) {
              setDialog({
                kind: "model",
                value: { connection },
                returnSlot: dialog.returnSlot,
              });
              return;
            }
            returnFromEditor(dialog.returnSlot);
          }}
        />
      )}
      {dialog?.kind === "model" && (
        <ModelDialog
          connection={dialog.value.connection}
          model={dialog.value.model}
          connections={activeConnections}
          initialSlot={dialog.returnSlot?.slot}
          close={() => returnFromEditor(dialog.returnSlot)}
          saved={async () => {
            await load();
            returnFromEditor(dialog.returnSlot);
          }}
        />
      )}
      {dialog?.kind === "slot" && (
        <SlotDialog
          firstSave={setFirstPolicy}
          slot={dialog.value.slot}
          binding={dialog.value.binding}
          resumed={dialog.value.resumed}
          addConnection={() =>
            setDialog({ kind: "connection", returnSlot: dialog.value.binding })
          }
          addModel={() =>
            setDialog(
              activeConnections[0]
                ? {
                    kind: "model",
                    value: { connection: activeConnections[0] },
                    returnSlot: dialog.value.binding,
                  }
                : { kind: "connection", returnSlot: dialog.value.binding },
            )
          }
          connections={activeConnections}
          models={activeModels}
          policy={policy}
          reload={load}
          close={() => setDialog(null)}
          saved={async (queued) => {
            setDialog(null);
            setNotice(t(queued ? "aiHub.rebuildQueued" : "aiHub.changesSaved"));
            if (queued) {
              awaitingCutover.current = true;
              setOperations([]);
              void refreshOperations();
            }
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
      {firstPolicy && (
        <FirstPolicyDialog
          close={() => setFirstPolicy(null)}
          submit={(chatMemberSwitchEnabled) =>
            putPolicy({ ...firstPolicy, chatMemberSwitchEnabled })
          }
        />
      )}
      {pendingConfirm && (
        <ConfirmDialog
          title={pendingConfirm.title}
          message={pendingConfirm.message}
          error={pendingConfirm.error}
          busy={confirmBusy}
          close={() => !confirmBusy && setPendingConfirm(null)}
          confirm={() => {
            setConfirmBusy(true);
            void pendingConfirm
              .run()
              .then(() => setPendingConfirm(null))
              .catch((e) =>
                setPendingConfirm({
                  ...pendingConfirm,
                  error: safeError(t, e),
                }),
              )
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
