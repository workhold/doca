// Factual subset of https://models.dev/api.json fetched 2026-12-29T16:15:29Z.
// SHA-256 of the uncompressed upstream JSON
// 97ad50abb514f7295f4e3450afb63a55d18ca1dc6cdc77b3010c580bca7c52ac
// Keep only protocol hints. Model descriptions, destinations, prices and
// provider-specific options are intentionally absent from this build input.
export const bundledSnapshot = {
  fetchedAt: "2026-12-29T16:15:29.000Z",
  payloadHash:
    "334a9667780e92d9c1a497d7380b60047e0eee24801f8f7bb6aed9994cd20cc0",
  models: [
    {
      provider: "anthropic",
      sourceProvider: "anthropic",
      model: "claude-sonnet-4-6",
      capabilities: ["chat", "vision", "search_summary"],
      context: 1000000,
      tools: true,
    },
    {
      provider: "compatible",
      sourceProvider: "stepping-stone",
      model: "BAAI/bge-m3",
      capabilities: ["embedding"],
      context: 8192,
      tools: false,
    },
    {
      provider: "compatible",
      sourceProvider: "stepping-stone",
      model: "BAAI/bge-reranker-v2-m3",
      capabilities: ["rerank"],
      context: 8192,
      tools: false,
    },
    {
      provider: "deepseek",
      sourceProvider: "deepseek",
      model: "deepseek-flash",
      capabilities: ["chat", "vision", "search_summary"],
      context: 1048576,
      tools: true,
    },
    {
      provider: "google",
      sourceProvider: "google",
      model: "gemini-3-flash-preview",
      capabilities: ["chat", "vision", "search_summary"],
      context: 1048576,
      tools: true,
    },
    {
      provider: "groq",
      sourceProvider: "groq",
      model: "openai/gpt-oss-20b",
      capabilities: ["chat", "search_summary"],
      context: 131072,
      tools: true,
    },
    {
      provider: "mistral",
      sourceProvider: "mistral",
      model: "mistral-embed",
      capabilities: ["embedding"],
      context: 8000,
      tools: false,
    },
    {
      provider: "openai",
      sourceProvider: "openai",
      model: "gpt-5.4",
      capabilities: ["chat", "vision", "search_summary"],
      context: 1050000,
      tools: true,
    },
    {
      provider: "openai",
      sourceProvider: "openai",
      model: "text-embedding-3-large",
      capabilities: ["embedding"],
      context: 8191,
      tools: false,
    },
    {
      provider: "openai",
      sourceProvider: "openai",
      model: "text-embedding-3-small",
      capabilities: ["embedding"],
      context: 8191,
      tools: false,
    },
    {
      provider: "siliconflow",
      sourceProvider: "siliconflow",
      model: "deepseek-ai/DeepSeek-V3.2",
      capabilities: ["chat", "search_summary"],
      context: 164000,
      tools: true,
    },
  ],
} as const;
