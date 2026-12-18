import { describe, expect, it } from "vitest";
import {
  requireRestrictedDocument,
  requireRestrictedLibrary,
} from "../src/doca/target.js";
import type { DocaHttpClient } from "../src/doca/http-client.js";

function client(resource: Record<string, unknown>): DocaHttpClient {
  return {
    getResource: async () => resource,
  } as unknown as DocaHttpClient;
}

const library = {
  kind: "library",
  accessState: "collaborative",
  visibility: "invited",
  role: "manager",
};

describe("target library guard", () => {
  it("accepts an invited library shared with another manager", async () => {
    await expect(
      requireRestrictedLibrary(client(library), "lib-1"),
    ).resolves.toMatchObject({ kind: "library", role: "manager" });
  });

  it("rejects a public library with the concrete reason", async () => {
    await expect(
      requireRestrictedLibrary(
        client({ ...library, accessState: "public", visibility: "public" }),
        "lib-1",
      ),
    ).rejects.toThrow(/访问范围不是私有\/受邀协作.*可见性不是邀请可见/);
  });

  it("rejects a read-only role", async () => {
    await expect(
      requireRestrictedLibrary(client({ ...library, role: "reader" }), "lib-1"),
    ).rejects.toThrow(/角色是 reader/);
  });
});

describe("target document guard", () => {
  it("accepts a collaborative document owned by the migration actor", async () => {
    await expect(
      requireRestrictedDocument(
        client({
          kind: "document",
          libraryId: "lib-1",
          ownerId: "actor-1",
          accessState: "collaborative",
        }),
        "doc-1",
        "lib-1",
        "actor-1",
      ),
    ).resolves.toMatchObject({
      kind: "document",
      libraryId: "lib-1",
      ownerId: "actor-1",
    });
  });

  it("rejects a public document", async () => {
    await expect(
      requireRestrictedDocument(
        client({
          kind: "document",
          libraryId: "lib-1",
          ownerId: "actor-1",
          accessState: "public",
        }),
        "doc-1",
        "lib-1",
        "actor-1",
      ),
    ).rejects.toThrow(/访问范围已经改变/);
  });
});
