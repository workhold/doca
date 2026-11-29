/**
 * Minimal structural types for the DSH surfaces this plugin touches.
 *
 * Hand-declared on purpose: every typed import from a moving
 * `@deepseek-ai/*` package is a drift surface against `engines.dsh`. These
 * declarations mirror the shapes verified in DSH 0.2.2-rc.2
 * (`packages/core/tools/src/contracts.ts`); widen deliberately, never by
 * accident.
 */

export interface ToolErrorInfo {
  readonly name: string
  readonly code: string
  readonly reason?: string
}

export interface ToolExecution {
  /** Executor-assigned identity, stable across pre-execute and result. */
  readonly callId: string
  readonly name: string
  /** Lossless-JSON parsed arguments. */
  readonly arguments: unknown
  /** The agent on whose behalf the call runs; identity is scope of ledger. */
  readonly agent?: unknown
}

export type PreToolDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string; info?: ToolErrorInfo }
  | { kind: 'cancel' }
  | {
      kind: 'ask'
      reason?: string
      displayReason?: { readonly en: string; readonly [locale: string]: string }
    }

export type ToolExecutionResult =
  | { readonly isError: false; readonly value?: unknown; readonly error?: never }
  | {
      readonly isError: true
      readonly error: { readonly message: string; readonly info?: ToolErrorInfo }
      readonly value?: never
    }

/** The execution context DSH hands a tool body (`ToolRunContext` in 0.2.2-rc.2). */
export interface ToolRunContext {
  /** Caller-owned cancellation; tool work must observe it. */
  readonly signal: AbortSignal
  /** The agent on whose behalf the call runs; its `id` names the session. */
  readonly agent?: unknown
  readonly callId?: string
}

export interface ConfigEntry {
  readonly options: { readonly id: string }
}

export interface ConfigEditor {
  edit(entry: ConfigEntry, change: (current: Record<string, unknown>) => Record<string, unknown>): Promise<void>
  /** The profile's current values for the active entries, read from disk; writes nothing. */
  configuration?(): Array<{ entry: ConfigEntry; inherited: Record<string, unknown>; override: Record<string, unknown> }>
}

/** Per-call filesystem sandbox policy (`SandboxExecutionPolicy` in 0.2.2-rc.2). */
export interface SandboxPolicy {
  readonly mode: 'read-only' | 'workspace-write' | 'danger-full-access'
  readonly workspaceRoot: string
}

/**
 * Resolved path identity (`FsTarget`): the key is opaque and backend-owned,
 * the display path is for messages. Provider failures arrive as `FsError`
 * (a `HarnessError`) carrying one of the stable `FS_*` codes.
 */
export interface FsTarget {
  readonly targetKey: string
  readonly displayPath: string
}

export interface Logger {
  (message: string, ...params: unknown[]): void
}

/** Host loggers (`ctx.logger`); printf-style, named by the calling fiber. */
export interface DshLogger {
  info: Logger
  warn: Logger
  error: Logger
  debug: Logger
}

export interface DshContext {
  on(
    event: 'tools/pre-execute',
    listener: (exec: ToolExecution, next: () => Promise<PreToolDecision>) => Promise<PreToolDecision>,
  ): void
  on(
    event: 'tools/result',
    listener: (exec: ToolExecution, result: ToolExecutionResult) => void,
  ): void
  /** A provider-managed credential reference changed value in storage. */
  on(event: 'credentials/reference-updated', listener: (ref: string) => void): void
  /**
   * Cordis resolves `ctx.<service>` only for names in the entry's `inject`;
   * any other service must be read through `ctx.get`, which returns
   * `undefined` when no provider is mounted. The optional lookups below use
   * `get` for exactly that reason.
   */
  readonly tools?: {
    register(definition: unknown): () => void
  }
  readonly credentials?: {
    resolve(ref: string): Promise<{ value: string; source: string } | undefined>
    set(ref: string, value: string): Promise<void>
    unset(ref: string): Promise<void>
  }
  get?(name: 'configEditor'): ConfigEditor | undefined
  get?(name: 'sandboxPolicy'): { resolve(request?: { session?: unknown }): SandboxPolicy } | undefined
  /**
   * Session working directories, a sibling entry's optional service (`ensure`
   * returns the session's current absolute directory). Optional on purpose:
   * a profile without it still loads the plugin, and the transfer tools
   * then fail each call as an unavailable workspace.
   */
  get?(name: 'workingDirectory'): { ensure(agent: unknown, signal?: AbortSignal): Promise<string> } | undefined
  readonly logger?: DshLogger
  readonly fiber?: { readonly entry?: ConfigEntry }
  readonly mcpManager?: {
    register(name: string, entry: unknown): () => void
    list(): unknown[]
  }
  readonly fs?: {
    resolve(path: string, opts?: { cwd?: string; signal?: AbortSignal }): Promise<FsTarget>
    contains(parent: FsTarget, child: FsTarget): boolean
    stat(target: FsTarget, signal?: AbortSignal): Promise<{ type: string; size?: number } | undefined>
    readBytes(target: FsTarget, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array>
    writeText(
      target: FsTarget,
      content: string,
      expected?: { kind: 'createIfAbsent' },
      signal?: AbortSignal,
      sandboxPolicy?: SandboxPolicy,
    ): Promise<unknown>
  }
  readonly skills?: {
    register(skill: { name: string; description: string; content: string; source?: string }): () => void
  }
  readonly typert?: {
    register(contribution: unknown): () => void | Promise<void>
  }
  /** Cordis plugin loading, used to instantiate the Typert remote service. */
  plugin(plugin: unknown, options?: unknown): { dispose(): Promise<void> } | undefined
}
