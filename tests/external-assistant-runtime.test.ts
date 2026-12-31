import { expect, it, vi } from "vitest";
import {
  createExternalAssistantRuntime,
  runExternalAssistantTurn,
  type ExternalAssistantHost,
} from "@server/services/ai/runtime/external-runtime.js";
import type { ExternalAssistantAdmission } from "@server/services/ai/runtime/external-admission.js";

function stream(events: readonly Record<string, unknown>[]) {
  return new Response(
    events.map((event) => JSON.stringify(event)).join("\n") + "\n",
    { headers: { "content-type": "application/x-ndjson" } },
  );
}

const admission = {
  descriptor: {
    assistantId: "reference.reader",
    packageVersion: "1.0.0",
    runtimeType: "external",
    supportedDocaSdkRange: "^0.2.0",
    capabilities: ["job-execute"],
    modelRequirements: ["chat"],
    toolNamespaces: ["document_read"],
    requiredPermissions: ["document.read"],
    memoryScope: "none",
    approvalPolicy: "host",
    uiEntryPoints: [],
    deploymentMode: "external-process",
    descriptorVersion: 1,
    protocolVersion: "1",
    endpoint: "https://assistant.example.test/turn",
    dataDestination: "host-mediated",
    readinessRequirements: ["host"],
  },
  signerId: "test",
  payloadSha256: "digest",
  endpoint: "https://assistant.example.test/turn",
} as ExternalAssistantAdmission;

it("keeps external text private and executes one authorized host tool round", async () => {
  const calls: unknown[] = [];
  const attributions: unknown[] = [];
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(async (name, input, attribution) => {
      calls.push([name, input]);
      attributions.push(attribution);
      return {
        sourceId: "doc-1",
        text: "verified body",
        contentHash: "hash-1",
      };
    }),
    inferChat: vi.fn(async () => ({ text: "unused", citations: [] })),
    verifyCitations: vi.fn(async (citations) => {
      expect(citations).toEqual(["doc-1"]);
    }),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const base = { version: 1, turnId: body.turnId, round: body.round };
    return body.round === 0
      ? stream([
          { ...base, sequence: 0, type: "text_delta", text: "private draft" },
          {
            ...base,
            sequence: 1,
            type: "tool_request",
            actionId: "a1",
            tool: "document_read",
            input: { resourceId: "doc-1" },
          },
        ])
      : stream([
          {
            ...base,
            sequence: 0,
            type: "final",
            text: "answer",
            citations: ["doc-1"],
          },
        ]);
  });

  const result = await runExternalAssistantTurn({
    admission,
    question: "read doc",
    host,
    fetcher,
  });

  expect(result).toEqual({ text: "answer", citations: ["doc-1"] });
  expect(calls).toEqual([["document_read", { resourceId: "doc-1" }]]);
  expect(host.verifyCitations).toHaveBeenCalledOnce();
  expect(attributions[0]).toMatchObject({
    assistantId: "reference.reader",
    slot: "chat",
  });
  expect(
    JSON.stringify((fetcher as ReturnType<typeof vi.fn>).mock.calls),
  ).not.toContain("private draft");
});

it("rejects tools outside the signed allowlist before host execution", async () => {
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(async () => ({})),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    return stream([
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 0,
        type: "tool_request",
        actionId: "a1",
        tool: "document_create",
        input: {},
      },
    ]);
  });
  await expect(
    runExternalAssistantTurn({ admission, question: "x", host, fetcher }),
  ).rejects.toMatchObject({ code: "external_tool_denied" });
  expect(host.tool).not.toHaveBeenCalled();
});

it("does not deliver after citation verification or authority check fails", async () => {
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(async () => {
      throw Object.assign(new Error("stale"), { code: "rag_reference_stale" });
    }),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    return stream([
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 0,
        type: "final",
        text: "unverified",
        citations: ["doc-1"],
      },
    ]);
  });
  await expect(
    runExternalAssistantTurn({ admission, question: "x", host, fetcher }),
  ).rejects.toMatchObject({ code: "external_delivery_blocked" });
});

it("uses the admitted endpoint and does not accept a raw descriptor", async () => {
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn(async () =>
    stream([
      {
        version: 1,
        turnId: "turn-1",
        round: 0,
        sequence: 0,
        type: "final",
        text: "ok",
        citations: [],
      },
    ]),
  );
  await expect(
    runExternalAssistantTurn({
      admission: { ...admission, endpoint: "https://other.example.test/turn" },
      question: "x",
      host,
      fetcher,
      turnId: "turn-1",
    }),
  ).rejects.toMatchObject({ code: "external_endpoint_invalid" });
});

it("exposes only an execute adapter and rejects checkpoint resume", async () => {
  const runtime = createExternalAssistantRuntime(admission);
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const outcome = await runtime.resume(
    {} as never,
    {} as never,
    host,
    new AbortController().signal,
  );
  expect(outcome.status).toBe("failed");
  expect((outcome as { error: { code: string } }).error.code).toBe(
    "external_transport_failed",
  );
});

it("passes slot attribution to host inference and rejects duplicate actions", async () => {
  const inferred: unknown[] = [];
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(async () => ({})),
    inferChat: vi.fn(async (input) => {
      inferred.push(input);
      return { text: "model answer", citations: [] };
    }),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const base = { version: 1, turnId: body.turnId, round: body.round };
    return body.round === 0
      ? stream([
          {
            ...base,
            sequence: 0,
            type: "chat_inference_request",
            actionId: "infer-1",
            slot: "vision",
            prompt: "summarize",
          },
        ])
      : stream([
          {
            ...base,
            sequence: 0,
            type: "final",
            text: "done",
            citations: [],
          },
        ]);
  });
  const visionAdmission = {
    ...admission,
    descriptor: {
      ...admission.descriptor,
      modelRequirements: ["chat", "vision"],
    },
  } as typeof admission;
  const result = await runExternalAssistantTurn({
    admission: visionAdmission,
    question: "x",
    host,
    fetcher,
  });
  expect(result.text).toBe("done");
  expect(inferred[0]).toMatchObject({
    slot: "vision",
    attribution: { slot: "vision" },
  });

  const duplicateFetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    const base = { version: 1, turnId: body.turnId, round: body.round };
    return stream([
      {
        ...base,
        sequence: 0,
        type: "tool_request",
        actionId: "same",
        tool: "document_read",
        input: {},
      },
    ]);
  });
  await expect(
    runExternalAssistantTurn({
      admission,
      question: "x",
      host,
      fetcher: duplicateFetcher,
    }),
  ).rejects.toMatchObject({ code: "external_turn_limit" });
  expect(host.tool).toHaveBeenCalledOnce();
});

it("stops before transport when the host cancellation signal is already aborted", async () => {
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn();
  await expect(
    runExternalAssistantTurn({
      admission,
      question: "x",
      host,
      fetcher,
      signal: controller.signal,
    }),
  ).rejects.toMatchObject({ code: "external_turn_limit" });
  expect(fetcher).not.toHaveBeenCalled();
});

it("rechecks authority before a streamed action and blocks revocation", async () => {
  const controller = new AbortController();
  let checks = 0;
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {
      checks += 1;
      if (checks === 2) controller.abort();
    }),
    tool: vi.fn(async () => ({})),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    return stream([
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 0,
        type: "tool_request",
        actionId: "revoke",
        tool: "document_read",
        input: {},
      },
    ]);
  });
  await expect(
    runExternalAssistantTurn({
      admission,
      question: "x",
      host,
      fetcher,
      signal: controller.signal,
    }),
  ).rejects.toMatchObject({ code: "external_turn_limit" });
  expect(host.tool).not.toHaveBeenCalled();
});

it("blocks final delivery when authority is revoked during citation verification", async () => {
  const controller = new AbortController();
  let checks = 0;
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {
      checks += 1;
      if (checks === 3) controller.abort();
    }),
    tool: vi.fn(),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(async () => {}),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    return stream([
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 0,
        type: "final",
        text: "answer",
        citations: [],
      },
    ]);
  });
  await expect(
    runExternalAssistantTurn({
      admission,
      question: "x",
      host,
      fetcher,
      signal: controller.signal,
    }),
  ).rejects.toMatchObject({ code: "external_turn_limit" });
});

it("passes a bounded signal to host actions and only exposes controlled progress", async () => {
  const progress: string[] = [];
  let actionSignal: AbortSignal | undefined;
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    onProgress: vi.fn(async (stage) => {
      progress.push(stage);
    }),
    tool: vi.fn(async (_name, _input, _attribution, signal) => {
      actionSignal = signal;
      return { ok: true };
    }),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    return stream([
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 0,
        type: "progress",
        stage: "working",
      },
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 1,
        type: "text_delta",
        text: "private",
      },
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 2,
        type: "tool_request",
        actionId: "a1",
        tool: "document_read",
        input: {},
      },
    ]);
  });
  await expect(
    runExternalAssistantTurn({
      admission,
      question: "x",
      host,
      fetcher,
      maxRounds: 1,
    }),
  ).rejects.toMatchObject({ code: "external_turn_limit" });
  expect(progress).toEqual(["working"]);
  expect(actionSignal).toBeInstanceOf(AbortSignal);
});

it("maps host failures to a generic runtime error", async () => {
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(async () => {
      throw new Error("private path /credentials and upstream secret");
    }),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    return stream([
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 0,
        type: "tool_request",
        actionId: "a1",
        tool: "document_read",
        input: {},
      },
    ]);
  });
  const error = await runExternalAssistantTurn({
    admission,
    question: "x",
    host,
    fetcher,
  }).catch((value) => value);
  expect(error).toMatchObject({ code: "external_transport_failed" });
  expect(String(error.message)).not.toContain("credentials");
});

it("rejects oversized UTF-8 questions, invalid turn IDs and round counts", async () => {
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn();
  await expect(
    runExternalAssistantTurn({
      admission,
      question: "中".repeat(40_000),
      host,
      fetcher,
    }),
  ).rejects.toMatchObject({ code: "external_request_invalid" });
  await expect(
    runExternalAssistantTurn({
      admission,
      question: "x",
      turnId: " ",
      host,
      fetcher,
    }),
  ).rejects.toMatchObject({ code: "external_request_invalid" });
  await expect(
    runExternalAssistantTurn({
      admission,
      question: "x",
      maxRounds: Number.NaN,
      host,
      fetcher,
    }),
  ).rejects.toMatchObject({ code: "external_request_invalid" });
});

it("bounds host action results by UTF-8 bytes", async () => {
  const host: ExternalAssistantHost = {
    check: vi.fn(async () => {}),
    tool: vi.fn(async () => "中".repeat(100_000)),
    inferChat: vi.fn(),
    verifyCitations: vi.fn(),
  };
  const fetcher: typeof fetch = vi.fn(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    return stream([
      {
        version: 1,
        turnId: body.turnId,
        round: body.round,
        sequence: 0,
        type: "tool_request",
        actionId: "bytes",
        tool: "document_read",
        input: {},
      },
    ]);
  });
  await expect(
    runExternalAssistantTurn({ admission, question: "x", host, fetcher }),
  ).rejects.toMatchObject({ code: "external_transport_failed" });
});
