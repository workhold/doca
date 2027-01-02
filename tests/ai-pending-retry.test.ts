// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { AIChatRuntimeProvider, type AIChatRuntime } from "@web/features/ai/ai-runtime.js";
import { completeOutgoingPending, holdPendingDelivery, pauseRejectedDelivery, pendingDeliveryPaused, promoteOutgoingPending, withdrawOutgoingPending } from "@web/features/ai/ai-pending-delivery.js";
import { sendOrReconcilePendingItem, usePendingSendRunner } from "@web/features/ai/ai-pending-runner.js";
import type { PendingEntry, PendingQueueScope } from "@web/features/ai/ai-pending-store.js";
import { notifyPendingQueue } from "@web/features/ai/ai-session-ux.js";

const queue = vi.hoisted(() => new Map<string, PendingEntry>());
vi.mock("@web/features/ai/ai-pending-store.js", async importOriginal => ({
  ...await importOriginal<typeof import("@web/features/ai/ai-pending-store.js")>(),
  listPendingEntries: async () => [...queue.values()],
  getPendingEntry: async (_scope: PendingQueueScope, id: string) => queue.get(id),
  markPendingAccepted: async (_scope: PendingQueueScope, item: { id: string }) => queue.delete(item.id),
  withdrawPendingEntry: async (_scope: PendingQueueScope, item: { id: string }) => queue.delete(item.id),
  promotePendingEntry: async () => {},
}));

const scope = { docaOrigin: "https://doca.test", userId: "member", connectionId: "website", profile: null };
function enqueue() {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const entry: PendingEntry = {
    ...scope, recordVersion: 1, messageId: id, sessionId: "session", payloadHash: "a".repeat(64),
    item: { id, modelId: "mock", scope: "all", text: "hello", attachments: [], references: [], createdAt: now },
    state: "pending", createdAt: now, updatedAt: now,
  };
  queue.set(id, entry);
  return entry.item;
}

let unmount: (() => Promise<void>) | undefined;
afterEach(async () => {
  await unmount?.();
  queue.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount(status: number, foreground = false) {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("navigator", { locks: { request: (_name: string, _options: object, run: () => Promise<void>) => run() } });
  const first = enqueue();
  const release = foreground ? holdPendingDelivery(scope, first.id) : undefined;
  let reject = true;
  let busy = false;
  const posted: string[] = [];
  const closed = vi.fn();
  const error = Object.assign(new Error("unsupported_reasoning_level"), { status });
  const runtime: AIChatRuntime = {
    request: (async (_url: string, method = "GET", body?: { id: string }) => {
      if (method === "GET") return { session: { model_id: "mock" }, messages: [], jobs: busy ? [{id: "another", status:"running"}] : [] };
      posted.push(body!.id);
      if (reject && body?.id === first.id) throw error;
      return { id: body?.id };
    }) as AIChatRuntime["request"],
    pendingScope: scope, stream: () => Object.assign(new EventTarget(), { close: closed }),
    embedded: false, workspaceActions: true, navigate: vi.fn(), resolveHref: href => href,
    readModel: vi.fn(), writeModel: vi.fn(),
  };
  const onError = vi.fn();
  function Runner() {
    usePendingSendRunner(scope.userId, undefined, onError);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  unmount = async () => { await act(async () => root.unmount()); };
  await act(async () => root.render(createElement(AIChatRuntimeProvider, { runtime, children: createElement(Runner) })));
  const submit = () => sendOrReconcilePendingItem("session", first, runtime.request, undefined, undefined, scope);
  if (release) {
    await expect(submit()).rejects.toBe(error);
    release();
  }
  return { posted, first, onError, submit, closed, allow: () => { reject = false; }, setBusy: (value: boolean) => { busy = value; } };
}

it("does not replay a foreground HTTP 400 on release, sync or heartbeat, but accepts a manual retry", async () => {
  const test = await mount(400, true);
  notifyPendingQueue();
  notifyPendingQueue();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(test.posted).toEqual([test.first.id]);
  expect(queue.has(test.first.id)).toBe(true);
  test.allow();
  const release = holdPendingDelivery(scope, test.first.id);
  await expect(test.submit()).resolves.toEqual({ state: "sent", id: test.first.id });
  await completeOutgoingPending(scope, "session", test.first);
  release();
  expect(pendingDeliveryPaused(scope, test.first.id)).toBe(false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(test.posted).toEqual([test.first.id, test.first.id]);
});

it("preserves an unsent compatible medium draft on HTTP 400 without a second delivery", async () => {
  const test = await mount(400, true);
  const draft = enqueue();
  draft.reasoning = { kind: "compatible", level: "medium" };
  const bodies: unknown[] = [];
  const request: AIChatRuntime["request"] = async <T>(_url: string, method = "GET", body?: unknown) => {
    if (method === "GET") return { jobs: [], messages: [] } as T;
    bodies.push(body);
    throw Object.assign(new Error("unsupported_reasoning_level"), { status: 400 });
  };
  const submit = () => sendOrReconcilePendingItem("session", draft, request, undefined, undefined, scope);
  await expect(submit()).rejects.toMatchObject({ status: 400 });
  expect(pendingDeliveryPaused(scope, draft.id)).toBe(true);
  notifyPendingQueue();
  await vi.advanceTimersByTimeAsync(20_000);
  await expect(submit()).rejects.toMatchObject({ code: "pending_message_conflict" });
  expect(bodies).toEqual([expect.objectContaining({ reasoning: draft.reasoning })]);
  expect(test.posted).not.toContain(draft.id);
  expect(queue.get(draft.id)?.item.reasoning).toEqual({ kind: "compatible", level: "medium" });
  await withdrawOutgoingPending(scope, draft);
});

it("does not replay another tab's 4xx while waiting for the sender lock", async () => {
  const test = await mount(400, true);
  const release = holdPendingDelivery(scope, test.first.id);
  pauseRejectedDelivery(scope, test.first.id);
  await expect(test.submit()).rejects.toMatchObject({ code: "pending_message_conflict" });
  release();
  expect(test.posted).toEqual([test.first.id]);
  await withdrawOutgoingPending(scope, test.first);
});

it("closes an idle event stream after rejection, and does not send a withdrawn item", async () => {
  const test = await mount(400);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(test.closed).toHaveBeenCalledTimes(1);
  await withdrawOutgoingPending(scope, test.first);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(test.posted).toEqual([test.first.id]);
  expect(queue.size).toBe(0);
});

it("resumes a manual retry that must wait for another job", async () => {
  const test = await mount(400, true);
  test.allow();
  test.setBusy(true);
  const release = holdPendingDelivery(scope, test.first.id);
  await expect(test.submit()).resolves.toEqual({ state: "waiting" });
  release();
  test.setBusy(false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(test.posted).toEqual([test.first.id, test.first.id]);
});

it.each([400, 403, 409, 422, 429])("pauses only the rejected message on background HTTP %i until explicit promotion", async status => {
  const test = await mount(status);
  const second = enqueue();
  notifyPendingQueue();
  await vi.advanceTimersByTimeAsync(70_000);
  expect(test.posted).toEqual([test.first.id, second.id]);
  expect(test.onError).toHaveBeenCalledTimes(1);
  expect(queue.has(test.first.id)).toBe(true);
  test.allow();
  await promoteOutgoingPending(scope, test.first);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(test.posted).toEqual([test.first.id, second.id, test.first.id]);
});

it("still retries an unavailable server through the pending queue", async () => {
  const test = await mount(503);
  expect(test.posted).toEqual([test.first.id]);
  test.allow();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(test.posted).toEqual([test.first.id, test.first.id]);
});
