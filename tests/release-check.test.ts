import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HOST_VERSION } from "@server/app/version.js";
import { createReleaseChecker } from "@server/services/release-check.js";
import { openTestDatabase } from "./database.js";

const hour = 60 * 60 * 1000;
const nextVersion = `${Number(HOST_VERSION.split(".")[0]) + 1}.0.0`;
let db: Awaited<ReturnType<typeof openTestDatabase>>;
let time: number;

beforeEach(async () => {
  db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  time = 1_000;
});

afterEach(async () => {
  await db.destroy();
});

function releaseResponse(version = nextVersion) {
  return Response.json({ protocolVersion: 1, latestVersion: version });
}

it("claims the hourly slot once across concurrent workers and retains the deployment ID", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => releaseResponse());
  const options = { fetch, now: () => time };
  const first = createReleaseChecker(db, options);
  const second = createReleaseChecker(db, options);

  expect(await first.status()).toEqual({
    enabled: true,
    currentVersion: HOST_VERSION,
    status: "waiting",
    update: null,
  });
  expect(fetch).not.toHaveBeenCalled();
  await Promise.all([first.check(), second.check()]);
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, request] = fetch.mock.calls[0]!;
  expect(String(url)).toBe(
    "https://store.smartdoca.cc/api/v1/doca/releases/check",
  );
  expect(request).toMatchObject({
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    redirect: "error",
    credentials: "omit",
  });
  const sent = JSON.parse(String(request?.body));
  expect(sent).toEqual({
    protocolVersion: 1,
    currentVersion: HOST_VERSION,
    deploymentId: expect.stringMatching(/^[0-9a-f-]{36}$/),
  });
  expect(await second.status()).toEqual({
    enabled: true,
    currentVersion: HOST_VERSION,
    status: "update",
    update: {
      version: nextVersion,
      image: `docker.io/smartdoca/doca:${nextVersion}`,
      releaseUrl: `https://github.com/workhold/doca/releases/tag/v${nextVersion}`,
    },
  });

  const restarted = createReleaseChecker(db, options);
  time += hour - 1;
  await restarted.check();
  expect(fetch).toHaveBeenCalledTimes(1);
  time++;
  await restarted.check();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual(sent);
});

it("persists disable across workers and ignores an earlier response", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => releaseResponse());
  const options = { fetch, now: () => time };
  const worker = createReleaseChecker(db, options);
  const admin = createReleaseChecker(db, options);
  await worker.check();
  time += hour;

  let reply!: (response: Response) => void;
  fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  const pending = worker.check();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(await admin.setEnabled(false)).toMatchObject({
    enabled: false,
    status: "disabled",
    update: null,
  });
  reply(releaseResponse());
  await pending;
  expect(await worker.status()).toMatchObject({
    status: "disabled",
    update: null,
  });

  const restarted = createReleaseChecker(db, options);
  await restarted.check();
  expect(await restarted.setEnabled(true)).toMatchObject({
    status: "waiting",
    update: null,
  });
  await restarted.check();
  expect(fetch).toHaveBeenCalledTimes(2);
  time += hour;
  await restarted.check();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(await restarted.status()).toMatchObject({ status: "update" });
});

it("aborts its local request on disable", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(
    (_, init) =>
      new Promise((_, reject) => {
        const signal = init!.signal!;
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  );
  const checker = createReleaseChecker(db, { fetch, now: () => time });
  const pending = checker.check();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  await checker.setEnabled(false);
  await pending;
  expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(await checker.status()).toMatchObject({ status: "disabled" });
});

it.each([HOST_VERSION, "0.0.0"])(
  "does not offer an update to %s",
  async (version) => {
    const checker = createReleaseChecker(db, {
      fetch: async () => releaseResponse(version),
      now: () => time,
    });
    await checker.check();
    expect(await checker.status()).toMatchObject({
      status: "current",
      update: null,
    });
  },
);

it.each([
  ["an unavailable endpoint", () => new Response(null, { status: 404 })],
  ["a prerelease", () => releaseResponse("20.0.0-rc.1")],
  [
    "a response from an unsupported protocol",
    () => Response.json({ protocolVersion: 2, latestVersion: nextVersion }),
  ],
  [
    "an oversized response",
    () =>
      new Response(" ".repeat(4097), {
        headers: { "Content-Type": "application/json" },
      }),
  ],
  ["an invalid image tag", () => releaseResponse("20.0.0; echo bad")],
  [
    "a failed request",
    () => {
      throw new Error("Connection lost");
    },
  ],
] as const)(
  "handles %s without retrying before the hourly slot",
  async (_, response) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => response());
    const checker = createReleaseChecker(db, { fetch, now: () => time });
    await checker.check();
    expect(await checker.status()).toMatchObject({
      status: "unavailable",
      update: null,
    });
    await checker.check();
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);
