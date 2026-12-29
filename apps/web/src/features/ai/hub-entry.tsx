import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AutoComplete, Input, Select } from "antd";
import type { MessageKey } from "@doca/i18n";
import type {
  gateways,
  HubCatalogModel,
  HubSlot,
} from "@core/modules/ai/hub.js";
import {
  type aiProviders,
  embeddingSource,
  supportsRerank,
} from "@core/modules/ai/providers.js";
import { Dialog } from "@web/features/documents/dialogs.js";
import { useI18n } from "@web/shared/i18n.js";
import { gatewayNames, hubApi, hubError } from "./hub-client.js";
import "./hub-entry.css";

type Gateway = (typeof gateways)[number];
type Provider = (typeof aiProviders)[number];
export type HubEntryInitial = {
  source?: "direct" | "gateway";
  provider?: string;
  gateway?: string;
  origin?: string;
  basePath?: string;
  model?: string;
  capabilities?: readonly HubSlot[];
  discovered?: readonly string[];
  truncated?: boolean;
};

type EntryProps = {
  providers: readonly Provider[];
  gateways: readonly Gateway[];
  initial?: HubEntryInitial;
  close: () => void;
  saved: (model: HubCatalogModel) => void;
};

function preset(
  providers: readonly Provider[],
  gateways: readonly Gateway[],
  initial: HubEntryInitial,
) {
  const source = initial.source ?? "direct";
  const provider =
    source === "gateway"
      ? initial.provider === "openai"
        ? "openai"
        : "compatible"
      : (providers.find((p) => p.id === initial.provider)?.id ??
        providers[0]!.id);
  const gateway = gateways.find((id) => id === initial.gateway) ?? gateways[0]!;
  const base =
    source === "direct" && providers.find((p) => p.id === provider)?.baseUrl;
  const url = base ? new URL(base) : undefined;
  const origin = initial.origin ?? url?.origin ?? "";
  const basePath = initial.basePath ?? url?.pathname ?? "/v1";
  const apiMode =
    provider === "openai" || provider === "azure" ? "responses" : "chat";
  return { source, provider, gateway, origin, basePath, apiMode };
}

const dedicated = (slot: HubSlot) => slot === "embedding" || slot === "rerank";

export function HubEntryDialog({
  providers,
  gateways,
  initial = {},
  close,
  saved,
}: EntryProps) {
  const { t } = useI18n();
  const formId = useId();
  const key = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<"discover" | "save">();
  const [error, setError] = useState<MessageKey>();
  const [target, setTarget] = useState(() =>
    preset(providers, gateways, initial),
  );
  const [model, setModel] = useState(initial.model ?? "");
  const [alias, setAlias] = useState(initial.model?.slice(0, 80) ?? "");

  const [ids, setIds] = useState(initial.discovered);
  const [truncated, setTruncated] = useState(initial.truncated ?? false);
  const gateway = target.source === "gateway";
  const provider = target.provider;
  const modelLabel = t(
    provider === "azure" ? "aiAdmin.azureDeployment" : "aiAdmin.modelId",
  );
  const choices: HubSlot[] = ["chat", "vision", "search_summary"];
  if (embeddingSource(provider)) choices.push("embedding");
  if (supportsRerank(provider)) choices.push("rerank");
  const [slots, setSlots] = useState<readonly HubSlot[]>(() => {
    const selected =
      initial.capabilities?.filter((c) => choices.includes(c)) ?? [];
    const single = selected.find(dedicated);
    return single ? [single] : selected.length ? selected : ["chat"];
  });
  const generative = !slots.some(dedicated);
  const protocol =
    generative && (gateway || provider === "openai" || provider === "azure");

  useEffect(() => () => active.current?.abort(), []);

  // Never retain a key in React state or transfer it to a different destination.
  function clearDirectory() {
    setIds(undefined);
    setTruncated(false);
    setError(undefined);
  }
  function changeTarget(next: typeof target, reset = false) {
    if (key.current) key.current.value = "";
    clearDirectory();
    setTarget(next);
    if (reset) {
      setModel("");
      setAlias("");
      setSlots(["chat"]);
    }
  }
  function toggle(slot: HubSlot, checked: boolean) {
    setSlots(
      !checked
        ? slots.filter((s) => s !== slot)
        : dedicated(slot)
          ? [slot]
          : [...slots.filter((s) => !dedicated(s)), slot],
    );
  }
  function done() {
    if (busy === "save") return;
    active.current?.abort();
    if (key.current) key.current.value = "";
    close();
  }
  async function send(action: "discover" | "save", form?: HTMLFormElement) {
    if (active.current) return;
    const origin = target.origin.trim(),
      basePath = target.basePath.trim(),
      apiKey = key.current?.value;
    if (
      !origin ||
      (!apiKey && provider !== "ollama") ||
      (form && (!slots.length || !model.trim() || !alias.trim()))
    )
      return setError(
        form ? "aiHub.entry.required" : "aiHub.entry.gatewayRequired",
      );
    const controller = new AbortController();
    active.current = controller;
    setBusy(action);
    setError(undefined);
    const access = {
      origin,
      basePath,
      ...(apiKey ? { apiKey } : {}),
      ...(gateway ? { gateway: target.gateway } : {}),
    };
    try {
      if (!form) {
        const directory = await hubApi<{
          models: { id: string }[];
          truncated: boolean;
        }>("/discover", "POST", access, controller.signal);
        if (controller.signal.aborted) return;
        setIds(directory.models.map((m) => m.id));
        setTruncated(directory.truncated);
        return;
      }
      const data = new FormData(form);
      const numeric: Record<string, number> = {};
      for (const name of [
        "dimensions",
        "maxInput",
        "maxOutput",
        "inputRate",
        "outputRate",
      ]) {
        if (data.get(name)) numeric[name] = Number(data.get(name));
      }
      const apiVersion = String(data.get("apiVersion") ?? "").trim();
      const result = await hubApi<HubCatalogModel>(
        "/models",
        "POST",
        {
          ...access,
          ...numeric,
          provider,
          source: target.source,
          model: model.trim(),
          alias: alias.trim(),
          capabilities: slots,
          ...(protocol ? { apiMode: target.apiMode } : {}),
          ...(apiVersion ? { apiVersion } : {}),
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (key.current) key.current.value = "";
      saved(result);
    } catch (e) {
      if (!controller.signal.aborted) setError(hubError(e));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(undefined);
    }
  }
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void send("save", event.currentTarget);
  };
  return (
    <Dialog
      className="ai-admin ai-config-dialog ai-hub-entry modal-compact"
      title={t("aiHub.entry.title")}
      close={done}
    >
      <form id={formId} onSubmit={submit} autoComplete="off" aria-busy={!!busy}>
        <div className="ai-admin-grid">
          <fieldset className="hub-entry-source">
            <legend>{t("aiHub.entry.source")}</legend>
            {(["direct", "gateway"] as const).map((source) => (
              <label key={source}>
                <input
                  type="radio"
                  name="source"
                  value={source}
                  disabled={!!busy}
                  checked={source === target.source}
                  onChange={() =>
                    changeTarget(preset(providers, gateways, { source }), true)
                  }
                />
                {t(`aiHub.${source}`)}
              </label>
            ))}
          </fieldset>
          {gateway ? (
            <label>
              {t("aiHub.gateway")}
              <Select
                aria-label={t("aiHub.gateway")}
                value={target.gateway}
                disabled={!!busy}
                options={gateways.map((value) => ({
                  value,
                  label: gatewayNames[value],
                }))}
                onChange={(id) =>
                  changeTarget(
                    preset(providers, gateways, {
                      source: "gateway",
                      gateway: id,
                    }),
                    true,
                  )
                }
              />
            </label>
          ) : (
            <label>
              {t("aiAdmin.vendorType")}
              <Select
                aria-label={t("aiAdmin.vendorType")}
                showSearch
                optionFilterProp="label"
                value={provider}
                disabled={!!busy}
                options={providers.map(({ id }) => ({
                  value: id,
                  label: t(`aiAdmin.provider.${id}`),
                }))}
                onChange={(id) =>
                  changeTarget(
                    preset(providers, gateways, { provider: id }),
                    true,
                  )
                }
              />
            </label>
          )}
          <label>
            {t("aiHub.entry.origin")}
            <Input
              type="url"
              name="origin"
              placeholder="https://models.example.org"
              required
              maxLength={512}
              value={target.origin}
              disabled={!!busy}
              onChange={(e) =>
                changeTarget({ ...target, origin: e.target.value })
              }
            />
          </label>
          <label>
            {t("aiHub.entry.base")}
            <Input
              name="basePath"
              placeholder="/v1"
              maxLength={200}
              value={target.basePath}
              disabled={!!busy}
              onChange={(e) =>
                changeTarget({ ...target, basePath: e.target.value })
              }
            />
          </label>
          <small className="ai-field-wide subtle">
            {t("aiHub.entry.allowed")}
          </small>
          <div className="ai-field-wide hub-entry-auth">
            <label>
              {t(
                provider === "ollama"
                  ? "aiAdmin.apiKeyOptional"
                  : "aiAdmin.apiKey",
              )}
              <input
                ref={key}
                name="apiKey"
                type="password"
                autoComplete="new-password"
                maxLength={8000}
                required={provider !== "ollama"}
                readOnly={!!busy}
                onChange={() => {
                  if (ids !== initial.discovered) clearDirectory();
                  else setError(undefined);
                }}
              />
            </label>
            {gateway && (
              <button
                type="button"
                className="hub-discover"
                aria-disabled={!!busy}
                onClick={() => void send("discover")}
              >
                {t(busy === "discover" ? "common.loading" : "aiHub.discover")}
              </button>
            )}
          </div>
          {gateway && (
            <small className="ai-field-wide subtle">
              {t("aiHub.entry.discovery")}
            </small>
          )}
          <label>
            {modelLabel}
            <AutoComplete
              aria-label={modelLabel}
              placeholder={t("aiAdmin.modelIdPlaceholder")}
              value={model}
              disabled={!!busy}
              maxLength={160}
              options={ids?.map((value) => ({ value }))}
              filterOption={(query, option) =>
                String(option?.value)
                  .toLowerCase()
                  .includes(query.toLowerCase())
              }
              onChange={(value) => {
                setModel(value);
                if (!alias || alias === model.slice(0, 80))
                  setAlias(value.slice(0, 80));
              }}
            />
          </label>
          <label>
            {t("aiAdmin.alias")}
            <Input
              name="alias"
              value={alias}
              required
              maxLength={80}
              disabled={!!busy}
              onChange={(e) => setAlias(e.target.value)}
            />
          </label>
          {ids && (
            <small className="ai-field-wide subtle" role="status">
              {t(
                !ids.length
                  ? "aiHub.noMatches"
                  : truncated
                    ? "aiHub.truncated"
                    : "aiHub.entry.discovered",
              )}
            </small>
          )}
          <fieldset className="ai-field-wide hub-entry-options">
            <legend>{t("aiHub.entry.capabilities")}</legend>
            {choices.map((slot) => (
              <label key={slot}>
                <input
                  type="checkbox"
                  value={slot}
                  checked={slots.includes(slot)}
                  disabled={!!busy}
                  onChange={(e) => toggle(slot, e.target.checked)}
                />
                {t(`aiHub.slot.${slot}`)}
              </label>
            ))}
          </fieldset>
          {choices.some(dedicated) && (
            <small className="ai-field-wide subtle">
              {t("aiHub.entry.exclusive")}
            </small>
          )}
          {slots.includes("embedding") && (
            <label>
              {t("aiAdmin.dimensions")}
              <Input
                type="number"
                min={1}
                max={65536}
                required
                name="dimensions"
                disabled={!!busy}
              />
            </label>
          )}
          {protocol && (
            <label>
              {t("aiAdmin.protocol")}
              <Select
                aria-label={t("aiAdmin.protocol")}
                value={target.apiMode}
                disabled={!!busy}
                options={[
                  { label: "Chat Completions", value: "chat" },
                  { label: "Responses API", value: "responses" },
                ]}
                onChange={(apiMode) => setTarget({ ...target, apiMode })}
              />
            </label>
          )}
          {provider === "azure" && (
            <label>
              {t("aiAdmin.apiVersion")}
              <Input name="apiVersion" maxLength={60} disabled={!!busy} />
            </label>
          )}
          <details className="ai-field-wide hub-entry-advanced">
            <summary>{t("aiHub.entry.advanced")}</summary>
            <div className="ai-admin-grid">
              <label>
                {t("aiAdmin.maxInput")}
                <Input
                  name="maxInput"
                  type="number"
                  min={1000}
                  max={10000000}
                  defaultValue={8192}
                  required
                  disabled={!!busy}
                />
              </label>
              {generative && (
                <label>
                  {t("aiAdmin.maxOutput")}
                  <Input
                    name="maxOutput"
                    type="number"
                    min={32}
                    max={1000000}
                    defaultValue={1024}
                    required
                    disabled={!!busy}
                  />
                </label>
              )}
              <label>
                {t("aiusage.inputRate")}
                <Input
                  name="inputRate"
                  type="number"
                  step="0.000001"
                  min={0}
                  max={1000}
                  defaultValue={1}
                  required
                  disabled={!!busy}
                />
              </label>
              {generative && (
                <label>
                  {t("aiusage.outputRate")}
                  <Input
                    name="outputRate"
                    type="number"
                    step="0.000001"
                    min={0}
                    max={1000}
                    defaultValue={1}
                    required
                    disabled={!!busy}
                  />
                </label>
              )}
            </div>
          </details>
        </div>
      </form>
      <footer>
        {error ? (
          <small className="danger" role="alert">
            {t(error)}
          </small>
        ) : (
          <small className="subtle">{t("aiHub.entry.inactive")}</small>
        )}
        <button type="button" disabled={busy === "save"} onClick={done}>
          {t("common.cancel")}
        </button>
        <button
          type="submit"
          form={formId}
          className="primary"
          disabled={!!busy}
        >
          {t(busy === "save" ? "common.loading" : "aiHub.entry.save")}
        </button>
      </footer>
    </Dialog>
  );
}
