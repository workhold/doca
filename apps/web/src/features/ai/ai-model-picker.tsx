import { Check, ChevronRight, BrainCircuit } from "lucide-react";
import { useState } from "react";
export type AssistantReasoningProtocol =
  "openai" | "anthropic" | "google" | "other";
export type AssistantReasoningLevel =
  "off" | "low" | "medium" | "high" | "xhigh";
export type AssistantReasoningOption = {
  value: AssistantReasoningLevel;
  label: string;
};
export type AssistantReasoningModelOption = {
  id: string;
  name: string;
  protocol?: AssistantReasoningProtocol;
};

export function reasoningOptionsForProtocol(
  protocol: AssistantReasoningProtocol,
): readonly AssistantReasoningOption[] {
  if (protocol === "openai")
    return (["off", "low", "medium", "high"] as const).map((value) => ({
      value,
      label: value,
    }));
  if (protocol === "anthropic")
    return (["off", "low", "medium", "high"] as const).map((value) => ({
      value,
      label: value,
    }));
  if (protocol === "google")
    return (["off", "low", "medium", "high"] as const).map((value) => ({
      value,
      label: value,
    }));
  return [];
}

export function reasoningProtocolField(protocol: AssistantReasoningProtocol) {
  if (protocol === "openai") return "reasoning.effort";
  if (protocol === "anthropic") return "thinking.budget_tokens";
  if (protocol === "google") return "thinkingLevel";
  return "";
}

export function reasoningSliderIndexFromClientX(
  clientX: number,
  left: number,
  width: number,
  optionCount: number,
) {
  if (optionCount < 2) return 0;
  return Math.round(
    Math.min(1, Math.max(0, (clientX - left) / Math.max(1, width))) *
      (optionCount - 1),
  );
}

export function reasoningSliderPercent(index: number, optionCount: number) {
  if (optionCount < 2) return 100;
  return (
    (Math.min(optionCount - 1, Math.max(0, index)) / (optionCount - 1)) * 100
  );
}

export type AIModelPickerModel = {
  id: string;
  name: string;
  provider?: string;
  reasoning?: {
    kind: AssistantReasoningProtocol;
    levels: readonly (string | number)[];
  } | null;
};

export function effortLabel(level: AssistantReasoningLevel, automatic: string) {
  return level === "off" ? automatic : level;
}

export function AIModelPicker({
  models,
  selectedId,
  reasoningLevel,
  onSelectModel,
  onChangeReasoning,
  labels,
}: {
  models: readonly AIModelPickerModel[];
  selectedId: string;
  reasoningLevel: AssistantReasoningLevel;
  onSelectModel: (id: string) => void;
  onChangeReasoning: (level: AssistantReasoningLevel) => void;
  labels: {
    automatic: string;
    effort: string;
    low: string;
    medium: string;
    high: string;
    selected: string;
    supported: string;
    unsupported: string;
    provider?: string;
  };
}) {
  const [effortOpen, setEffortOpen] = useState(false);
  const selected = models.find((item) => item.id === selectedId);
  const protocol = selected?.reasoning?.kind;
  const efforts = protocol ? reasoningOptionsForProtocol(protocol) : [];
  const effortText = (level: AssistantReasoningLevel) =>
    level === "low"
      ? labels.low
      : level === "medium"
        ? labels.medium
        : level === "high" || level === "xhigh"
          ? labels.high
          : labels.automatic;

  return (
    <div className="ai-model-pop" role="dialog" aria-label={labels.effort}>
      <div
        className="ai-model-list"
        role="listbox"
        aria-label={labels.selected}
      >
        {models.length ? (
          models.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`ai-model-row${item.id === selectedId ? " is-selected" : ""}`}
              role="option"
              aria-selected={item.id === selectedId}
              onClick={() => onSelectModel(item.id)}
            >
              <span className="ai-model-row-main">
                <BrainCircuit size={15} aria-hidden="true" />
                <span className="ai-model-row-name">{item.name}</span>
                {item.reasoning && (
                  <small className="ai-model-row-tag">{labels.supported}</small>
                )}
              </span>
              {item.id === selectedId && <Check size={15} aria-hidden="true" />}
            </button>
          ))
        ) : (
          <p className="ai-model-empty">{labels.unsupported}</p>
        )}
      </div>
      {selected?.reasoning && efforts.length > 0 && (
        <div className={`ai-effort-wrap${effortOpen ? " is-open" : ""}`}>
          <button
            type="button"
            className="ai-effort-trigger"
            aria-expanded={effortOpen}
            onClick={() => setEffortOpen((value) => !value)}
          >
            <span className="ai-model-row-main">
              <BrainCircuit size={15} aria-hidden="true" />
              <span>{labels.effort}</span>
            </span>
            <span className="ai-effort-value">
              {effortText(reasoningLevel)} <ChevronRight size={14} />
            </span>
          </button>
          {effortOpen && (
            <div className="ai-effort-flyout" role="menu">
              {efforts.map((option) => {
                const level = option.value;
                return (
                  <button
                    key={level}
                    type="button"
                    role="menuitemradio"
                    aria-checked={level === reasoningLevel}
                    className={
                      level === reasoningLevel ? "is-selected" : undefined
                    }
                    onClick={() => {
                      onChangeReasoning(level);
                      setEffortOpen(false);
                    }}
                  >
                    <span>{effortText(level)}</span>
                    {level === reasoningLevel && <Check size={14} />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
