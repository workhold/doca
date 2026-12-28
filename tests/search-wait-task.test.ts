import { afterEach, expect, it, vi } from "vitest";
import { waitForSearchTask } from "../apps/server/src/services/search/wait-task.js";

afterEach(() => vi.restoreAllMocks());

it("waits for the accepted indexing task despite a transient batch diagnostic", async () => {
  const checks = ["processing", "processing", "succeeded"];
  const request = vi.fn(async (path: string) => {
    if (path === "/batches/7")
      return {
        stats: { embedderRequests: { lastError: "429 TooManyRequests" } },
      };
    return { status: checks.shift(), batchUid: 7 };
  });
  await expect(
    waitForSearchTask({ taskUid: 43 }, request, () => false),
  ).resolves.toBeUndefined();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    "/tasks/43",
    "/batches/7",
    "/tasks/43",
    "/tasks/43",
  ]);
});

it("surfaces only the redacted terminal error when the task fails", async () => {
  const checks = ["processing", "failed"];
  const request = vi.fn(async (path: string) => {
    if (path === "/batches/7")
      return {
        stats: { embedderRequests: { lastError: "429 TooManyRequests" } },
      };
    return {
      status: checks.shift(),
      batchUid: 7,
      error: { message: "rejected Bearer private-key" },
    };
  });
  await expect(
    waitForSearchTask({ taskUid: 43 }, request, () => false),
  ).rejects.toThrow("搜索索引任务失败：rejected Bearer ***");
  expect(
    request.mock.calls.filter(([path]) => path === "/tasks/43"),
  ).toHaveLength(2);
});

it("continues waiting for the same accepted indexing task beyond five minutes", async () => {
  const checks = ["enqueued", "processing", "succeeded"];
  const clock = vi.spyOn(Date, "now");
  const later = Date.now() + 600000;
  const request = vi.fn(async (_path: string) => {
    clock.mockReturnValue(later);
    return { status: checks.shift() };
  });
  await expect(
    waitForSearchTask({ taskUid: 43 }, request, () => false),
  ).resolves.toBeUndefined();
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    "/tasks/43",
    "/tasks/43",
    "/tasks/43",
  ]);
});
