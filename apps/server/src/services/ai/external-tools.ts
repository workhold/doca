import type { AIApproval } from "@core/modules/ai/progress.js";
import type { Actor } from "@core/modules/identity/passwords.js";
import type { ToolDefinition, ToolGuardDecision } from "@doca/ai-host";

export type AssistantSkill = {
  id: string;
  name: string;
  description: string;
  content: string;
  formats: string[];
};
export type ExternalToolOptions = {
  actor: Actor;
  catalogOnly?: boolean;
  authorize: (toolId: string) => Promise<void>;
  allowsTool: (toolId: string) => boolean;
  allowsSkill: (skillId: string) => boolean;
};

export type SkipApprovals = {
  create?: boolean;
  delete?: boolean;
  modify?: boolean;
};

/** The caller must still check the live MCP grant, job lease and resource ACL. */
export function createToolPolicy(
  external: ExternalToolOptions | undefined,
  skips: SkipApprovals = {},
) {
  const channel = external ? "mcp" : "chat";
  return {
    channel,
    skipsApproval(action: AIApproval["action"]) {
      // A granted MCP operation carries standing consent only for these three actions.
      switch (action) {
        case "create":
          return channel === "mcp" || !!skips.create;
        case "move":
          return channel === "mcp" || !!skips.modify;
        case "delete":
          return channel === "mcp" || !!skips.delete;
        default:
          return false;
      }
    },
    contributionGuard({
      tool,
    }: {
      tool: Pick<ToolDefinition, "exposure" | "approval">;
    }): ToolGuardDecision {
      // The live contribution can change after the entry point builds its catalog.
      if (tool.exposure && !tool.exposure.includes(channel))
        return { effect: "deny", reason: "Tool unavailable on this channel" };
      if (tool.approval === "always") return { effect: "require-approval" };
      return { effect: "allow" };
    },
  } as const;
}

export type AssistantToolRuntime = {
  tools: {
    id: string;
    description: string;
    inputSchema: Record<string, unknown>;
  }[];
  skills: AssistantSkill[];
  call: (
    toolId: string,
    input: Record<string, unknown>,
    requestId: string,
  ) => Promise<{
    output: unknown;
    modelOutput: any;
    delivered: () => void;
    aborted: () => void;
  }>;
};
