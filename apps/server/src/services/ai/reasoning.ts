import { providerPreset } from "@core/modules/ai/providers.js";

const chatLevels = ["low", "medium", "high"] as const;
const deepSeekChatLevels = ["low", "high", "max"] as const;

// The wire format is shared. Admission also checks the selected model's profile.
export const reasoningLevels = {
  compatible: [...chatLevels, "max"],
  openai: [...chatLevels, "xhigh"],
  anthropic: ["off", ...chatLevels],
  google: chatLevels,
} as const;

export type ReasoningModel = {
  provider?: string;
  model?: string;
  apiMode?: string | null;
  reasoning?: boolean;
};
export type ReasoningRequest = {
  kind: keyof typeof reasoningLevels;
  level: string | number;
};

// A gateway loses the provider family. Only recognize known upstream IDs,
// never the user-editable display alias or a substring of another model.
function deepSeekChat(model: ReasoningModel) {
  return (
    model.provider === "deepseek" ||
    (model.provider === "compatible" &&
      /^(?:deepseek(?:-ai)?\/)?deepseek-(?:flash|v4-flash(?:-vision-exp)?|v4-pro)$/i.test(
        model.model ?? "",
      ))
  );
}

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
    return {
      kind: "compatible",
      levels: deepSeekChat(model) ? deepSeekChatLevels : chatLevels,
    } as const;
  return null;
}

export function supportsReasoningRequest(
  model: ReasoningModel,
  request: { kind: string; level: string | number },
  source: "request" | "queued" = "request",
) {
  const profile = reasoningProfile(model);
  if (profile?.kind !== request.kind) return false;
  // Only a job already accepted by the host may retain the old DeepSeek
  // medium alias (upstream high). Unsent drafts go through normal admission.
  if (
    source === "queued" &&
    profile.kind === "compatible" &&
    request.level === "medium" &&
    deepSeekChat(model)
  )
    return true;
  return profile.levels.some((level) => level === request.level);
}
