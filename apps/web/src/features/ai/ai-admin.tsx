import { AIHubUnified } from "./ai-hub-unified.js";
import "./ai.css";

/** Administrator AI is intentionally a two-tab host. The Hub owns model, service and policy state. */
export function AIAdmin() {
  return <AIHubUnified />;
}
