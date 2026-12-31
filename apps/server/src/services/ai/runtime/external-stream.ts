import { z } from "zod";

export const EXTERNAL_ASSISTANT_PROTOCOL_VERSION = 1 as const;
export const EXTERNAL_ASSISTANT_STREAM_LIMITS = Object.freeze({
  maxRecordBytes: 64 * 1024,
  maxAggregateBytes: 1024 * 1024,
  maxRecords: 256,
  maxActions: 16,
});

type BaseEvent = {
  readonly version: 1;
  readonly turnId: string;
  readonly round: number;
  readonly sequence: number;
};

export type ExternalAssistantEvent =
  | (BaseEvent & { readonly type: "progress"; readonly stage: string })
  | (BaseEvent & { readonly type: "text_delta"; readonly text: string })
  | (BaseEvent & {
      readonly type: "tool_request";
      readonly actionId: string;
      readonly tool: string;
      readonly input: Record<string, unknown>;
    })
  | (BaseEvent & {
      readonly type: "chat_inference_request";
      readonly actionId: string;
      readonly slot: "chat" | "search_summary" | "vision";
      readonly prompt: string;
    })
  | (BaseEvent & {
      readonly type: "final";
      readonly text: string;
      readonly citations: readonly string[];
    })
  | (BaseEvent & {
      readonly type: "error";
      readonly code: string;
      readonly message?: string;
    });

export type ExternalAssistantTerminalEvent = Extract<
  ExternalAssistantEvent,
  { type: "tool_request" | "chat_inference_request" | "final" | "error" }
>;

export class ExternalAssistantStreamError extends Error {
  readonly code:
    | "external_stream_invalid"
    | "external_stream_limit"
    | "external_stream_schema"
    | "external_stream_scope"
    | "external_stream_sequence"
    | "external_stream_terminal";

  constructor(
    code: ExternalAssistantStreamError["code"],
    message: string,
  ) {
    super(message);
    this.name = "ExternalAssistantStreamError";
    this.code = code;
  }
}

const common = {
  version: z.literal(EXTERNAL_ASSISTANT_PROTOCOL_VERSION),
  turnId: z.string().trim().min(1).max(128),
  round: z.number().int().min(0).max(1024),
  sequence: z.number().int().min(0).max(1_000_000),
};
const eventSchema = z.discriminatedUnion("type", [
  z.object({ ...common, type: z.literal("progress"), stage: z.string().min(1).max(64) }).strict(),
  z.object({ ...common, type: z.literal("text_delta"), text: z.string().min(1).max(16_384) }).strict(),
  z.object({
    ...common,
    type: z.literal("tool_request"),
    actionId: z.string().trim().min(1).max(128),
    tool: z.string().trim().min(1).max(64),
    input: z.record(z.string(), z.unknown()),
  }).strict(),
  z.object({
    ...common,
    type: z.literal("chat_inference_request"),
    actionId: z.string().trim().min(1).max(128),
    slot: z.enum(["chat", "search_summary", "vision"]),
    prompt: z.string().min(1).max(16_384),
  }).strict(),
  z.object({
    ...common,
    type: z.literal("final"),
    text: z.string().min(1).max(65_536),
    citations: z.array(z.string().trim().min(1).max(256)).max(100).default([]),
  }).strict(),
  z.object({
    ...common,
    type: z.literal("error"),
    code: z.string().trim().regex(/^[a-z][a-z0-9_.-]{1,63}$/),
    message: z.string().max(500).optional(),
  }).strict(),
]);

export type ExternalAssistantStreamSource =
  | AsyncIterable<Uint8Array | string>
  | Iterable<Uint8Array | string>;

export interface ExternalAssistantStreamExpectation {
  readonly turnId: string;
  readonly round: number;
  readonly maxRecordBytes?: number;
  readonly maxAggregateBytes?: number;
  readonly maxRecords?: number;
  readonly maxActions?: number;
}

export interface ParsedExternalAssistantStream {
  readonly events: readonly ExternalAssistantEvent[];
  readonly terminal: ExternalAssistantTerminalEvent;
}

function fail(
  code: ExternalAssistantStreamError["code"],
  message: string,
): never {
  throw new ExternalAssistantStreamError(code, message);
}

function checkLimits(
  bytes: number,
  recordBytes: number,
  records: number,
  actions: number,
  options: ExternalAssistantStreamExpectation,
) {
  if (
    bytes > (options.maxAggregateBytes ?? EXTERNAL_ASSISTANT_STREAM_LIMITS.maxAggregateBytes) ||
    recordBytes > (options.maxRecordBytes ?? EXTERNAL_ASSISTANT_STREAM_LIMITS.maxRecordBytes) ||
    records > (options.maxRecords ?? EXTERNAL_ASSISTANT_STREAM_LIMITS.maxRecords) ||
    actions > (options.maxActions ?? EXTERNAL_ASSISTANT_STREAM_LIMITS.maxActions)
  )
    fail("external_stream_limit", "外部助手响应超出协议限制");
}

function parseLine(
  line: string,
  options: ExternalAssistantStreamExpectation,
  bytes: number,
  records: number,
  actions: number,
): ExternalAssistantEvent {
  const recordBytes = Buffer.byteLength(line, "utf8") + 1;
  checkLimits(bytes, recordBytes, records, actions, options);
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    fail("external_stream_invalid", "外部助手返回了无效 JSON");
  }
  const parsed = eventSchema.safeParse(value);
  if (!parsed.success)
    fail("external_stream_schema", "外部助手事件不符合协议");
  const event = parsed.data as ExternalAssistantEvent;
  if (event.turnId !== options.turnId || event.round !== options.round)
    fail("external_stream_scope", "外部助手事件不属于当前回合");
  return event;
}

/** Parse and fully validate one bounded v1 NDJSON response before effects. */
export async function parseExternalAssistantStream(
  source: ExternalAssistantStreamSource,
  options: ExternalAssistantStreamExpectation,
): Promise<ParsedExternalAssistantStream> {
  if (!options.turnId.trim() || !Number.isInteger(options.round) || options.round < 0)
    fail("external_stream_scope", "外部助手回合范围无效");

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const events: ExternalAssistantEvent[] = [];
  let buffer = "";
  let bytes = 0;
  let actions = 0;
  let terminal = false;
  let previousSequence = -1;
  let first = true;

  const consume = (text: string) => {
    buffer += text;
    for (;;) {
      const index = buffer.indexOf("\n");
      if (index < 0) break;
      const line = buffer.slice(0, index).replace(/\r$/, "");
      buffer = buffer.slice(index + 1);
      if (!line.trim()) fail("external_stream_invalid", "外部助手响应包含空记录");
      if (terminal) fail("external_stream_terminal", "终止事件后仍有外部助手事件");
      const event = parseLine(line, options, bytes, events.length + 1, actions);
      if (first && event.sequence !== 0)
        fail("external_stream_sequence", "外部助手序列必须从 0 开始");
      if (!first && event.sequence <= previousSequence)
        fail("external_stream_sequence", "外部助手序列必须严格递增");
      first = false;
      previousSequence = event.sequence;
      if (event.type === "tool_request" || event.type === "chat_inference_request") {
        actions += 1;
        checkLimits(bytes, Buffer.byteLength(line, "utf8") + 1, events.length + 1, actions, options);
      }
      events.push(event);
      if (
        event.type === "tool_request" ||
        event.type === "chat_inference_request" ||
        event.type === "final" ||
        event.type === "error"
      )
        terminal = true;
    }
  };

  try {
    for await (const chunk of source) {
      const encoded = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
      bytes += encoded.byteLength;
      checkLimits(bytes, 0, events.length, actions, options);
      consume(typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }));
    }
    consume(decoder.decode());
  } catch (error) {
    if (error instanceof ExternalAssistantStreamError) throw error;
    if (error instanceof TypeError) fail("external_stream_invalid", "外部助手响应不是有效 UTF-8");
    throw error;
  }
  if (buffer.length) {
    if (!buffer.trim()) fail("external_stream_invalid", "外部助手响应包含空记录");
    if (terminal) fail("external_stream_terminal", "终止事件后仍有外部助手事件");
    const event = parseLine(buffer, options, bytes, events.length + 1, actions);
    if (first && event.sequence !== 0)
      fail("external_stream_sequence", "外部助手序列必须从 0 开始");
    if (!first && event.sequence <= previousSequence)
      fail("external_stream_sequence", "外部助手序列必须严格递增");
    if (event.type === "tool_request" || event.type === "chat_inference_request") {
      actions += 1;
      checkLimits(bytes, Buffer.byteLength(buffer, "utf8"), events.length + 1, actions, options);
    }
    events.push(event);
    terminal = ["tool_request", "chat_inference_request", "final", "error"].includes(event.type);
  }
  if (!events.length || !terminal)
    fail("external_stream_terminal", "外部助手响应缺少唯一终止事件");
  return { events, terminal: events.at(-1)! as ExternalAssistantTerminalEvent };
}
