import { describe, expect, it } from "vitest";
import {
  ExternalAssistantStreamError,
  parseExternalAssistantStream,
  type ExternalAssistantEvent,
} from "@server/services/ai/runtime/external-stream.js";

async function* chunks(input: string, sizes: number[] = [7, 3, 11]) {
  const bytes = new TextEncoder().encode(input);
  let offset = 0;
  let i = 0;
  while (offset < bytes.length) {
    const size = sizes[i++ % sizes.length]!;
    yield bytes.slice(offset, offset + size);
    offset += size;
  }
}

function frame(event: Record<string, unknown>) {
  return JSON.stringify(event) + "\n";
}

const base = { version: 1, turnId: "turn-1", round: 0 };

describe("external assistant stream v1", () => {
  it("parses chunked UTF-8 NDJSON and requires one terminal event", async () => {
    const source = chunks(
      frame({ ...base, sequence: 0, type: "progress", stage: "working" }) +
        frame({ ...base, sequence: 1, type: "text_delta", text: "你好" }) +
        frame({
          ...base,
          sequence: 2,
          type: "final",
          text: "答案",
          citations: ["source:1"],
        }),
    );

    const result = await parseExternalAssistantStream(source, {
      turnId: "turn-1",
      round: 0,
    });
    expect(result.events).toHaveLength(3);
    expect(result.terminal).toMatchObject({ type: "final", text: "答案" });
  });

  it("rejects an event from another turn or a non-increasing sequence", async () => {
    const make = (second: Record<string, unknown>) =>
      chunks(
        frame({ ...base, sequence: 0, type: "progress", stage: "working" }) +
          frame(second),
      );
    await expect(
      parseExternalAssistantStream(
        make({ ...base, turnId: "other", sequence: 1, type: "final", text: "x" }),
        { turnId: "turn-1", round: 0 },
      ),
    ).rejects.toMatchObject({ code: "external_stream_scope" });
    await expect(
      parseExternalAssistantStream(
        make({ ...base, sequence: 0, type: "final", text: "x" }),
        { turnId: "turn-1", round: 0 },
      ),
    ).rejects.toMatchObject({ code: "external_stream_sequence" });
  });

  it("accepts a single host action as the terminal record", async () => {
    const result = await parseExternalAssistantStream(
      chunks(
        frame({
          ...base,
          sequence: 0,
          type: "tool_request",
          actionId: "a-1",
          tool: "document_read",
          input: { resourceId: "doc-1" },
        }),
      ),
      { turnId: "turn-1", round: 0 },
    );
    expect(result.terminal).toMatchObject({
      type: "tool_request",
      tool: "document_read",
    });
  });

  it("rejects malformed JSON, unknown fields, and records after a terminal", async () => {
    await expect(
      parseExternalAssistantStream(chunks('{"version":1}\n'), {
        turnId: "turn-1",
        round: 0,
      }),
    ).rejects.toBeInstanceOf(ExternalAssistantStreamError);
    await expect(
      parseExternalAssistantStream(
        chunks(frame({ ...base, sequence: 0, type: "final", text: "x", secret: "no" })),
        { turnId: "turn-1", round: 0 },
      ),
    ).rejects.toMatchObject({ code: "external_stream_schema" });
    await expect(
      parseExternalAssistantStream(
        chunks(
          frame({ ...base, sequence: 0, type: "final", text: "x" }) +
            frame({ ...base, sequence: 1, type: "progress", stage: "late" }),
        ),
        { turnId: "turn-1", round: 0 },
      ),
    ).rejects.toMatchObject({ code: "external_stream_terminal" });
  });

  it("enforces record and aggregate byte limits", async () => {
    await expect(
      parseExternalAssistantStream(
        chunks(frame({ ...base, sequence: 0, type: "final", text: "x" }), [99]),
        { turnId: "turn-1", round: 0, maxRecordBytes: 10 },
      ),
    ).rejects.toMatchObject({ code: "external_stream_limit" });
    const many = Array.from({ length: 4 }, (_, sequence) =>
      frame({ ...base, sequence, type: "progress", stage: "x" }),
    ).join("");
    await expect(
      parseExternalAssistantStream(chunks(many), {
        turnId: "turn-1",
        round: 0,
        maxAggregateBytes: 32,
      }),
    ).rejects.toMatchObject({ code: "external_stream_limit" });
  });

  it("rejects a stream without exactly one terminal event", async () => {
    await expect(
      parseExternalAssistantStream(
        chunks(frame({ ...base, sequence: 0, type: "progress", stage: "working" })),
        { turnId: "turn-1", round: 0 },
      ),
    ).rejects.toMatchObject({ code: "external_stream_terminal" });
  });
});
