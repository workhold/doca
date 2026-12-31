import { useState } from "react";
import { InputNumber, Radio, Select } from "antd";
import { Check, Plus, ShieldCheck } from "lucide-react";
import { useI18n } from "@web/shared/i18n.js";
import { api } from "@web/shared/api.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import {
  path,
  text,
  errorCode,
  safeError,
  verified,
  policyDraft,
  invalidImageOverride,
  type Model,
  type Connection,
  type Slot,
  type SlotBinding,
  type Policy,
  type PolicyDraft,
} from "./hub-view.js";

export async function testCapability(model: Model, slot: Slot) {
  const result = await api<{ ok: boolean; elapsedMs: number; slot: Slot }>(
    path(`/models/${model.id}/probe`),
    "POST",
    { slot, revision: model.revision },
  );
  if (!result.ok || result.slot !== slot || !(result.elapsedMs > 0))
    throw new Error("ai_hub_probe_failed");
  return result.elapsedMs;
}

function ImageOverrides({
  models,
  policy,
  firstSave,
  busy,
  run,
}: {
  models: Model[];
  policy: Policy | null;
  firstSave: (draft: PolicyDraft) => void;
  busy: boolean;
  run: (action: () => Promise<void>) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(() => policyDraft(policy));
  const [consent, setConsent] = useState(false);
  const invalid = invalidImageOverride(draft, models);
  const fields = {
    generate: "imageGenerateModelId",
    reference: "imageReferenceModelId",
    edit: "imageEditModelId",
  } as const;
  const changed = Object.values(fields).some(
    (field) => draft[field] !== policyDraft(policy)[field],
  );
  const needsConsent = Object.values(fields).some(
    (field) => draft[field] && draft[field] !== policyDraft(policy)[field],
  );
  return (
    <details className="hub-image-settings" open={invalid || undefined}>
      <summary>{t("aiHub.imageOptions")}</summary>
      <div className="ai-hub-subgrid">
        {(["generate", "reference", "edit"] as const).map((operation) => {
          const field = fields[operation];
          return (
            <label key={field}>
              {text(t, `aiHub.imageOverride.${operation}`)}
              <Select
                disabled={busy}
                allowClear
                placeholder={t("aiHub.slot.image_generation")}
                labelRender={({ label }) => label ?? t("aiHub.unavailable")}
                value={draft[field] ?? undefined}
                onChange={(value) => {
                  setConsent(false);
                  setDraft((old) => ({ ...old, [field]: value ?? null }));
                }}
                options={models.map((m) => ({ value: m.id, label: m.alias }))}
              />
            </label>
          );
        })}
      </div>
      {invalid && (
        <div role="alert" className="ai-hub-alert">
          {t("aiHub.invalidImageOverride")}
        </div>
      )}
      {needsConsent && (
        <label className="check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          {t("aiHub.externalizationConsent")}
        </label>
      )}
      <button
        disabled={!changed || busy || invalid || (needsConsent && !consent)}
        onClick={() => {
          if (draft.revision === 0) return firstSave(draft);
          run(async () => {
            await api(path("/policy"), "PUT", draft);
          });
        }}
      >
        {t("aiHub.saveOverrides")}
      </button>
    </details>
  );
}

type Props = {
  slot: Slot;
  binding: SlotBinding;
  resumed?: boolean;
  models: Model[];
  connections: Connection[];
  policy: Policy | null;
  firstSave: (draft: PolicyDraft) => void;
  addModel: () => void;
  addConnection: () => void;
  close: () => void;
  reload: () => Promise<void>;
  saved: (queued: boolean) => Promise<void>;
};
export function SlotDialog({
  slot,
  binding,
  resumed,
  models,
  connections,
  policy,
  firstSave,
  addModel,
  addConnection,
  close,
  reload,
  saved,
}: Props) {
  const { t } = useI18n();
  const summary = slot === "search_summary";
  const ready = models.filter((m) => verified(m, slot));
  const pending = models.filter(
    (m) => m.capabilities.includes(slot) && !verified(m, slot),
  );
  const other = models.filter((m) => !m.capabilities.includes(slot));
  const [inherit, setInherit] = useState(
    summary && !resumed && !binding.modelId && !binding.legacyModelId,
  );
  const [selected, setSelected] = useState(
    binding.modelId ?? ready[0]?.id ?? "",
  );
  const [consent, setConsent] = useState(false),
    [rebuild, setRebuild] = useState(false);
  const [working, setWorking] = useState(""),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  const [dims, setDims] = useState<Record<string, number | null>>({});
  const busy = !!working;
  const chosen = inherit ? undefined : ready.find((m) => m.id === selected);
  const unbinding =
    (inherit || (!summary && !selected && consent)) &&
    !!(binding.modelId || binding.legacyModelId);
  const choose = (id: string) => {
    setSelected(id);
    setConsent(false);
    setRebuild(false);
    setError("");
  };
  async function change(id: string, action: () => Promise<string | void>) {
    setWorking(id);
    setError("");
    setSuccess("");
    try {
      const message = await action();
      await reload();
      setSuccess(message || t("aiHub.changesSaved"));
    } catch (e) {
      setError(safeError(t, e));
    } finally {
      setWorking("");
    }
  }
  async function submit() {
    if (busy || (!unbinding && (!chosen || !consent))) return;
    setWorking("bind");
    setError("");
    try {
      const result = await api<{ operationId?: string }>(
        path(`/slots/${slot}`),
        "PUT",
        {
          revision: binding.revision,
          modelId: chosen?.id ?? null,
          confirmExternal: true,
          ...(rebuild ? { confirmRebuild: true } : {}),
        },
      );
      await saved(!!result.operationId);
    } catch (e) {
      if (slot === "embedding" && errorCode(e) === "ai_hub_rebuild_required")
        setRebuild(true);
      else setError(safeError(t, e));
    } finally {
      setWorking("");
    }
  }
  const groups = {
    readyGroup: ready,
    pendingGroup: pending,
    otherGroup: other,
  };
  return (
    <Dialog
      title={text(t, `aiHub.slot.${slot}`)}
      close={() => !busy && close()}
      className="ai-hub-dialog hub-slot-dialog"
    >
      {summary && (
        <Radio.Group
          disabled={busy}
          value={inherit}
          onChange={(e) => {
            setInherit(e.target.value);
            choose(binding.modelId ?? ready[0]?.id ?? "");
          }}
        >
          <Radio value={true}>{t("aiHub.inheritChat")}</Radio>
          <Radio value={false}>{t("aiHub.dedicated")}</Radio>
        </Radio.Group>
      )}
      {inherit ? (
        <p className="ai-hub-notice">{t("aiHub.usesChat")}</p>
      ) : (
        <>
          {!ready.length && (
            <div className="ai-hub-setup">
              <strong>{t("aiHub.noEligibleModel")}</strong>
              <p className="subtle">
                {t(
                  connections.length
                    ? "aiHub.testModelHint"
                    : "aiHub.setupModelHint",
                )}
              </p>
            </div>
          )}
          {pending.length > 0 && (
            <p className="subtle">{t("aiHub.probeHelp")}</p>
          )}
          {Object.entries(groups).map(
            ([group, items]) =>
              items.length > 0 && (
                <section
                  key={group}
                  data-group={group}
                  className="hub-model-group"
                >
                  <h4>
                    {text(t, `aiHub.${group}`)} · {items.length}
                  </h4>
                  {items.map((m) => {
                    const connection = connections.find(
                      (c) => c.id === m.connectionId,
                    )!;
                    const allowed = !(
                      ["anthropic", "gemini"].includes(connection.protocol) &&
                      ["embedding", "rerank"].includes(slot)
                    );
                    const needsSize =
                      slot === "embedding" && group === "otherGroup" && allowed;
                    const modelName = (
                      <span className="hub-model-choice">
                        <strong>{m.alias}</strong>
                        <small>
                          {connection.name} · {m.upstreamModel}
                        </small>
                      </span>
                    );
                    return (
                      <div key={m.id} className="hub-model-choice-row">
                        {group === "readyGroup" ? (
                          <label className="check">
                            <input
                              type="radio"
                              name="hub-slot-target"
                              disabled={busy}
                              checked={m.id === selected}
                              onChange={() => choose(m.id)}
                            />
                            {modelName}
                          </label>
                        ) : (
                          <>
                            {modelName}
                            {needsSize && (
                              <InputNumber
                                min={1}
                                max={65536}
                                precision={0}
                                value={dims[m.id]}
                                aria-label={t("aiHub.vectorSize")}
                                placeholder={t("aiHub.vectorSize")}
                                onChange={(v) =>
                                  setDims((prev) => ({ ...prev, [m.id]: v }))
                                }
                              />
                            )}
                            {group === "pendingGroup" ? (
                              <button
                                disabled={busy}
                                onClick={() =>
                                  void change(m.id, async () => {
                                    const ms = await testCapability(m, slot);
                                    choose(m.id);
                                    return t("aiHub.passed", { ms });
                                  })
                                }
                              >
                                <ShieldCheck size={15} />
                                {working === m.id
                                  ? t("common.loading")
                                  : t("aiHub.probe")}
                              </button>
                            ) : (
                              <button
                                disabled={
                                  busy || !allowed || (needsSize && !dims[m.id])
                                }
                                onClick={() =>
                                  void change(m.id, async () => {
                                    await api(
                                      path(`/models/${m.id}`),
                                      "PATCH",
                                      {
                                        revision: m.revision,
                                        capabilities: [...m.capabilities, slot],
                                        ...(needsSize
                                          ? { dimensions: dims[m.id] }
                                          : {}),
                                      },
                                    );
                                  })
                                }
                              >
                                {t(
                                  !allowed
                                    ? "aiHub.unsupported"
                                    : working === m.id
                                      ? "common.loading"
                                      : "aiHub.addCapability",
                                )}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </section>
              ),
          )}
          {chosen && (
            <p className="ai-hub-notice">
              {text(t, `aiHub.slotNotice.${slot}`)} ·{" "}
              {text(t, `aiHub.notice.${slot}`)}
            </p>
          )}
          {chosen && !rebuild && (
            <label className="check">
              <input
                type="checkbox"
                disabled={busy}
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              {t("aiHub.externalizationConsent")}
            </label>
          )}
          {slot === "image_generation" && (
            <ImageOverrides
              key={policy?.revision ?? 0}
              policy={policy}
              firstSave={firstSave}
              models={ready}
              busy={busy}
              run={(action) => void change("image", action)}
            />
          )}
        </>
      )}
      {unbinding && <p className="ai-hub-notice">{t("aiHub.unbind")}</p>}
      {rebuild && (
        <div role="alert" className="ai-hub-alert">
          {t("aiHub.rebuildConfirm")}
        </div>
      )}
      {success && (
        <div className="ai-hub-success" role="status">
          <Check size={15} />
          {success}
        </div>
      )}
      {error && (
        <div className="ai-hub-alert" role="alert">
          {error}
        </div>
      )}
      <footer>
        <button disabled={busy} onClick={addModel}>
          <Plus size={14} />
          {t("aiHub.addModel")}
        </button>
        <button disabled={busy} onClick={addConnection}>
          <Plus size={14} />
          {t("aiHub.addConnection")}
        </button>
        {!summary &&
          (binding.modelId || binding.legacyModelId) &&
          !rebuild &&
          !unbinding && (
            <button
              className="danger"
              disabled={busy}
              onClick={() => {
                choose("");
                setConsent(true);
              }}
            >
              {t("aiHub.unbind")}
            </button>
          )}
        <button disabled={busy} onClick={close}>
          {t("common.cancel")}
        </button>
        {(unbinding || (ready.length > 0 && !inherit)) && (
          <button
            className="primary"
            disabled={busy || (!unbinding && (!chosen || !consent))}
            onClick={() => void submit()}
          >
            {working === "bind"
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
