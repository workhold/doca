import { useEffect, useRef, useState } from "react";
import { Select } from "antd";
import type { MessageKey } from "@doca/i18n";
import type {
  HubBinding,
  HubCatalogModel,
  HubSlot,
} from "@core/modules/ai/hub.js";
import { useI18n } from "@web/shared/i18n.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { hubApi, hubError, hubErrorCode } from "./hub-client.js";

type Probe = {
  ok: boolean;
  code: string;
  elapsedMs: number;
  dimensions?: number;
};

export function HubAssignment({
  slot,
  binding,
  models,
  close,
  changed,
  conflict,
}: {
  slot: HubSlot;
  binding: HubBinding;
  models: HubCatalogModel[];
  close: () => void;
  changed: (queued: boolean) => void;
  conflict: () => void;
}) {
  const { t } = useI18n();
  const choices = models.filter((m) => m.capabilities.includes(slot));
  const [id, select] = useState(binding.modelId ?? choices[0]?.id);
  const choice = choices.find((m) => m.id === id);
  const [consent, authorize] = useState(false);
  const [step, setStep] = useState<"select" | "clear" | "rebuild">("select");
  const [busy, setBusy] = useState<"probe" | "save">();
  const [probe, setProbe] = useState<Probe>();
  const [error, setError] = useState<MessageKey>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const clearing = step === "clear",
    rebuilding = step === "rebuild";
  function reset() {
    setError(undefined);
    authorize(false);
    setProbe(undefined);
    setStep("select");
  }
  async function submit(action: "probe" | "save") {
    if (request.current || (!clearing && !choice)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(action);
    setError(undefined);
    setProbe(undefined);
    try {
      if (action === "probe") {
        const result = await hubApi<Probe>(
          "/probe",
          "POST",
          { modelId: id, slot },
          controller.signal,
        );
        if (!controller.signal.aborted) setProbe(result);
        return;
      }
      const result = await hubApi<{ operationId?: string }>(
        "/slots/" + slot,
        "PUT",
        {
          revision: binding.revision,
          modelId: clearing ? null : id,
          confirmExternal: !clearing && consent,
          ...(rebuilding ? { confirmRebuild: true } : {}),
        },
        controller.signal,
      );
      if (!controller.signal.aborted) changed(!!result.operationId);
    } catch (e) {
      if (controller.signal.aborted) return;
      if (
        action === "save" &&
        slot === "embedding" &&
        hubErrorCode(e) === "ai_hub_rebuild_required"
      ) {
        if (clearing) setError("aiHub.clearBlocked");
        else setStep("rebuild");
      } else if (hubError(e) === "aiHub.conflict") conflict();
      else setError(hubError(e));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }
  return (
    <Dialog
      className="hub-assign-dialog modal-compact"
      title={t(`aiHub.slot.${slot}`)}
      close={() => {
        if (busy !== "save") close();
      }}
    >
      {clearing ? (
        <p>{t(`aiHub.fallback.${slot}`)}</p>
      ) : !choices.length ? (
        <p>{t("aiHub.empty")}</p>
      ) : (
        <>
          <label>
            {t("aiHub.choose")}
            <Select
              aria-label={t("aiHub.choose")}
              disabled={!!busy || rebuilding}
              value={id}
              showSearch
              optionFilterProp="label"
              options={choices.map((m) => ({
                value: m.id,
                label: [m.alias, m.model, m.id.slice(4, 12)].join(" · "),
              }))}
              onChange={(v) => {
                select(v);
                reset();
              }}
            />
          </label>
          {choice && (
            <>
              <div className="hub-endpoint">
                <strong>{choice.model}</strong>
                <small>
                  {choice.origin}
                  {choice.basePath}
                </small>
              </div>
              {!rebuilding && (
                <>
                  <div className="hub-test">
                    <button
                      className="hub-probe"
                      aria-disabled={!!busy}
                      onClick={() => void submit("probe")}
                    >
                      {t(busy === "probe" ? "common.loading" : "aiHub.probe")}
                    </button>
                    {probe &&
                      (probe.ok ? (
                        <span role="status">
                          {t("aiHub.passed", { ms: probe.elapsedMs })}
                          {probe.dimensions &&
                            " · " +
                              t("aiHub.dimensions", {
                                count: probe.dimensions,
                              })}
                        </span>
                      ) : (
                        <span role="alert">
                          {t(
                            probe.code === "timeout"
                              ? "aiHub.probeTimeout"
                              : "aiHub.probeFailed",
                          )}
                        </span>
                      ))}
                  </div>
                  <small className="subtle">{t("aiHub.probeHelp")}</small>
                </>
              )}
              <p>{t(`aiHub.notice.${slot}`)}</p>
              {rebuilding ? (
                <div className="hub-warning" role="alert">
                  {t("aiHub.rebuildHelp")}
                </div>
              ) : (
                <label className="hub-consent">
                  <input
                    type="checkbox"
                    disabled={!!busy}
                    checked={consent}
                    onChange={(e) => authorize(e.target.checked)}
                  />
                  {t("aiHub.consent")}
                </label>
              )}
            </>
          )}
        </>
      )}
      {error && (
        <div role="alert" className="hub-warning">
          {t(error)}
        </div>
      )}
      <footer>
        {binding.modelId && step === "select" && (
          <button
            className="hub-clear"
            disabled={!!busy}
            onClick={() => {
              reset();
              setStep("clear");
            }}
          >
            {t("aiHub.clear")}
          </button>
        )}
        <button disabled={busy === "save"} onClick={close}>
          {t("common.cancel")}
        </button>
        {(choice || clearing) && (
          <button
            className="primary"
            disabled={
              !!busy || (!clearing && (!consent || id === binding.modelId))
            }
            onClick={() => void submit("save")}
          >
            {t(
              busy === "save"
                ? "common.loading"
                : clearing
                  ? "aiHub.clear"
                  : rebuilding
                    ? "aiHub.rebuild"
                    : "aiHub.assign",
            )}
          </button>
        )}
      </footer>
    </Dialog>
  );
}
