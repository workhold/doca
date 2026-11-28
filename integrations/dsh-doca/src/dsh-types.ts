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

export interface ConfigEntry {
  readonly options: { readonly id: string }
}

export interface ConfigEditor {
  edit(entry: ConfigEntry, change: (current: Record<string, unknown>) => Record<string, unknown>): Promise<void>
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
  /** Guarded lookups: services below may be absent in some DSH profiles. */
  readonly tools?: {
    register(definition: unknown): () => void
  }
  readonly credentials?: {
    resolve(ref: string): Promise<{ value: string; source: string } | undefined>
    set(ref: string, value: string): Promise<void>
    unset(ref: string): Promise<void>
  }
  get?(name: 'configEditor'): ConfigEditor | undefined
  readonly fiber?: { readonly entry?: ConfigEntry }
  readonly mcpManager?: {
    register(name: string, entry: unknown): () => void
    list(): unknown[]
  }
  readonly fs?: {
    resolve(path: string, opts?: { cwd?: string; signal?: AbortSignal }): Promise<unknown>
    stat(target: unknown, signal?: AbortSignal): Promise<{ type: string; size?: number } | undefined>
    readBytes(target: unknown, signal: AbortSignal | undefined, maxBytes: number): Promise<Uint8Array>
    writeText(target: unknown, content: string): Promise<unknown>
  }
  readonly skills?: {
    register(skill: { name: string; description: string; content: string; source?: string }): () => void
  }
  readonly typert?: {
    register(contribution: unknown): () => void | Promise<void>
  }
  /** Cordis plugin loading, used to instantiate the Typert remote service. */
  plugin(plugin: unknown, options?: unknown): unknown
}
