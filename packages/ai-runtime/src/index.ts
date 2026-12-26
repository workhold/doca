/**
 * Doca-owned boundary for assistant implementations.
 *
 * This package deliberately has no dependency on an agent framework. The
 * current server adapter supplies the Mastra implementation, while the host
 * remains authoritative for jobs, permissions, approval, usage and audit.
 */

export const ASSISTANT_RUNTIME_CONTRACT_VERSION = "1" as const;

export type AssistantRuntimeKind =
  | "mastra"
  | "langgraph"
  | "external"
  | (string & {});

export type AssistantRuntimeCapability =
  | "job-execute"
  | "queue-pump"
  | "checkpoint-resume"
  | "session-events"
  | "mcp-tools"
  | "memory"
  | "workflow"
  | (string & {});

export interface AssistantRuntimeDescriptor {
  readonly assistantId: string;
  readonly packageVersion: string;
  readonly runtimeKind: AssistantRuntimeKind;
  readonly contractVersion: typeof ASSISTANT_RUNTIME_CONTRACT_VERSION;
  readonly capabilities: readonly AssistantRuntimeCapability[];
}

export type AssistantMessageRole =
  | "system"
  | "user"
  | "assistant"
  | "tool";

export interface AssistantMessage {
  readonly role: AssistantMessageRole;
  readonly content: unknown;
  readonly [key: string]: unknown;
}

export type AssistantPrompt = string | AssistantMessage[];

/** Doca's tool shape. The implementation may keep a framework-native handle privately. */
export interface AssistantTool {
  readonly __docaAssistantTool: true;
  readonly id: string;
  readonly description?: string;
  /** Deliberately structural so the contract package stays framework-independent. */
  readonly inputSchema: any;
  readonly execute?: (input: any, context?: any) => Promise<any> | any;
  readonly toModelOutput?: (output: any) => Promise<any> | any;
  readonly [key: string]: unknown;
}

export interface AssistantSkill {
  readonly __docaAssistantSkill: true;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly instructions?: string;
  readonly [key: string]: unknown;
}

export interface AssistantAgentOptions {
  readonly id: string;
  readonly name?: string;
  readonly model: unknown;
  readonly instructions?: string | readonly string[];
  readonly tools?: Readonly<Record<string, AssistantTool>>;
  readonly skills?: readonly AssistantSkill[];
}

export interface AssistantStep {
  readonly response: { readonly messages: AssistantMessage[] };
  readonly finishReason: string;
}

export interface AssistantStreamOptions {
  readonly maxSteps?: number;
  readonly abortSignal?: AbortSignal;
  readonly modelSettings?: unknown;
  readonly stopWhen?: (input: { readonly steps: readonly unknown[] }) => boolean;
  readonly onStepFinish?: (step: AssistantStep) => Promise<void> | void;
  readonly [key: string]: unknown;
}

export interface AssistantGenerationOptions extends AssistantStreamOptions {
  readonly responseFormat?: unknown;
}

export type AssistantStreamChunk =
  /** Preserve a cancellation and progress check for other implementation events. */
  | { readonly type: "progress" }
  | { readonly type: "step-start"; readonly payload?: Record<string, unknown> }
  | { readonly type: "text-delta"; readonly payload: { readonly text: string; readonly [key: string]: unknown } }
  | { readonly type: "reasoning-delta"; readonly payload: { readonly text: string; readonly [key: string]: unknown } }
  | { readonly type: "tool-call"; readonly payload: { readonly toolCallId: string; readonly toolName: string; readonly args: unknown; readonly [key: string]: unknown } }
  | { readonly type: "tool-result"; readonly payload: { readonly toolCallId: string; readonly result?: unknown; readonly isError?: boolean; readonly [key: string]: unknown } }
  | { readonly type: "tool-error"; readonly payload: { readonly toolCallId: string; readonly error?: unknown; readonly isError?: boolean; readonly [key: string]: unknown } }
  | { readonly type: "error"; readonly payload: { readonly error: unknown; readonly [key: string]: unknown } };

export interface AssistantGenerationResult {
  readonly text: string;
  readonly finishReason: string;
  readonly steps?: readonly { readonly text?: string; readonly [key: string]: unknown }[];
  readonly error?: unknown;
  readonly [key: string]: unknown;
}

export interface AssistantStream {
  readonly fullStream: AsyncIterable<AssistantStreamChunk>;
  getFullOutput(): Promise<AssistantGenerationResult>;
}

export interface AssistantAgent {
  stream(
    prompt: AssistantPrompt,
    options?: AssistantStreamOptions,
  ): Promise<AssistantStream>;
  generate(
    prompt: AssistantPrompt,
    options?: AssistantGenerationOptions,
  ): Promise<AssistantGenerationResult>;
}

export interface AssistantWorkflowHandle {
  readonly __docaAssistantWorkflow: true;
  readonly createRun: (options?: { readonly runId?: string }) => Promise<AssistantWorkflowRun>;
}

export interface AssistantWorkflowOutcome {
  readonly status: string;
  readonly error?: unknown;
  readonly tripwire?: { readonly reason: string };
  readonly [key: string]: unknown;
}

export interface AssistantWorkflowRun {
  start(input: { readonly inputData?: unknown }): Promise<AssistantWorkflowOutcome>;
}

export interface AssistantExecutionRequest<Input = unknown> {
  readonly runId: string;
  readonly actorId: string;
  readonly sessionId?: string;
  readonly input: Input;
}

export interface AssistantExternalToolsRequest<Job, Options> {
  readonly job: Job;
  readonly options: Options;
}

export interface AssistantRuntime<
  ExecutionRequest,
  ExecutionResult,
  ExternalRequest = never,
  ExternalResult = unknown,
> {
  readonly descriptor: AssistantRuntimeDescriptor;
  execute(
    request: ExecutionRequest,
    signal: AbortSignal,
  ): Promise<ExecutionResult>;
  /** Re-run the same host job with its persisted checkpoint semantics. */
  resume(
    request: ExecutionRequest,
    signal: AbortSignal,
  ): Promise<ExecutionResult>;
  /** Let the host scheduler claim and process queued jobs. */
  pump(): Promise<void>;
  externalTools(
    request: ExternalRequest,
    signal: AbortSignal,
  ): Promise<ExternalResult>;
  cancel(runId: string, reason?: string): void;
  close(): Promise<void>;
}

/** Named export for callers that want to refer to the boundary explicitly. */
export type AssistantRuntimeContract<
  ExecutionRequest,
  ExecutionResult,
  ExternalRequest = never,
  ExternalResult = unknown,
> = AssistantRuntime<
  ExecutionRequest,
  ExecutionResult,
  ExternalRequest,
  ExternalResult
>;

export type AssistantMemoryScope =
  | { readonly kind: "user"; readonly userId: string }
  | { readonly kind: "session"; readonly sessionId: string; readonly userId: string }
  | { readonly kind: "assistant"; readonly assistantId: string };

export interface AssistantMemory<
  Thread = unknown,
  Message = unknown,
  Recall = unknown,
  CompactInput = unknown,
> {
  createThread(input: {
    readonly scope: AssistantMemoryScope;
    readonly title?: string;
  }): Promise<Thread>;
  appendMessage(message: Message): Promise<void>;
  recall(input: { readonly scope: AssistantMemoryScope }): Promise<Recall>;
  compact(input: CompactInput): Promise<void>;
  deleteScope(scope: AssistantMemoryScope): Promise<void>;
  close(): Promise<void>;
}

export interface AssistantWorkflow<Input = unknown, Output = unknown> {
  run(input: Input, signal: AbortSignal): Promise<Output>;
  resume(input: Input, signal: AbortSignal): Promise<Output>;
  cancel(runId: string, reason?: string): Promise<void>;
}

export type AssistantPackageDeploymentMode =
  | "host"
  | "external-process"
  | "mcp";

export interface AssistantPackageManifest {
  readonly assistantId: string;
  readonly packageVersion: string;
  readonly runtimeType: AssistantRuntimeKind;
  readonly supportedDocaSdkRange: string;
  readonly capabilities: readonly AssistantRuntimeCapability[];
  readonly modelRequirements: readonly string[];
  readonly toolNamespaces: readonly string[];
  readonly requiredPermissions: readonly string[];
  readonly memoryScope: "none" | "user" | "session" | "assistant";
  readonly approvalPolicy: "host" | "declared";
  readonly uiEntryPoints: readonly string[];
  readonly deploymentMode: AssistantPackageDeploymentMode;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

export function isAssistantPackageManifest(
  value: unknown,
): value is AssistantPackageManifest {
  if (!value || typeof value !== "object") return false;
  const manifest = value as Partial<AssistantPackageManifest>;
  return (
    typeof manifest.assistantId === "string" &&
    manifest.assistantId.length > 0 &&
    typeof manifest.packageVersion === "string" &&
    manifest.packageVersion.length > 0 &&
    typeof manifest.runtimeType === "string" &&
    manifest.runtimeType.length > 0 &&
    typeof manifest.supportedDocaSdkRange === "string" &&
    isStringList(manifest.capabilities) &&
    isStringList(manifest.modelRequirements) &&
    isStringList(manifest.toolNamespaces) &&
    isStringList(manifest.requiredPermissions) &&
    (manifest.memoryScope === "none" ||
      manifest.memoryScope === "user" ||
      manifest.memoryScope === "session" ||
      manifest.memoryScope === "assistant") &&
    (manifest.approvalPolicy === "host" ||
      manifest.approvalPolicy === "declared") &&
    isStringList(manifest.uiEntryPoints) &&
    (manifest.deploymentMode === "host" ||
      manifest.deploymentMode === "external-process" ||
      manifest.deploymentMode === "mcp")
  );
}
