import { ASSISTANT_RUNTIME_CONTRACT_VERSION, ASSISTANT_RUNTIME_CAPABILITIES } from "@doca/ai-runtime";
import type {
  AssistantAgent,
  AssistantAgentOptions,
  AssistantOutcome,
  AssistantTurnResult,
  AssistantGenerationResult,
  AssistantRuntime,
  AssistantRuntimeDescriptor,
  AssistantSkill,
  AssistantStreamChunk,
  AssistantStreamOptions,
  AssistantTool,
  AssistantWorkflowHandle,
  AssistantWorkflowOutcome,
} from "@doca/ai-runtime";
import type { ChunkType } from "@mastra/core/stream";
import type {
  AssistantMemoryHandle,
  AssistantObservationMemory,
  AssistantObservationMemoryOptions,
} from "./facade.js";
import { Agent as MastraAgent } from "@mastra/core/agent";
import { Mastra as MastraRuntime } from "@mastra/core/mastra";
import {
  createStep as createMastraStep,
  createWorkflow as createMastraWorkflow,
} from "@mastra/core/workflows";
import {
  createTool as createMastraTool,
  isValidationError as isMastraValidationErrorImpl,
  type ValidationError,
} from "@mastra/core/tools";
import { createSkill as createMastraSkill } from "@mastra/core/skills";
import { Memory as MastraMemory } from "@mastra/memory";
import { ObservationalMemory as MastraObservationalMemory } from "@mastra/memory/processors";
import { LibSQLStore as MastraLibSQLStore } from "@mastra/libsql";
import { PostgresStore as MastraPostgresStore } from "@mastra/pg";
import { HOST_VERSION } from "../../../app/version.js";
import { z } from "zod";

export const defaultAssistantRuntimeDescriptor: AssistantRuntimeDescriptor =
  Object.freeze({
    assistantId: "default.doca-assistant",
    packageVersion: HOST_VERSION,
    runtimeKind: "mastra",
    contractVersion: ASSISTANT_RUNTIME_CONTRACT_VERSION,
    modelSource: "host_managed",
    capabilities: ASSISTANT_RUNTIME_CAPABILITIES,
  });

type MastraStorageInstance =
  | InstanceType<typeof MastraLibSQLStore>
  | InstanceType<typeof MastraPostgresStore>;

const agentHandles = new WeakMap<object, MastraAgent>();
const toolHandles = new WeakMap<AssistantTool, ReturnType<typeof createMastraTool>>();
const skillHandles = new WeakMap<object, unknown>();
const workflowHandles = new WeakMap<object, unknown>();
const storeHandles = new WeakMap<object, unknown>();

function rawTools(
  tools: AssistantAgentOptions["tools"],
): Record<string, unknown> | undefined {
  if (!tools) return undefined;
  return Object.fromEntries(
    Object.entries(tools).map(([id, tool]) => [id, toolHandles.get(tool) ?? tool]),
  );
}

function rawSkills(
  skills: AssistantAgentOptions["skills"],
): unknown[] | undefined {
  if (!skills) return undefined;
  return skills.map((skill) => skillHandles.get(skill) ?? skill);
}

function normalizeStreamChunk<Output>(chunk: ChunkType<Output>): AssistantStreamChunk {
  switch (chunk.type) {
    case "step-start":
      return { type: chunk.type };
    case "text-delta":
    case "reasoning-delta":
      return { type: chunk.type, payload: { text: chunk.payload.text } };
    case "tool-call": {
      const { toolCallId, toolName, args } = chunk.payload;
      return { type: chunk.type, payload: { toolCallId, toolName, args } };
    }
    case "tool-result": {
      const { toolCallId, result, isError } = chunk.payload;
      return { type: chunk.type, payload: { toolCallId, result, isError } };
    }
    case "tool-error": {
      const { toolCallId, error } = chunk.payload;
      return { type: chunk.type, payload: { toolCallId, error } };
    }
    case "error":
      return { type: chunk.type, payload: { error: chunk.payload.error } };
    default:
      // The host checks for cancellation and publishes progress on every chunk.
      return { type: "progress" };
  }
}

function normalizeGenerationResult(result: any): AssistantGenerationResult {
  const steps = Array.isArray(result?.steps)
    ? result.steps.map((step: any) => ({
        text: typeof step?.text === "string" ? step.text : undefined,
      }))
    : undefined;
  return {
    text: typeof result?.text === "string" ? result.text : "",
    finishReason: normalizeFinishReason(result?.finishReason),
    ...(steps ? { steps } : {}),
    ...(result?.error !== undefined ? { error: result.error } : {}),
  };
}

function normalizeFinishReason(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const reason = value as Record<string, unknown>;
    if (typeof reason.unified === "string") return reason.unified;
    if (typeof reason.raw === "string") return reason.raw;
  }
  return "unknown";
}

function normalizeStep(step: any) {
  return {
    response: {
      messages: Array.isArray(step?.response?.messages)
        ? step.response.messages.map((message: any) => ({ ...message }))
        : [],
    },
    finishReason: normalizeFinishReason(step?.finishReason),
  };
}

function adaptAgentOptions(options?: AssistantStreamOptions, exited?: () => boolean) {
  if (!options) return options;
  const { stopWhen, onStepFinish } = options;
  const adapted = { ...options };
  // Mastra supplies its own step cap if neither option is set. Preserve it.
  if (exited && (stopWhen || options.maxSteps))
    adapted.stopWhen = (input) => exited() || !!stopWhen?.(input);
  if (onStepFinish)
    adapted.onStepFinish = async (step: unknown) => {
      // A rejected tool result belongs to the host's failure path. A late
      // callback must not checkpoint it or publish a successful step end.
      if (!exited?.()) await onStepFinish(normalizeStep(step));
    };
  return adapted;
}

function wrapMemoryStore(raw: any): any {
  if (!raw) return undefined;
  const facade = {
    listMessagesById: (input: unknown) => raw.listMessagesById(input),
    getObservationalMemory: (threadId: string, resourceId: string) =>
      raw.getObservationalMemory(threadId, resourceId),
    getObservationalMemoryHistory: (threadId: string, resourceId: string) =>
      raw.getObservationalMemoryHistory(threadId, resourceId),
  };
  storeHandles.set(facade, raw);
  return facade;
}

/** Construct a framework agent and expose only the Doca agent facade. */
export function createMastraAgent(options: AssistantAgentOptions): AssistantAgent {
  const raw = new MastraAgent({
    ...options,
    tools: rawTools(options.tools),
    skills: rawSkills(options.skills),
  } as never);
  const facade: AssistantAgent = {
    stream: async (prompt, streamOptions) => {
      let consumerExited = false;
      const stream = await raw.stream(
        prompt as never,
        adaptAgentOptions(streamOptions, () => consumerExited) as never,
      );
      return {
        fullStream: {
          async *[Symbol.asyncIterator]() {
            try {
              for await (const chunk of stream.fullStream)
                yield normalizeStreamChunk(chunk);
            } finally {
              consumerExited = true;
              // Leaving fullStream only detaches the subscriber. Join Mastra's
              // existing reader so settlement and step callbacks finish before
              // the host releases this attempt, even on a rejected progress write.
              await stream.consumeStream();
            }
          },
        },
        getFullOutput: async () =>
          normalizeGenerationResult(await stream.getFullOutput()),
      };
    },
    generate: async (prompt, generationOptions) =>
      normalizeGenerationResult(await raw.generate(
        prompt as never,
        adaptAgentOptions(generationOptions) as never,
      )),
  };
  agentHandles.set(facade, raw);
  return facade;
}

/** Construct a Mastra tool and retain its implementation behind an opaque handle. */
export function createMastraToolFacade(definition: unknown): AssistantTool {
  const raw = createMastraTool(definition as never);
  const facade = Object.freeze({
    id: raw.id,
    description: raw.description,
    inputSchema: raw.inputSchema,
    toModelOutput: raw.toModelOutput,
    execute: raw.execute
      ? (input: unknown, context?: unknown) => raw.execute!(input as never, context as never)
      : undefined,
    __docaAssistantTool: true as const,
  }) as AssistantTool;
  toolHandles.set(facade, raw);
  return facade;
}

/** Apply host policy to the same validated execution path used by the agent. */
export function guardMastraToolInput(
  tool: AssistantTool,
  guard: (input: Record<string, unknown>) => Promise<Record<string, unknown>>,
) {
  const raw = toolHandles.get(tool);
  if (!raw?.execute) throw new Error(`Unknown executable assistant tool: ${tool.id}`);
  const execute = raw.execute.bind(raw);
  raw.execute = async (input, context) => {
    // A guard can inject required fields before Mastra validates the tool schema.
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      const message = `Expected an object as input for tool ${tool.id}`;
      return {
        error: true,
        message,
        validationErrors: { errors: [message], fields: {} },
      } satisfies ValidationError;
    }
    return execute(await guard(input as Record<string, unknown>), context);
  };
}

export function createMastraSkillFacade(definition: unknown): AssistantSkill {
  const raw = createMastraSkill(definition as never);
  const input = definition as Record<string, unknown>;
  const facade = Object.freeze({
    ...input,
    id: String(input.id ?? input.name ?? "assistant-skill"),
    name: String(input.name ?? input.id ?? "assistant-skill"),
    description: String(input.description ?? ""),
    __docaAssistantSkill: true as const,
  }) as AssistantSkill;
  skillHandles.set(facade, raw);
  return facade;
}

export function isMastraValidationError(value: unknown): boolean {
  return isMastraValidationErrorImpl(value);
}

function createMastraStorage(config: {
  readonly driver: "sqlite" | "postgres";
  readonly url: string;
}): MastraStorageInstance {
  return config.driver === "postgres"
    ? new MastraPostgresStore({
        id: "doca-ai",
        connectionString: config.url,
        schemaName: "doca_ai",
      })
    : new MastraLibSQLStore({ id: "doca-ai", url: config.url });
}

export async function createMastraMemoryHandle(config: {
  readonly driver: "sqlite" | "postgres";
  readonly url: string;
}): Promise<AssistantMemoryHandle> {
  const storage = createMastraStorage(config);
  const rawMemory = new MastraMemory({
    storage,
    options: {
      lastMessages: 0,
      generateTitle: false,
      semanticRecall: false,
      workingMemory: { enabled: false },
      observationalMemory: false,
    },
  });
  await storage.init();
  const memory = {
    getThreadById: (input: unknown) => rawMemory.getThreadById(input as never),
    createThread: async (input: unknown) => {
      await rawMemory.createThread(input as never);
    },
    saveMessages: async (input: unknown) => {
      await rawMemory.saveMessages(input as never);
    },
    recall: (input: unknown) => rawMemory.recall(input as never),
    getWorkingMemory: (input: unknown) => rawMemory.getWorkingMemory(input as never),
    updateWorkingMemory: (input: unknown) => rawMemory.updateWorkingMemory(input as never),
    deleteThread: (threadId: string) => rawMemory.deleteThread(threadId),
    settled: () => rawMemory.settled(),
  };
  const storageFacade = {
    init: () => storage.init(),
    getStore: async (name: "memory") =>
      wrapMemoryStore(await storage.getStore(name)),
    close: () => storage.close(),
  };
  return {
    memory: memory as AssistantMemoryHandle["memory"],
    storage: storageFacade,
    close: async () => {
      await rawMemory.settled();
      await storage.close();
    },
  };
}

export function createMastraObservationalMemory(
  options: AssistantObservationMemoryOptions,
): AssistantObservationMemory {
  const storage = storeHandles.get(options.storage);
  if (!storage) throw new Error("Unknown assistant memory store");
  const raw = new MastraObservationalMemory({ ...options, storage } as never);
  return {
    loadUnobservedMessages: (scope: unknown) => raw.loadUnobservedMessages(scope as never),
    getObservations: (threadId: string, resourceId: string) =>
      raw.getObservations(threadId, resourceId),
    getTokenCounter: () => {
      const counter = raw.getTokenCounter();
      return {
        countMessages: (messages: unknown[]) => counter.countMessages(messages as never),
        countString: (value: string) => counter.countString(value),
      };
    },
    observe: (input: unknown) => raw.observe(input as never),
  } as AssistantObservationMemory;
}

export type AssistantDeliveryWorkflowCallbacks<Review> = {
  readonly reviewSchema: z.ZodType<Review>;
  readonly execute: (feedback: Review | undefined, round: number) => Promise<void>;
  readonly review: (round: number) => Promise<Review | null>;
  readonly rejected: (review: Review) => never;
};

function workflowOutcome(result: {
  status: string;
  error?: unknown;
  tripwire?: { reason: string };
}): AssistantWorkflowOutcome {
  return {
    status: result.status,
    ...(result.error !== undefined ? { error: result.error } : {}),
    ...(result.tripwire ? { tripwire: { reason: result.tripwire.reason } } : {}),
  };
}

export function createMastraDeliveryWorkflow<Review>(
  callbacks: AssistantDeliveryWorkflowCallbacks<Review>,
): AssistantWorkflowHandle {
  const state = z.object({
    round: z.number(),
    done: z.boolean(),
    feedback: callbacks.reviewSchema.optional(),
  });
  const attempt = createMastraStep({
    id: "execute-and-accept",
    inputSchema: state,
    outputSchema: state,
    execute: async ({ inputData }) => {
      await callbacks.execute(inputData.feedback, inputData.round);
      const review = await callbacks.review(inputData.round);
      if (
        !review ||
        (review as { verdict?: string }).verdict === "pass" ||
        (review as { verdict?: string }).verdict === "needs_user"
      )
        return { round: inputData.round, done: true };
      if (inputData.round >= 2) callbacks.rejected(review);
      return {
        round: inputData.round + 1,
        done: false,
        feedback: review,
      };
    },
  });
  const raw = createMastraWorkflow({
    id: "doca-delivery",
    inputSchema: state,
    outputSchema: state,
  })
    .dountil(attempt, async ({ inputData }) => inputData.done)
    .commit();
  const facade = Object.freeze({
    __docaAssistantWorkflow: true as const,
    createRun: async (options: { readonly runId?: string } = {}) => {
      const run = await (raw as any).createRun(options);
      return {
        start: async (input: { readonly inputData?: unknown }) =>
          workflowOutcome(await run.start(input)),
      };
    },
  }) as AssistantWorkflowHandle;
  workflowHandles.set(facade, raw);
  return facade;
}

export async function runMastraDeliveryWorkflow(input: {
  readonly workflow: AssistantWorkflowHandle;
  readonly agents: Readonly<Record<string, AssistantAgent>>;
  readonly runId: string;
  readonly inputData: unknown;
}): Promise<AssistantWorkflowOutcome> {
  const workflow = workflowHandles.get(input.workflow);
  if (!workflow) throw new Error("Unknown Doca assistant workflow handle");
  const agents = Object.fromEntries(
    Object.entries(input.agents).map(([id, agent]) => {
      const raw = agentHandles.get(agent);
      if (!raw) throw new Error(`Unknown Doca assistant agent handle: ${id}`);
      return [id, raw];
    }),
  );
  const mastra = new MastraRuntime({
    agents,
    workflows: { delivery: workflow },
    logger: false,
  } as never);
  const run = await mastra
    .getWorkflow("delivery")
    .createRun({ runId: input.runId });
  return workflowOutcome(await run.start({ inputData: input.inputData }));
}

/** The trusted Mastra turn retains its review, image and workflow state machine. */
export function createMastraAssistantRuntime<Request, Host, State, Evidence>(
  turn: (request: Request, host: Host, signal: AbortSignal, state?: State) => Promise<AssistantTurnResult<Evidence>>,
): AssistantRuntime<Request, Host, State, Evidence> {
  async function run(request: Request, host: Host, signal: AbortSignal, state?: State): Promise<AssistantOutcome<Evidence>> {
    try {
      signal.throwIfAborted();
      return await turn(request, host, signal, state);
    } catch (error) {
      // Keep the original error for retry classification, including first-review failures.
      return { status: signal.aborted ? "interrupted" : "failed", error };
    }
  }
  return {
    execute: (request, host, signal) => run(request, host, signal),
    resume: (request, state, host, signal) => run(request, host, signal, state),
  };
}
