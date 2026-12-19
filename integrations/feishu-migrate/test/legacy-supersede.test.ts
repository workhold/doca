import { describe, expect, it } from "vitest";
import { MemoryDb } from "./helpers/memory-db.js";
import { MigrationJobStore } from "../src/jobs/store.js";

describe("superseded legacy jobs", () => {
  it("cannot be resumed or retried after a rebuild replaces it", async () => {
    const store = new MigrationJobStore(new MemoryDb() as never);
    const jobId = await store.createJobWithItems(
      {
        sourceObjectType: "docx",
        sourceObjectToken: "doc-1",
        sourceObjectTitle: "文档",
        targetLibraryId: "lib-1",
        option: { maxRetries: 3 },
        createdBy: "user-1",
      },
      [
        {
          sourceObjectToken: "doc-1",
          sourceObjectType: "docx",
          sourceObjectTitle: "文档",
        },
      ],
    );
    const before = await store.getJob(jobId);
    await store.setJobStatus(jobId, "superseded");
    expect(await store.restartJob(jobId, before?.version ?? 1, false)).toBeUndefined();
    expect(await store.restartJob(jobId, before?.version ?? 1, true)).toBeUndefined();
    expect((await store.getJob(jobId))?.status).toBe("superseded");
  });
});
