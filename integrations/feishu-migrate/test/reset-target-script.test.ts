import { describe, expect, it } from "vitest";
import {
  parseResetArgs,
  resetTarget,
} from "../scripts/reset-target.mjs";

interface Recorded {
  method: string;
  path: string;
}

function fakeFetch(handler: (call: Recorded) => unknown) {
  const calls: Recorded[] = [];
  const fetchImpl = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(String(input));
    const call: Recorded = {
      method: init?.method ?? "GET",
      path: url.pathname,
    };
    calls.push(call);
    const payload = handler(call);
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;
  return { calls, fetchImpl };
}

describe("reset-target script", () => {
  it("parses CLI arguments", () => {
    expect(
      parseResetArgs([
        "--cookie",
        "session-value",
        "--job",
        "job-1",
        "--item",
        "item-1",
        "--item",
        "item-2",
        "--dry-run",
      ]),
    ).toEqual({
      itemIds: ["item-1", "item-2"],
      dryRun: true,
      help: false,
      cookie: "session-value",
      jobId: "job-1",
    });
  });

  it("resets failed items and reruns through the admin API", async () => {
    const { calls, fetchImpl } = fakeFetch((call) => {
      if (call.path.endsWith("/items")) {
        return {
          items: [
            { migrateItemId: "item-ok", status: "succeeded" },
            { migrateItemId: "item-failed", status: "failed" },
          ],
        };
      }
      if (call.path.endsWith("/reset-target")) return { ok: true };
      if (call.path.endsWith("/retry-failed"))
        return { ok: true, resetItemCnt: 1 };
      throw new Error(`unexpected ${call.path}`);
    });

    const result = await resetTarget({
      cookie: "session-value",
      jobId: "job-1",
      baseUrl: "http://localhost/api/v1/plugins/doca.feishu-migrate",
      fetchImpl,
    });

    expect(result).toEqual({
      jobId: "job-1",
      reset: ["item-failed"],
      retried: true,
      message: "",
    });
    expect(calls.map((call) => `${call.method} ${call.path}`)).toEqual([
      "GET /api/v1/plugins/doca.feishu-migrate/jobs/job-1/items",
      "POST /api/v1/plugins/doca.feishu-migrate/jobs/job-1/items/item-failed/reset-target",
      "POST /api/v1/plugins/doca.feishu-migrate/jobs/job-1/retry-failed",
    ]);
    // Never touches Yjs snapshots or plugin tables directly.
    expect(calls.every((call) => !/yjs|snapshot|sql/i.test(call.path))).toBe(
      true,
    );
  });

  it("does not call reset endpoints in dry-run mode", async () => {
    const { calls, fetchImpl } = fakeFetch(() => ({
      items: [{ migrateItemId: "item-failed", status: "failed" }],
    }));
    const result = await resetTarget({
      cookie: "session-value",
      jobId: "job-1",
      dryRun: true,
      fetchImpl,
    });
    expect(result).toMatchObject({ reset: ["item-failed"], retried: false });
    expect(calls).toHaveLength(1);
  });

  it("rejects a cookie header instead of the session value", async () => {
    await expect(
      resetTarget({ cookie: "doca_session=x; other=y", jobId: "job-1" }),
    ).rejects.toThrow(/--cookie/);
  });
});
