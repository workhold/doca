import { describe, expect, it } from "vitest";
import { HOST_VERSION } from "@server/app/version.js";
import {
  ASSISTANT_RUNTIME_CONTRACT_VERSION,
  isAssistantPackageManifest,
} from "../packages/ai-runtime/src/index.js";
import {
  createMastraAssistantRuntime,
  defaultAssistantRuntimeDescriptor,
} from "../apps/server/src/services/ai/runtime/mastra-adapter.js";
import { createAssistantTool } from "../apps/server/src/services/ai/runtime/facade.js";
import { z } from "zod";

describe("assistant runtime contract", () => {
  it("keeps the default assistant descriptor stable at the Doca boundary", () => {
    expect(ASSISTANT_RUNTIME_CONTRACT_VERSION).toBe("1");
    expect(defaultAssistantRuntimeDescriptor).toEqual({
      assistantId: "default.doca-assistant",
      packageVersion: HOST_VERSION,
      runtimeKind: "mastra",
      contractVersion: "1",
      capabilities: [
        "job-execute",
        "queue-pump",
        "checkpoint-resume",
        "session-events",
        "mcp-tools",
        "memory",
        "workflow",
      ],
    });
  });

  it("wraps the existing job lifecycle without changing resume semantics", async () => {
    const calls: string[] = [];
    const runner = createMastraAssistantRuntime({
      execute: async (job: { id: string }, signal: AbortSignal) => {
        expect(signal.aborted).toBe(false);
        calls.push(`execute:${job.id}`);
        return job.id;
      },
      externalTools: async (
        job: { id: string },
        _signal: AbortSignal,
        options: { catalogOnly: boolean },
      ) => ({ job: job.id, catalogOnly: options.catalogOnly }),
      pump: async () => {
        calls.push("pump");
      },
      cancel: (id: string) => {
        calls.push(`cancel:${id}`);
      },
      close: async () => {
        calls.push("close");
      },
    });
    const signal = new AbortController().signal;
    expect(await runner.execute({ id: "job-1" }, signal)).toBe("job-1");
    expect(await runner.resume({ id: "job-1" }, signal)).toBe("job-1");
    expect(await runner.externalTools({ job: { id: "job-1" }, options: { catalogOnly: true } }, signal)).toEqual({
      job: "job-1",
      catalogOnly: true,
    });
    await runner.pump();
    runner.cancel("job-1", "test");
    await runner.close();
    expect(calls).toEqual([
      "execute:job-1",
      "execute:job-1",
      "pump",
      "cancel:job-1",
      "close",
    ]);
  });

  it("keeps Mastra tool construction behind the adapter", async () => {
    const tool = createAssistantTool({
      id: "contract_probe",
      description: "contract probe",
      inputSchema: z.object({ value: z.string() }),
      execute: async ({ value }) => ({ value }),
    });
    expect(tool.id).toBe("contract_probe");
    expect(tool.execute).toBeDefined();
    expect(await tool.execute!({ value: "ok" }, {} as never)).toEqual({ value: "ok" });
  });

  it("validates future package metadata without claiming installation support", () => {
    const manifest = {
      assistantId: "example.assistant",
      packageVersion: "1.0.0",
      runtimeType: "external",
      supportedDocaSdkRange: "^0.2.0",
      capabilities: ["job-execute"],
      modelRequirements: [],
      toolNamespaces: ["example"],
      requiredPermissions: ["ai.create"],
      memoryScope: "session",
      approvalPolicy: "host",
      uiEntryPoints: [],
      deploymentMode: "external-process",
    };
    expect(isAssistantPackageManifest(manifest)).toBe(true);
    for (const key of ["assistantId", "packageVersion", "runtimeType", "supportedDocaSdkRange"]) {
      for (const value of ["", "  "]) {
        expect(isAssistantPackageManifest({ ...manifest, [key]: value }), key).toBe(false);
      }
    }
    for (const key of ["capabilities", "modelRequirements", "toolNamespaces", "requiredPermissions", "uiEntryPoints"]) {
      expect(isAssistantPackageManifest({ ...manifest, [key]: [null] })).toBe(false);
    }
    expect(isAssistantPackageManifest({ assistantId: "missing-fields" })).toBe(false);
  });
});
