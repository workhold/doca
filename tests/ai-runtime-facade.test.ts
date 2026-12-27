import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createAssistantAgent,
  createAssistantDeliveryWorkflow,
  createAssistantMemory,
  createAssistantObservationalMemory,
  createAssistantRuntime,
  createAssistantSkill,
  createAssistantTool,
  guardAssistantToolInput,
  isAssistantValidationError,
  runAssistantDeliveryWorkflow,
} from "../apps/server/src/services/ai/runtime/facade.js";
import { createAIModel } from "../apps/server/src/services/ai/providers.js";
import { completionResponse } from "./ai-mock.js";

describe("Doca assistant facade", () => {
  it("keeps framework tool and skill implementations behind Doca handles", () => {
    const tool = createAssistantTool({
      id: "facade_probe",
      description: "facade probe",
      inputSchema: z.object({ value: z.string() }),
      execute: ({ value }) => ({ value }),
    });
    const skill = createAssistantSkill({
      id: "facade_skill",
      name: "facade-skill",
      description: "facade probe",
    });

    expect(tool).toMatchObject({ __docaAssistantTool: true, id: "facade_probe" });
    expect(typeof tool.execute).toBe("function");
    expect(skill).toMatchObject({ __docaAssistantSkill: true, id: "facade_skill" });
    expect(skill).not.toHaveProperty("agent");
  });

  it("validates direct tool calls before executing and returns validated results", async () => {
    const calls: string[] = [];
    const tool = createAssistantTool({
      id: "validate",
      inputSchema: z.object({ value: z.string().trim(), count: z.number().default(1) }),
      outputSchema: z.object({ answer: z.string() }),
      execute: ({ value, count }, context) => {
        calls.push(value);
        return { answer: value === "bad" ? null : `${context?.agent?.toolCallId}:${value}:${count}` };
      },
    });
    expect(isAssistantValidationError(await tool.execute!({ value: 5 }))).toBe(true);
    expect(calls).toEqual([]);
    expect(await tool.execute!({ value: " ok " }, { agent: { toolCallId: "call" } }))
      .toEqual({ answer: "call:ok:1" });
    expect(isAssistantValidationError(await tool.execute!({ value: "bad" }))).toBe(true);
    expect(calls).toEqual(["ok", "bad"]);
  });

  it("rejects non-object inputs before a host guard can turn them into writes", async () => {
    const writes: string[] = [];
    const tool = createAssistantTool({
      id: "scoped_create",
      inputSchema: z.object({ target: z.string() }),
      execute: ({ target }) => writes.push(target),
    });
    guardAssistantToolInput(tool, async (input) => {
      if (input.target) throw new Error("unexpected target");
      return { ...input, target: "allowed" };
    });
    for (const input of [null, undefined, 1, false, "text", []]) {
      const result = await tool.execute!(input);
      expect(isAssistantValidationError(result)).toBe(true);
    }
    expect(isAssistantValidationError(await tool.execute!([], { resumeData: {} }))).toBe(true);
    expect(writes).toEqual([]);
  });

  it("checks host restrictions on every invocation of a scoped tool", async () => {
    const writes: string[] = [];
    const tool = createAssistantTool({
      id: "scoped_write",
      inputSchema: z.object({ target: z.string() }),
      execute: ({ target }) => writes.push(target),
    });
    guardAssistantToolInput(tool, async (input) => {
      if (input.target && input.target !== "allowed") throw new Error("denied");
      return { ...input, target: "allowed" };
    });
    await tool.execute!({});
    await expect(tool.execute!({ target: "other" })).rejects.toThrow("denied");
    expect(writes).toEqual(["allowed"]);
  });

  function fixtureAgent() {
    const model = createAIModel(
      {
        id: "facade-agent-model",
        provider: "compatible",
        model: "fixture",
        alias: "Facade fixture",
        baseUrl: "https://fixture.invalid/v1",
        apiKey: "fixture",
        enabled: true,
        tools: true,
        vision: false,
        maxInput: 16000,
        maxOutput: 2000,
      },
      async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        return completionResponse(
          {
            id: "facade-response",
            object: "chat.completion",
            created: 1,
            model: "fixture",
            choices: [
              {
                index: 0,
                finish_reason: "stop",
                message: { role: "assistant", content: "facade answer" },
              },
            ],
            usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
          },
          !!body.stream,
        );
      },
    );
    return createAssistantAgent({
      id: "facade_agent",
      name: "Facade agent",
      model,
      instructions: "test",
    });
  }

  it("waits for the pending step on early stream exit and preserves the consumer error", async () => {
    let startStep!: () => void;
    const started = new Promise<void>((resolve) => { startStep = resolve; });
    let finished = false;
    const stream = await fixtureAgent().stream("answer", {
      maxSteps: 1,
      modelSettings: { maxRetries: 0 },
      async onStepFinish() {
        startStep();
        await new Promise<void>((resolve) => setImmediate(resolve));
        finished = true;
      },
    });
    const denied = new Error("host rejected progress");
    const consume = async () => {
      for await (const _chunk of stream.fullStream) {
        await started;
        throw denied;
      }
    };
    await expect(consume()).rejects.toBe(denied);
    expect(finished).toBe(true);
  });

  it("delegates agent generate and stream through the Doca result facade", async () => {
    const agent = fixtureAgent();
    const generated = await agent.generate("answer", {
      modelSettings: { maxRetries: 0 },
    });
    expect(generated).toEqual({
      text: "facade answer",
      finishReason: "stop",
      steps: expect.any(Array),
    });
    const stream = await agent.stream("answer", {
      maxSteps: 1,
      modelSettings: { maxRetries: 0 },
    });
    const chunks = [];
    for await (const chunk of stream.fullStream) chunks.push(chunk);
    expect([...new Set(chunks.map((chunk) => chunk.type))].sort()).toEqual([
      "progress", "step-start", "text-delta",
    ]);
    expect(
      chunks
        .filter((chunk) => chunk.type === "text-delta")
        .map((chunk) => chunk.payload.text)
        .join(""),
    ).toBe("facade answer");
    expect((await stream.getFullOutput()).text).toBe("facade answer");
  });

  it("keeps memory methods and storage scoped through the Doca facade", async () => {
    const memory = await createAssistantMemory({ driver: "sqlite", url: ":memory:" });
    try {
      await memory.memory.createThread({
        threadId: "facade-thread",
        resourceId: "facade-owner",
        title: "Facade test",
      });
      await memory.memory.saveMessages({
        messages: [
          {
            id: "facade-message",
            threadId: "facade-thread",
            resourceId: "facade-owner",
            role: "user",
            createdAt: new Date(),
            content: { format: 2, parts: [{ type: "text", text: "hello" }] },
          },
        ],
      });

      expect(
        await memory.memory.getThreadById({
          threadId: "facade-thread",
          resourceId: "facade-owner",
        }),
      ).toMatchObject({ id: "facade-thread", resourceId: "facade-owner" });
      expect(
        (await memory.memory.recall({
          threadId: "facade-thread",
          resourceId: "facade-owner",
          perPage: 20,
        })).messages,
      ).toHaveLength(1);
      const store = await memory.storage.getStore("memory");
      expect(store).toBeDefined();
      const observational = createAssistantObservationalMemory({
        storage: store!,
        model: {},
        scope: "thread",
        shareTokenBudget: false,
        observation: {
          messageTokens: 1,
          bufferTokens: false,
          previousObserverTokens: false,
          instruction: "fixture",
          modelSettings: {},
        },
        reflection: {
          observationTokens: 1,
          instruction: "fixture",
          modelSettings: {},
        },
      });
      expect(observational.constructor.name).toBe("Object");
      expect(memory.memory.constructor.name).toBe("Object");
      expect(memory.storage.constructor.name).toBe("Object");
    } finally {
      await memory.close();
    }
  });

  it("runs the delivery workflow through the Doca workflow handle", async () => {
    const calls: Array<[string, number, unknown?]> = [];
    const workflow = createAssistantDeliveryWorkflow({
      reviewSchema: z.object({
        verdict: z.enum(["pass", "revise"]),
        summary: z.string(),
      }),
      execute: async (feedback, round) => {
        calls.push(["execute", round, feedback]);
      },
      review: async (round) => {
        calls.push(["review", round]);
        return round === 1
          ? { verdict: "revise" as const, summary: "again" }
          : { verdict: "pass" as const, summary: "accepted" };
      },
      rejected: (review) => {
        throw new Error(`unexpected rejection: ${review.summary}`);
      },
    });

    const outcome = await runAssistantDeliveryWorkflow({
      workflow,
      agents: {},
      runId: "facade-run",
      inputData: { round: 1, done: false },
    });

    expect(outcome).toEqual({ status: "success" });
    expect(calls.map(([kind, round]) => `${kind}:${round}`)).toEqual([
      "execute:1",
      "review:1",
      "execute:2",
      "review:2",
    ]);
    expect(calls[1]?.[2]).toBeUndefined();
    expect(calls[2]?.[2]).toEqual({ verdict: "revise", summary: "again" });
  });

  it("executes one turn and resumes only with explicit state", async () => {
    const request = { runId: "j", sessionId: "s", actorId: "u", modelId: "m", input: "hello" };
    const signal = new AbortController().signal;
    const host = { scope: "bound" };
    const runtime = createAssistantRuntime(async (
      input: typeof request, capabilities: typeof host, current: AbortSignal, state?: string,
    ) => {
      expect(input).toBe(request);
      expect(capabilities).toBe(host);
      expect(current).toBe(signal);
      return { status: "completed", answer: state ?? input.input, evidence: [] };
    });
    expect(await runtime.execute(request, host, signal)).toMatchObject({ status: "completed", answer: "hello" });
    expect(await runtime.resume(request, "saved", host, signal)).toMatchObject({ status: "completed", answer: "saved" });
    for (const key of ["pump", "cancel", "close", "externalTools"])
      expect(runtime).not.toHaveProperty(key);
    const failure = new Error("first review");
    const broken = createAssistantRuntime(async () => { throw failure; });
    const outcome = await broken.execute(request, host, signal);
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") expect(outcome.error).toBe(failure);
    const aborted = AbortSignal.abort();
    expect(await broken.execute(request, host, aborted)).toMatchObject({ status: "interrupted" });
  });
});
