import { EffectRegistry } from "@doca/ai-host";
import {
  ASSISTANT_RUNTIME_CAPABILITIES,
  ASSISTANT_RUNTIME_CONTRACT_VERSION,
  type AssistantRuntimeDescriptor,
} from "@doca/ai-runtime";
import { createAssistantRuntime, defaultAssistantRuntimeDescriptor } from "./facade.js";
import type { ChatRuntime, ChatTurn } from "./lifecycle.js";

interface AssistantRegistration {
  readonly descriptor: AssistantRuntimeDescriptor;
  readonly enabled: boolean;
  readonly create: (turn: ChatTurn) => ChatRuntime;
}

/** Application-owned trusted factories. No job state or credentials are registered. */
export function createAssistantRegistry() {
  const entries = new EffectRegistry<AssistantRegistration & { readonly id: string }>();
  return {
    register({ descriptor, enabled, create }: AssistantRegistration) {
      const { assistantId, packageVersion, runtimeKind, capabilities } = descriptor;
      if (
        enabled !== true ||
        typeof create !== "function" ||
        [assistantId, packageVersion, runtimeKind].some(
          (value) => typeof value !== "string" || !value.trim(),
        ) ||
        descriptor.contractVersion !== ASSISTANT_RUNTIME_CONTRACT_VERSION ||
        descriptor.modelSource !== "host_managed" ||
        !Array.isArray(capabilities) ||
        !capabilities.includes("job-execute") ||
        new Set(capabilities).size !== capabilities.length ||
        ![...capabilities].every((value) => ASSISTANT_RUNTIME_CAPABILITIES.includes(value))
      ) {
        throw new TypeError("Invalid or unsupported assistant registration");
      }
      return entries.register({
        id: assistantId,
        create,
        enabled,
        descriptor: Object.freeze({ ...descriptor, capabilities: Object.freeze([...capabilities]) }),
      });
    },
    resolve(id: string) {
      const entry = entries.get(id);
      if (!entry) throw new Error(`Unavailable assistant: ${id}`);
      return entry;
    },
  };
}

export type AssistantRegistry = ReturnType<typeof createAssistantRegistry>;

export function registerDefaultAssistant(registry: AssistantRegistry) {
  return registry.register({
    descriptor: defaultAssistantRuntimeDescriptor,
    enabled: true,
    create: createAssistantRuntime,
  });
}
