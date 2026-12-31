import type { HubData } from "@web/features/ai/hub-view.js";

export const policyContext = {
  defaults: {
    display_mode: "alias",
    history_rounds: 6,
    max_steps: 12,
    memory_enabled: true,
  },
  webSearch: { fallback: null, unavailable: false },
  webFetch: { fallback: "builtin", unavailable: false },
} satisfies HubData["policyContext"];
