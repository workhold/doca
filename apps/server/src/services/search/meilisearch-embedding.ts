import { randomUUID } from "node:crypto";

export type EmbeddingReceipt = {
  hash: string;
  fingerprint: string;
  acl: string;
  readers: readonly string[];
};
type Request = (path: string, method?: string, body?: unknown) => Promise<any>;
type Verification = {
  dimensions: number;
  expected: ReadonlyMap<string, EmbeddingReceipt>;
  space: string;
};

/** Read the physical data, including after a process restart without cached descriptors. */
export async function embeddingInventory(
  request: Request,
  verify?: Verification,
) {
  const settings = await request("/settings");
  const embedder = settings?.embedders?.default;
  if (
    embedder?.source !== "userProvided" ||
    !Number.isSafeInteger(embedder.dimensions) ||
    embedder.dimensions < 1 ||
    (verify &&
      (embedder.dimensions !== verify.dimensions ||
        !/^v3:[0-9a-f]{64}$/.test(verify.space) ||
        !["id", "reader_ids", "space_id"].every((key) =>
          settings.filterableAttributes?.includes(key),
        )))
  )
    throw new Error("Invalid embedding index settings");

  const records = new Map<string, EmbeddingReceipt>();
  // Keep vector responses bounded even with large embedding dimensions.
  const limit = verify
    ? Math.max(1, Math.min(200, Math.floor(100_000 / verify.dimensions)))
    : 200;
  const fields =
    "id,content_hash,vector_fingerprint,acl_hash,reader_ids" +
    (verify ? ",space_id,_vectors&retrieveVectors=true" : "");
  let total: number | undefined;
  let sample: { id: string; vector: number[]; reader?: string } | undefined;
  do {
    const page = await request(
      `/documents?limit=${limit}&offset=${records.size}&fields=${fields}`,
    );
    if (
      !Number.isSafeInteger(page?.total) ||
      page.total < 0 ||
      (total !== undefined && total !== page.total) ||
      (verify && page.total !== verify.expected.size) ||
      !Array.isArray(page.results) ||
      page.results.length !== Math.min(limit, page.total - records.size)
    )
      throw new Error("Invalid embedding inventory page");
    total = page.total;
    for (const row of page.results) {
      const {
        id,
        content_hash: hash,
        vector_fingerprint: fingerprint,
        acl_hash: acl,
        reader_ids: readers,
      } = row;
      if (
        ![id, hash, fingerprint, acl].every(
          (v) => typeof v === "string" && v.length,
        ) ||
        records.has(id) ||
        !Array.isArray(readers) ||
        !readers.every((v) => typeof v === "string" && v.length)
      )
        throw new Error("Invalid embedding inventory record");
      records.set(id, { hash, fingerprint, acl, readers });
      if (!verify) continue;
      const expected = verify.expected.get(id);
      const value = row._vectors?.default;
      const vector = value?.embeddings?.[0];
      if (
        !expected ||
        hash !== expected.hash ||
        fingerprint !== expected.fingerprint ||
        acl !== expected.acl ||
        JSON.stringify(readers) !== JSON.stringify(expected.readers) ||
        row.space_id !== verify.space ||
        value?.regenerate !== false ||
        !Array.isArray(value.embeddings) ||
        value.embeddings.length !== 1 ||
        !Array.isArray(vector) ||
        vector.length !== verify.dimensions ||
        !vector.every(Number.isFinite)
      )
        throw new Error("Embedding snapshot mismatch");
      if (!sample || (!sample.reader && readers[0]))
        sample = { id, vector, reader: readers[0] };
    }
  } while (records.size < total!);

  if (verify && sample) {
    const { id, vector, reader } = sample;
    const probe = async (token?: string) =>
      request("/search", "POST", {
        vector,
        hybrid: { embedder: "default", semanticRatio: 1 },
        filter: [
          "id = " + JSON.stringify(id),
          "space_id = " + JSON.stringify(verify.space),
          ...(token ? ["reader_ids IN " + JSON.stringify([token])] : []),
        ],
        attributesToRetrieve: ["id"],
        limit: 1,
      });
    const allowed = await probe(reader);
    if (
      allowed?.semanticHitCount !== 1 ||
      allowed.hits?.length !== 1 ||
      allowed.hits[0]?.id !== id
    )
      throw new Error("Embedding recall check failed");
    const denied = await probe("probe:" + randomUUID());
    if (!Array.isArray(denied?.hits) || denied.hits.length)
      throw new Error("Embedding ACL check failed");
  }
  return { dimensions: embedder.dimensions as number, records };
}

type SwapState = "succeeded" | "failed" | "unknown";
export async function embeddingSwapState(
  request: Request,
  alias: string,
  staging: string,
  uid: number | null,
): Promise<SwapState> {
  if (alias === staging) return "unknown";
  function matches(task: any) {
    const swaps = task?.details?.swaps;
    const pair = swaps?.[0]?.indexes;
    return (
      task?.type === "indexSwap" &&
      Number.isSafeInteger(task.uid) &&
      task.uid >= 0 &&
      Array.isArray(swaps) &&
      swaps.length === 1 &&
      !swaps[0].rename &&
      Array.isArray(pair) &&
      pair.length === 2 &&
      pair.includes(alias) &&
      pair.includes(staging)
    );
  }
  function state(task: any): SwapState {
    if (task.status === "succeeded") return "succeeded";
    if (task.status === "failed" || task.status === "canceled") return "failed";
    return "unknown";
  }
  try {
    if (uid !== null) {
      if (!Number.isSafeInteger(uid) || uid < 0) return "unknown";
      const task = await request("/tasks/" + uid);
      return matches(task) && task.uid === uid ? state(task) : "unknown";
    }
    // indexSwap tasks have indexUid=null. Filtering by indexUids can hide
    // the exact task even when it succeeded. Inspect the physical pair.
    let found: SwapState | undefined;
    let from: number | undefined;
    for (let page = 0; page < 100; page++) {
      const suffix = from === undefined ? "" : "&from=" + from;
      const tasks = await request("/tasks?types=indexSwap&limit=100" + suffix);
      if (!Array.isArray(tasks?.results)) return "unknown";
      for (const task of tasks.results) {
        if (!matches(task)) continue;
        if (found) return "unknown";
        found = state(task);
      }
      if (tasks.next === null) return found ?? "unknown";
      if (
        !Number.isSafeInteger(tasks.next) ||
        tasks.next < 0 ||
        (from !== undefined && tasks.next >= from)
      )
        return "unknown";
      from = tasks.next;
    }
  } catch {
    // An unavailable task record can never authorize cleanup or replay.
  }
  return "unknown";
}
