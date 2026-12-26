import { dirname, resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import type {
  AssistantAgent,
  AssistantAgentOptions,
  AssistantMemoryScope,
  AssistantRuntime,
  AssistantExternalToolsRequest,
  AssistantSkill,
  AssistantTool,
  AssistantWorkflowHandle,
  AssistantWorkflowOutcome,
} from "@doca/ai-runtime";
import type { ZodType, ZodTypeAny, infer as ZodInfer } from "zod";
import {
  createMastraAgent,
  createMastraAssistantRuntime,
  createMastraDeliveryWorkflow,
  createMastraMemoryHandle,
  createMastraObservationalMemory,
  guardMastraToolInput,
  createMastraSkillFacade,
  createMastraToolFacade,
  isMastraValidationError,
  runMastraDeliveryWorkflow,
} from "./mastra-adapter.js";

export { defaultAssistantRuntimeDescriptor } from "./mastra-adapter.js";

export function createAssistantRuntime<Job, Result, ExternalOptions, ExternalResult>(
  runner: {
    execute(job: Job, signal: AbortSignal, external?: ExternalOptions): Promise<Result>;
    externalTools(job: Job, signal: AbortSignal, external: ExternalOptions): Promise<ExternalResult>;
    pump(): Promise<void>;
    cancel(id: string): void;
    close(): Promise<void>;
  },
): AssistantRuntime<Job, Result, AssistantExternalToolsRequest<Job, ExternalOptions>, ExternalResult> {
  return createMastraAssistantRuntime<Job, Result, ExternalOptions, ExternalResult>(runner);
}

export interface AssistantToolExecutionContext {
  readonly agent?: { readonly toolCallId?: string };
  readonly [key: string]: unknown;
}

export interface AssistantToolDefinition<
  Schema extends ZodTypeAny = ZodTypeAny,
  Output = unknown,
> {
  readonly id: string;
  readonly description?: string;
  readonly inputSchema: Schema;
  readonly execute?: (
    input: ZodInfer<Schema>,
    context?: AssistantToolExecutionContext,
  ) => Promise<Output> | Output;
  readonly toModelOutput?: (output: Output) => unknown;
  readonly [key: string]: unknown;
}

export function createAssistantAgent(options: AssistantAgentOptions): AssistantAgent {
  return createMastraAgent(options);
}

export function createAssistantTool<
  Schema extends ZodTypeAny,
  Output = unknown,
>(definition: AssistantToolDefinition<Schema, Output>): AssistantTool {
  return createMastraToolFacade(definition);
}

export function guardAssistantToolInput(
  tool: AssistantTool,
  guard: (input: Record<string, unknown>) => Promise<Record<string, unknown>>,
) {
  guardMastraToolInput(tool, guard);
}

export function createAssistantSkill(input: {
  readonly id?: string;
  readonly name: string;
  readonly description: string;
  readonly instructions?: string;
}): AssistantSkill {
  return createMastraSkillFacade(input);
}

export function isAssistantValidationError(value: unknown): boolean {
  return isMastraValidationError(value);
}

export interface AssistantMemoryPart {
  readonly type: string;
  readonly text?: string;
  readonly reasoning?: string;
  readonly details?: unknown;
  readonly [key: string]: unknown;
}

export interface AssistantMemoryMetadata {
  readonly promptContext?: unknown;
  readonly references?: unknown;
  readonly attachments?: unknown;
  readonly [key: string]: unknown;
}

export interface AssistantMemoryContent {
  readonly format?: number;
  readonly parts: AssistantMemoryPart[];
  readonly metadata?: AssistantMemoryMetadata;
  readonly [key: string]: unknown;
}

export interface AssistantMemoryMessage {
  readonly id: string;
  readonly resourceId: string;
  readonly threadId: string;
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly createdAt: Date | string;
  readonly content: AssistantMemoryContent;
  readonly [key: string]: unknown;
}

export interface AssistantMemoryThread {
  readonly id?: string;
  readonly resourceId: string;
  readonly title?: string;
  readonly [key: string]: unknown;
}

export interface AssistantObservationRecord {
  readonly scope?: string;
  readonly threadId?: string;
  readonly resourceId?: string;
  readonly activeObservations?: string;
  readonly lastObservedAt?: Date;
  readonly totalTokensObserved: number;
  readonly generationCount?: number;
  readonly observedMessageIds?: readonly string[];
  readonly [key: string]: unknown;
}

export interface AssistantMemoryStore {
  listMessagesById(input: {
    readonly messageIds: readonly string[];
  }): Promise<{ readonly messages: AssistantMemoryMessage[] }>;
  getObservationalMemory(
    threadId: string,
    resourceId: string,
  ): Promise<AssistantObservationRecord | null>;
  getObservationalMemoryHistory(
    threadId: string,
    resourceId: string,
  ): Promise<AssistantObservationRecord[]>;
}

export interface AssistantMemoryClient {
  getThreadById(input: {
    readonly threadId: string;
    readonly resourceId?: string;
  }): Promise<AssistantMemoryThread | null>;
  createThread(input: {
    readonly threadId: string;
    readonly resourceId: string;
    readonly title?: string;
  }): Promise<void>;
  saveMessages(input: {
    readonly messages: readonly unknown[];
  }): Promise<void>;
  recall(input: unknown): Promise<{
    readonly messages: AssistantMemoryMessage[];
    readonly hasMore?: boolean;
    readonly [key: string]: unknown;
  }>;
  getWorkingMemory(input: {
    readonly threadId: string;
    readonly resourceId: string;
    readonly memoryConfig?: unknown;
  }): Promise<string | null | undefined>;
  updateWorkingMemory(input: {
    readonly threadId: string;
    readonly resourceId: string;
    readonly workingMemory: string;
    readonly memoryConfig?: unknown;
  }): Promise<void>;
  deleteThread(threadId: string): Promise<void>;
  settled(): Promise<void>;
}

export interface AssistantMemoryStorage {
  init(): Promise<void>;
  getStore(name: "memory"): Promise<AssistantMemoryStore | undefined>;
  close(): Promise<void>;
}

export interface AssistantMemoryHandle {
  readonly memory: AssistantMemoryClient;
  readonly storage: AssistantMemoryStorage;
  close(): Promise<void>;
}

export interface AssistantMemoryConfig {
  readonly driver?: "sqlite" | "postgres";
  readonly url?: string;
}

export async function createAssistantMemory(
  config: AssistantMemoryConfig = {},
): Promise<AssistantMemoryHandle> {
  const driver =
    config.driver ??
    (process.env.DOCA_DATABASE === "postgres" ? "postgres" : "sqlite");
  let url =
    config.url ??
    (driver === "postgres"
      ? process.env.DOCA_DATABASE_URL!
      : (process.env.DOCA_AI_SQLITE_PATH ??
        resolve(
          dirname(process.env.DOCA_SQLITE_PATH ?? "data/v1/doca.db"),
          "ai.db",
        )));
  if (driver === "sqlite" && url !== ":memory:" && !url.startsWith("file:")) {
    await mkdir(dirname(resolve(url)), { recursive: true });
    url = "file:" + resolve(url);
  }
  return createMastraMemoryHandle({ driver, url });
}

export interface AssistantObservationMemoryOptions {
  readonly storage: AssistantMemoryStore;
  readonly model: unknown;
  readonly scope: "thread";
  readonly shareTokenBudget: boolean;
  readonly observation: {
    readonly messageTokens: number;
    readonly bufferTokens: boolean;
    readonly previousObserverTokens: boolean;
    readonly instruction: string;
    readonly modelSettings: Record<string, unknown>;
  };
  readonly reflection: {
    readonly observationTokens: number;
    readonly instruction: string;
    readonly modelSettings: Record<string, unknown>;
  };
}

export interface AssistantObservationMemory {
  loadUnobservedMessages(scope: {
    readonly threadId: string;
    readonly resourceId: string;
  }): Promise<AssistantMemoryMessage[]>;
  getObservations(threadId: string, resourceId: string): Promise<string | null | undefined>;
  getTokenCounter(): {
    countMessages(messages: AssistantMemoryMessage[]): number;
    countString(value: string): number;
  };
  observe(input: {
    readonly threadId: string;
    readonly resourceId: string;
    readonly messages: AssistantMemoryMessage[];
  }): Promise<{ readonly observed: boolean }>;
}

export function createAssistantObservationalMemory(
  options: AssistantObservationMemoryOptions,
): AssistantObservationMemory {
  return createMastraObservationalMemory(options);
}

export interface AssistantDeliveryWorkflowCallbacksForFacade<Review> {
  readonly reviewSchema: ZodType<Review>;
  readonly execute: (feedback: Review | undefined, round: number) => Promise<void>;
  readonly review: (round: number) => Promise<Review | null>;
  readonly rejected: (review: Review) => never;
}

export function createAssistantDeliveryWorkflow<Review>(
  callbacks: AssistantDeliveryWorkflowCallbacksForFacade<Review>,
): AssistantWorkflowHandle {
  return createMastraDeliveryWorkflow(callbacks);
}

export async function runAssistantDeliveryWorkflow(input: {
  readonly workflow: AssistantWorkflowHandle;
  readonly agents: Readonly<Record<string, AssistantAgent>>;
  readonly runId: string;
  readonly inputData: unknown;
}): Promise<AssistantWorkflowOutcome> {
  return runMastraDeliveryWorkflow(input);
}

export type { AssistantMemoryScope };
