import { providerPreset } from "@core/modules/ai/providers.js";

const chatLevels = ["low", "medium", "high"] as const;
export const reasoningLevels = {
  compatible: chatLevels,
  openai: [...chatLevels, "xhigh"],
  anthropic: ["off", ...chatLevels],
  google: chatLevels,
} as const;

export type ReasoningModel = {
  provider?: string;
  apiMode?: string | null;
  reasoning?: boolean;
};
export type ReasoningRequest = {
  kind: keyof typeof reasoningLevels;
  level: string | number;
};

export function reasoningProfile(model: ReasoningModel) {
  const protocol = providerPreset(model.provider).protocol;
  const nativeOpenAI = protocol === "openai" || protocol === "azure";
  if (nativeOpenAI && model.apiMode !== "chat")
    return { kind: "openai", levels: reasoningLevels.openai } as const;
  if (protocol === "anthropic" || protocol === "google")
    return { kind: protocol, levels: reasoningLevels[protocol] } as const;
  if (
    model.reasoning === true &&
    ((protocol === "compatible" && model.apiMode !== "responses") ||
      (nativeOpenAI && model.apiMode === "chat"))
  )
    return { kind: "compatible", levels: reasoningLevels.compatible } as const;
  return null;
}

export function supportsReasoningRequest(
  model: ReasoningModel,
  request: { kind: string; level: string | number },
) {
  const profile = reasoningProfile(model);
  return (
    profile?.kind === request.kind &&
    profile.levels.some((level) => level === request.level)
  );
}
