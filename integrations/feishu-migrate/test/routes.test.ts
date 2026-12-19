import { describe, expect, it } from "vitest";
import {
  createAdminRoutes,
  createLibraryRoutes,
  type AdminResponse,
  type AdminStore,
} from "../src/routes.js";
import type { JobSummary } from "../src/routes.js";

class FakeStore implements AdminStore {
  jobs: JobSummary[] = [];
  created: string[] = [];
  statuses: string[] = [];
  resets = 0;
  items: never[] = [];

  async listJobs() {
    return this.jobs;
  }
  async getJobSummary(id: string) {
    return this.jobs.find((job) => job.migrateJobId === id);
  }
  async createJob(input: { targetLibraryId: string }) {
    const id = "job-new";
    this.jobs.push({
      migrateJobId: id,
      sourceObjectType: "node",
      sourceObjectToken: "node-1",
      sourceObjectTitle: "来源",
      targetLibraryId: input.targetLibraryId,
      migrateJobStatus: "pending",
      totalItemCnt: 1,
      succeededItemCnt: 0,
      failedItemCnt: 0,
      skippedItemCnt: 0,
      createTime: new Date().toISOString(),
    });
    return id;
  }
  async createItems() {
    this.created.push("items");
  }
  async listItems() {
    return this.items;
  }
  async setJobStatus(_id: string, status: string) {
    this.statuses.push(status);
  }
  async restartJob(id: string, _version: number, retryFailed: boolean) {
    await this.setJobStatus(id, "running");
    return retryFailed ? this.resetFailedItems() : 0;
  }
  async resetFailedItems() {
    this.resets += 1;
    return 2;
  }
  async refreshCounts() {}
}

function response(): AdminResponse & { statusCode: number; body: unknown } {
  const result = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      result.statusCode = code;
      return result;
    },
    json(body: unknown) {
      result.body = body;
    },
  };
  return result;
}

function job(): JobSummary {
  return {
    migrateJobId: "job-1",
    sourceObjectType: "node",
    sourceObjectToken: "node-1",
    sourceObjectTitle: "来源",
    targetLibraryId: "lib-1",
    migrateJobStatus: "running",
    totalItemCnt: 1,
    succeededItemCnt: 0,
    failedItemCnt: 0,
    skippedItemCnt: 0,
    createTime: new Date().toISOString(),
  };
}

describe("admin routes", () => {
  it("lists jobs", async () => {
    const store = new FakeStore();
    store.jobs = [job()];
    const routes = createAdminRoutes({ store, startJob: async () => {} });
    const route = routes.find((r) => r.method === "GET" && r.path === "/jobs")!;
    const res = response();
    await route.handle(
      { params: {}, body: undefined, principalId: "admin" },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect((res.body as { items: JobSummary[] }).items).toHaveLength(1);
  });

  it("lists libraries and scans through the caller session", async () => {
    const store = new FakeStore();
    const routes = createAdminRoutes({
      store,
      startJob: async () => {},
      currentUser: async () => ({
        id: "u1",
        displayName: "管理员",
        admin: true,
      }),
      listLibraries: async (_cookie, query) => [
        { id: "lib-1", title: `库-${query}` },
      ],
      listTree: async () => [{ id: "doc-1", title: "文档", parentId: null }],
      scanSource: async (input) => ({
        root: { token: "root", type: "docx", title: "根" },
        unsupportedItems: [],
        items: [
          {
            token: "doc-1",
            parentToken: null,
            level: 0,
            type: "docx",
            title: "文档",
            supported: true,
            hasChildren: false,
          },
        ],
        summary: {
          total: 1,
          supported: 1,
          unsupported: 0,
          truncated: false,
        },
        input,
      }),
    });
    const me = routes.find((r) => r.path === "/me")!;
    const meRes = response();
    await me.handle(
      {
        params: {},
        principalId: "admin",
        body: undefined,
        headers: { cookie: "doca_session=test" },
      },
      meRes,
    );
    expect((meRes.body as { displayName: string }).displayName).toBe("管理员");

    const libraries = routes.find((r) => r.path === "/libraries")!;
    const libRes = response();
    await libraries.handle(
      {
        params: {},
        principalId: "admin",
        body: undefined,
        headers: { cookie: "doca_session=test" },
        query: { q: "知识" },
      },
      libRes,
    );
    expect(libRes.statusCode).toBe(200);
    expect((libRes.body as { items: unknown[] }).items).toHaveLength(1);

    const tree = routes.find((r) => r.path === "/libraries/:id/tree")!;
    const treeRes = response();
    await tree.handle(
      {
        params: { id: "lib-1" },
        principalId: "admin",
        body: undefined,
        headers: { cookie: "doca_session=test" },
      },
      treeRes,
    );
    expect((treeRes.body as { items: unknown[] }).items).toHaveLength(1);

    const scan = routes.find((r) => r.path === "/feishu/scan")!;
    const scanRes = response();
    await scan.handle(
      {
        params: {},
        principalId: "admin",
        body: {
          source: "https://example.feishu.cn/wiki/root",
          includeChildren: true,
          targetLibraryId: "lib-1",
        },
      },
      scanRes,
    );
    expect(scanRes.statusCode).toBe(200);
    expect((scanRes.body as { items: unknown[] }).items).toHaveLength(1);
    expect((scanRes.body as { input: { targetLibraryId?: string } }).input.targetLibraryId).toBe("lib-1");
  });

  it("creates a job and its items", async () => {
    const store = new FakeStore();
    const createdItems: { sourceUrl?: string }[] = [];
    let createdJob: { option?: Record<string, unknown> } | undefined;
    (
      store as unknown as {
        createJobWithItems: (
          job: { option?: Record<string, unknown> },
          items: { sourceUrl?: string }[],
        ) => Promise<string>;
      }
    ).createJobWithItems = async (job, items) => {
      createdJob = job;
      createdItems.push(...items);
      return "job-new";
    };
    const started: string[] = [];
    const routes = createAdminRoutes({
      store,
      startJob: async (id) => {
        started.push(id);
      },
      createSession: async () => "session-1",
    });
    const route = routes.find(
      (r) => r.method === "POST" && r.path === "/jobs",
    )!;
    const res = response();
    await route.handle(
      {
        params: {},
        principalId: "admin",
        headers: { cookie: "doca_session=test" },
        body: {
          sourceObjectType: "node",
          sourceObjectToken: "node-1",
          sourceObjectTitle: "来源",
          targetLibraryId: "lib-1",
          items: [
            {
              token: "doc-1",
              type: "docx",
              title: "文档一",
              url: "https://example.feishu.cn/docx/doc-1",
            },
          ],
        },
      },
      res,
    );
    expect(res.statusCode).toBe(201);
    expect(createdItems).toHaveLength(1);
    expect(createdJob?.option).toMatchObject({ credentialScope: "library" });
    expect(started).toEqual(["job-new"]);
    expect(createdItems[0]?.sourceUrl).toBe(
      "https://example.feishu.cn/docx/doc-1",
    );
  });

  it("returns the concrete reason when the target library is rejected", async () => {
    const store = new FakeStore();
    const routes = createAdminRoutes({
      store,
      startJob: async () => {},
      createSession: async () => "session-1",
      validateLibrary: async () => ({
        ok: false,
        message:
          "目标知识库不可用：迁移账号角色是 reader，需要 owner/manager/editor",
      }),
    });
    const route = routes.find(
      (r) => r.method === "POST" && r.path === "/jobs",
    )!;
    const res = response();
    await route.handle(
      {
        params: {},
        principalId: "admin",
        headers: { cookie: "doca_session=test" },
        body: {
          sourceObjectType: "node",
          sourceObjectToken: "node-1",
          sourceObjectTitle: "来源",
          targetLibraryId: "lib-1",
          items: [{ token: "doc-1", type: "docx", title: "文档一" }],
        },
      },
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({
      message: expect.stringContaining("reader"),
    });
  });

  it("confirms a recovered target for a reconciliation item", async () => {
    const store = new FakeStore();
    store.jobs = [job()];
    const confirmed: string[] = [];
    (
      store as unknown as {
        confirmItemTarget: (
          j: string,
          i: string,
          r: string,
        ) => Promise<boolean>;
      }
    ).confirmItemTarget = async (_j, itemId, resourceId) => {
      confirmed.push(`${itemId}:${resourceId}`);
      return true;
    };
    const routes = createAdminRoutes({ store, startJob: async () => {} });
    const route = routes.find(
      (r) => r.path === "/jobs/:id/items/:itemId/confirm-target",
    )!;
    const res = response();
    await route.handle(
      {
        params: { id: "job-1", itemId: "item-1" },
        principalId: "admin",
        body: { resourceId: "res-9" },
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(confirmed).toEqual(["item-1:res-9"]);
  });

  it("accepts an incomplete target and annotates the document", async () => {
    const store = new FakeStore();
    store.jobs = [job()];
    const calls: string[] = [];
    (
      store as unknown as {
        confirmItemTarget: (
          j: string,
          i: string,
          r: string,
          o?: { incomplete?: boolean },
        ) => Promise<boolean>;
      }
    ).confirmItemTarget = async (_j, itemId, resourceId, options) => {
      calls.push(`${itemId}:${resourceId}:${options?.incomplete === true}`);
      return true;
    };
    const notes: string[] = [];
    const routes = createAdminRoutes({
      store,
      startJob: async () => {},
      appendIncompleteNote: async (_jobId: string, resourceId: string) => {
        notes.push(resourceId);
      },
    });
    const route = routes.find(
      (r) => r.path === "/jobs/:id/items/:itemId/confirm-target",
    )!;
    const res = response();
    await route.handle(
      {
        params: { id: "job-1", itemId: "item-1" },
        principalId: "admin",
        body: { resourceId: "res-9", incomplete: true },
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, incomplete: true, note: true });
    expect(calls).toEqual(["item-1:res-9:true"]);
    expect(notes).toEqual(["res-9"]);
  });

  it("includes comment records in the report", async () => {
    const store = new FakeStore();
    store.jobs = [job()];
    (
      store as unknown as { listComments: () => Promise<unknown[]> }
    ).listComments = async () => [
      {
        sourceCommentId: "c1",
        displayNo: 1,
        isWhole: true,
        isSolved: false,
        replyCnt: 1,
      },
    ];
    const routes = createAdminRoutes({ store, startJob: async () => {} });
    const route = routes.find((r) => r.path === "/jobs/:id/report")!;
    const res = response();
    await route.handle(
      { params: { id: "job-1" }, principalId: "admin", body: undefined },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect((res.body as { comments: unknown[] }).comments).toHaveLength(1);
  });

  it("resets an empty target for retry", async () => {
    const store = new FakeStore();
    store.jobs = [job()];
    const resets: string[] = [];
    const routes = createAdminRoutes({
      store,
      startJob: async () => {},
      resetTarget: async (_jobId, itemId) => {
        resets.push(itemId);
        return true;
      },
    });
    const route = routes.find(
      (r) => r.path === "/jobs/:id/items/:itemId/reset-target",
    )!;
    const res = response();
    await route.handle(
      {
        params: { id: "job-1", itemId: "item-1" },
        principalId: "admin",
        body: undefined,
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(resets).toEqual(["item-1"]);
  });

  it("rejects invalid create payloads", async () => {
    const routes = createAdminRoutes({
      store: new FakeStore(),
      startJob: async () => {},
    });
    const route = routes.find(
      (r) => r.method === "POST" && r.path === "/jobs",
    )!;
    const res = response();
    await route.handle({ params: {}, principalId: "admin", body: {} }, res);
    expect(res.statusCode).toBe(400);
  });

  it("returns 404 for unknown jobs", async () => {
    const routes = createAdminRoutes({
      store: new FakeStore(),
      startJob: async () => {},
    });
    const route = routes.find((r) => r.path === "/jobs/:id")!;
    const res = response();
    await route.handle(
      { params: { id: "missing" }, principalId: "admin", body: undefined },
      res,
    );
    expect(res.statusCode).toBe(404);
  });

  it("pauses, resumes and retries failed items", async () => {
    const store = new FakeStore();
    store.jobs = [job()];
    const started: string[] = [];
    const routes = createAdminRoutes({
      store,
      startJob: async (id) => {
        started.push(id);
      },
    });
    const find = (path: string) => routes.find((r) => r.path === path)!;

    await find("/jobs/:id/pause").handle(
      { params: { id: "job-1" }, principalId: "a", body: undefined },
      response(),
    );
    await find("/jobs/:id/resume").handle(
      { params: { id: "job-1" }, principalId: "a", body: undefined },
      response(),
    );
    const res = response();
    await find("/jobs/:id/retry-failed").handle(
      { params: { id: "job-1" }, principalId: "a", body: undefined },
      res,
    );

    expect(store.statuses).toEqual(["paused", "running", "running"]);
    expect(started).toEqual(["job-1", "job-1"]);
    expect(res.body).toMatchObject({ resetItemCnt: 2 });
  });

  it("maps a Doca session failure instead of returning a generic 500", async () => {
    const store = new FakeStore();
    const routes = createAdminRoutes({
      store,
      startJob: async () => {},
      currentUser: async () => {
        throw Object.assign(new Error("session expired"), { status: 401 });
      },
    });
    const route = routes.find((r) => r.path === "/me")!;
    const res = response();
    await route.handle(
      {
        params: {},
        principalId: "admin",
        body: undefined,
        headers: { cookie: "doca_session=test" },
      },
      res,
    );
    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ message: "登录会话已失效，请重新登录" });
  });
});

describe("library routes", () => {
  it("scopes credential settings and scan to the library", async () => {
    const store = new FakeStore();
    const calls: string[] = [];
    const routes = createLibraryRoutes({
      store,
      startJob: async () => {},
      preflight: async () => ({ docaActorId: "u1" }),
      manageableLibrary: async (libraryId) => ({ title: `库-${libraryId}` }),
      libraryCredentials: {
        get: async (libraryId) => {
          calls.push(`get:${libraryId}`);
          return { appIdConfigured: false, feishuAuthMode: "user" };
        },
        save: async (libraryId, body) => {
          calls.push(`save:${libraryId}:${(body as { appId?: string }).appId}`);
          return { ok: true };
        },
        test: async (libraryId) => {
          calls.push(`test:${libraryId}`);
          return { checks: [] };
        },
      },
      scanSource: async (input) => {
        calls.push(`scan:${input.targetLibraryId}`);
        return {
          root: { token: "root", type: "docx", title: "根" },
          unsupportedItems: [],
          items: [],
          summary: { total: 0, supported: 0, unsupported: 0, truncated: false },
        };
      },
    });
    expect(routes.some((r) => r.path.endsWith("/items/:itemId/confirm-target"))).toBe(true);
    expect(routes.some((r) => r.path.endsWith("/items/:itemId/reset-target"))).toBe(true);
    const getRoute = routes.find(
      (r) => r.method === "GET" && r.path === "/library-migration/:libraryId/settings",
    )!;
    const getRes = response();
    await getRoute.handle(
      { params: { libraryId: "lib-1" }, principalId: "u1", body: undefined, headers: { cookie: "doca_session=test" } },
      getRes,
    );
    expect(getRes.statusCode).toBe(200);

    const putRoute = routes.find(
      (r) => r.method === "PUT" && r.path === "/library-migration/:libraryId/settings",
    )!;
    const putRes = response();
    await putRoute.handle(
      {
        params: { libraryId: "lib-1" },
        principalId: "u1",
        body: { appId: "cli_lib" },
        headers: { cookie: "doca_session=test" },
      },
      putRes,
    );
    expect(putRes.statusCode).toBe(200);

    const scanRoute = routes.find(
      (r) => r.method === "POST" && r.path === "/library-migration/:libraryId/feishu/scan",
    )!;
    const scanRes = response();
    await scanRoute.handle(
      {
        params: { libraryId: "lib-1" },
        principalId: "u1",
        body: { source: "https://example.feishu.cn/wiki/root" },
        headers: { cookie: "doca_session=test" },
      },
      scanRes,
    );
    expect(scanRes.statusCode).toBe(200);
    expect(calls).toContain("get:lib-1");
    expect(calls).toContain("save:lib-1:cli_lib");
    expect(calls).toContain("scan:lib-1");
  });
});
