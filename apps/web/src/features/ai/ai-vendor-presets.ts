import { aiProviders, type AIProviderId } from "@core/modules/ai/providers.js";

const providerWebsites = {
  openai: "https://platform.openai.com/",
  anthropic: "https://platform.claude.com/docs/en/home",
  google: "https://aistudio.google.com/docs",
  azure: "https://azure.microsoft.com/en-us/products/ai-foundry/",
  deepseek: "https://api-docs.deepseek.com/",
  qwen: "https://www.aliyun.com/product/bailian",
  doubao: "https://www.volcengine.com/product/ark",
  moonshot: "https://platform.kimi.com/",
  zhipu: "https://open.bigmodel.cn/",
  minimax: "https://platform.minimax.cn/",
  mistral: "https://docs.mistral.ai/",
  groq: "https://console.groq.com/",
  openrouter: "https://openrouter.ai/",
  siliconflow: "https://www.siliconflow.cn/",
  ollama: "https://ollama.com/",
  compatible: undefined,
} satisfies Record<AIProviderId, string | undefined>;

const infistarPreset = {
  id: "infistar",
  provider: "compatible",
  baseUrl: "https://infistar.cc/v1",
  website: "https://www.infistar.cc/register?aff=DOCA&ref_source=link",
} as const;

export const vendorPresets = [
  infistarPreset,
  ...aiProviders.map(({ id, baseUrl }) => ({
    id,
    provider: id,
    baseUrl,
    website: providerWebsites[id],
  })),
];

export type VendorPresetId = (typeof vendorPresets)[number]["id"];

export function vendorPresetId({
  provider,
  baseUrl,
}: {
  provider: AIProviderId;
  baseUrl: string;
}): VendorPresetId {
  if (
    provider === infistarPreset.provider &&
    baseUrl.replace(/\/$/, "") === infistarPreset.baseUrl
  ) {
    return infistarPreset.id;
  }
  return provider;
}
