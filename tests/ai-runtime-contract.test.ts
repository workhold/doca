import { describe, expect, it, vi } from "vitest";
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
import * as registries from "@server/services/ai/runtime/registry.js";
import { createApp } from "@server/app/create-app.js";
import * as routes from "@server/routes/ai.js";
import { openTestDatabase } from "./database.js";
import { z } from "zod";

describe("assistant runtime contract", () => {
  it("keeps the default assistant descriptor stable at the Doca boundary", () => {
    expect(ASSISTANT_RUNTIME_CONTRACT_VERSION).toBe("2");
    expect(defaultAssistantRuntimeDescriptor).toEqual({
      assistantId: "default.doca-assistant",
      packageVersion: HOST_VERSION,
      runtimeKind: "mastra",
      contractVersion: "2",
      modelSource: "host_managed",
      capabilities: ["job-execute", "checkpoint-resume", "memory", "workflow"],
    });
  });

  it("isolates registration, factory instances and idempotent cleanup", () => {
    const first = registries.createAssistantRegistry();
    const second = registries.createAssistantRegistry();
    const capabilities = [...defaultAssistantRuntimeDescriptor.capabilities];
    const descriptor = { ...defaultAssistantRuntimeDescriptor, capabilities };
    const entry = { descriptor, enabled: true, create: createMastraAssistantRuntime };
    const dispose = first.register(entry);
    const id = descriptor.assistantId;
    expect(() => first.register(entry)).toThrow(/already registered/);
    expect(() => second.resolve(id)).toThrow();
    const other = second.register(entry);
    capabilities.pop();
    descriptor.packageVersion = "changed";
    const mounted = first.resolve(id);
    expect(mounted.descriptor).toEqual(defaultAssistantRuntimeDescriptor);
    expect(Object.isFrozen(mounted.descriptor.capabilities)).toBe(true);
    const unused = async (): Promise<never> => {
      throw new Error("unexpected execution");
    };
    expect(mounted.create(unused)).not.toBe(mounted.create(unused));
    dispose();
    const replace = first.register(entry);
    dispose();
    expect(first.resolve(id)).not.toBe(mounted);
    replace();
    expect(() => first.resolve(id)).toThrow();
    expect(second.resolve(id).descriptor).toEqual(defaultAssistantRuntimeDescriptor);
    other();
  });

  it("disposes a failed mount and independently drains two mounted applications", async () => {
    const id = defaultAssistantRuntimeDescriptor.assistantId;
    const first = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
    const second = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
    const mountError = new Error("fixture failed during AI mount");
    const original = routes.registerAI;
    const mounted = vi.spyOn(registries, "registerDefaultAssistant");
    const register = vi.spyOn(routes, "registerAI").mockImplementationOnce(async (...args) => {
      await original(...args);
      throw mountError;
    });
    const options = { origin: "http://localhost:39282" };
    const apps: Awaited<ReturnType<typeof createApp>>[] = [];
    try {
      const failure = await createApp(first, options).catch((error: unknown) => error);
      const errors = failure instanceof AggregateError ? failure.errors : [failure];
      expect(errors).toContainEqual(
        expect.objectContaining({
          pluginId: "doca.ai",
          phase: "mount",
          cause: mountError,
        }),
      );
      for (const error of errors) expect(error === mountError || error.cause === mountError).toBe(true);
      const failed = mounted.mock.calls[0]![0];
      expect(() => failed.resolve(id)).toThrow();
      const a = await createApp(first, options);
      apps.push(a);
      const b = await createApp(second, options);
      apps.push(b);
      expect(mounted).toHaveBeenCalledTimes(3);
      const one = mounted.mock.calls[1]![0],
        two = mounted.mock.calls[2]![0];
      expect(one.resolve(id)).not.toBe(two.resolve(id));
      await a.close();
      expect(() => one.resolve(id)).toThrow();
      expect(two.resolve(id).descriptor).toEqual(defaultAssistantRuntimeDescriptor);
      await b.close();
      expect(() => two.resolve(id)).toThrow();
    } finally {
      register.mockRestore();
      mounted.mockRestore();
      await Promise.all(apps.map((app) => app.close()));
      await Promise.all([first.destroy(), second.destroy()]);
    }
  });

  it("rejects unsupported or incomplete registrations before dispatch", () => {
    const registry = registries.createAssistantRegistry();
    const entry = {
      descriptor: defaultAssistantRuntimeDescriptor,
      enabled: true,
      create: createMastraAssistantRuntime,
    };
    for (const patch of [
      { assistantId: " " },
      { runtimeKind: "" },
      { packageVersion: " " },
      { contractVersion: "1" },
      { modelSource: "runtime_managed" },
      { capabilities: [] },
      { capabilities: ["workflow"] },
      { capabilities: ["job-execute", "mcp-tools"] },
      { capabilities: ["job-execute", "job-execute"] },
    ]) {
      expect(() =>
        registry.register({
          ...entry,
          descriptor: { ...entry.descriptor, ...patch } as typeof entry.descriptor,
        }),
      ).toThrow();
    }
    expect(() => registry.register({ ...entry, enabled: false })).toThrow();
    expect(() => registry.resolve(entry.descriptor.assistantId)).toThrow();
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
    expect(isAssistantPackageManifest({ ...manifest, capabilities: ["future-feature"] })).toBe(true);
    for (const key of ["assistantId", "packageVersion", "runtimeType", "supportedDocaSdkRange"]) {
      for (const value of ["", "  "]) {
        expect(isAssistantPackageManifest({ ...manifest, [key]: value }), key).toBe(false);
      }
    }
    for (const key of [
      "capabilities",
      "modelRequirements",
      "toolNamespaces",
      "requiredPermissions",
      "uiEntryPoints",
    ]) {
      expect(isAssistantPackageManifest({ ...manifest, [key]: [null] })).toBe(false);
    }
    expect(isAssistantPackageManifest({ assistantId: "missing-fields" })).toBe(false);
  });
});
