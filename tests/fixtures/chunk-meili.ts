/** In-memory Meilisearch HTTP fixture for the subset used by chunk indexing. */
interface ChunkMeili {
  fetch: typeof fetch;
  calls: { method: string; path: string; body: any }[];
  indexes: Map<string, Map<string, any>>;
  settings: Map<string, any>;
  broken: boolean;
  /** Replace business search hits only, e.g. to simulate stale permissions. */
  hits?: (docs: any[], body: any) => any[];
}

function matches(row: any, filter?: string | string[]) {
  return [filter ?? []].flat().every((expression) => {
    const match = /^(\w+) (IN|=|!=|IS NOT|IS) (.+)$/.exec(expression);
    if (!match) throw new Error(`Unhandled filter ${expression}`);
    const [, field, op, operand] = match;
    const value = row[field!];
    if (operand === "NULL") return op === "IS" ? value === null : value != null;
    const expected = JSON.parse(operand!);
    if (op === "=") return value === expected;
    if (op === "!=") return value !== expected;
    if (op === "IN") return [value].flat().some((v) => expected.includes(v));
    throw new Error(`Unhandled filter ${expression}`);
  });
}

function project(row: any, fields?: string[]) {
  return fields
    ? Object.fromEntries(fields.map((field) => [field, row[field]]))
    : row;
}

function search(rows: any[], body: any) {
  const seen = new Set<unknown>();
  const hits = rows.filter((row) => {
    if (!matches(row, body.filter)) return false;
    if (
      !body.vector &&
      body.q &&
      ![row.title, row.text].some((s) =>
        String(s ?? "")
          .toLowerCase()
          .includes(body.q.toLowerCase()),
      )
    )
      return false;
    if (body.distinct) {
      const key = row[body.distinct];
      if (key != null && seen.has(key)) return false;
      seen.add(key);
    }
    return true;
  });
  const { offset = 0, limit = 20 } = body;
  return hits
    .slice(offset, offset + limit)
    .map(({ id }) => ({ id, _rankingScore: 0.9 }));
}

export function createChunkMeili({
  version = "1.16.0",
}: { version?: string } = {}): ChunkMeili {
  let taskUid = 0;
  const swaps = new Map<number, unknown>();
  const task = () => Response.json({ taskUid: ++taskUid });
  const missing = () =>
    Response.json({ code: "index_not_found" }, { status: 404 });
  const mock: ChunkMeili = {
    calls: [],
    indexes: new Map(),
    settings: new Map(),
    broken: false,
    async fetch(input, init) {
      const { pathname: path, searchParams } = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      mock.calls.push({ method, path, body });
      if (mock.broken) return new Response("down", { status: 503 });
      if (path === "/health") return Response.json({ status: "available" });
      if (path === "/version") return Response.json({ pkgVersion: version });
      if (path === "/tasks" && searchParams.get("types") === "indexSwap")
        return Response.json({
          results: [...swaps.values()].reverse(),
          total: swaps.size,
          next: null,
        });
      if (path.startsWith("/tasks/"))
        return Response.json(
          swaps.get(Number(path.slice(7))) ?? { status: "succeeded" },
        );
      const { indexes, settings } = mock;
      if (path === "/indexes" && method === "POST") {
        if (indexes.has(body.uid))
          return new Response("duplicate", { status: 409 });
        indexes.set(body.uid, new Map());
        settings.set(body.uid, {});
        return task();
      }
      if (path === "/swap-indexes") {
        for (const {
          indexes: [left, right],
        } of body) {
          if (!indexes.has(left) || !indexes.has(right)) return missing();
          const old = indexes.get(left)!;
          indexes.set(left, indexes.get(right)!);
          indexes.set(right, old);
          const previous = settings.get(left);
          settings.set(left, settings.get(right));
          settings.set(right, previous);
        }
        const response = task();
        swaps.set(taskUid, {
          uid: taskUid,
          type: "indexSwap",
          status: "succeeded",
          details: { swaps: body },
        });
        return response;
      }
      const [, , uid = "", action, id] = path
        .split("/")
        .map(decodeURIComponent);
      const docs = indexes.get(uid);
      if (!docs) return missing();
      if (!action) {
        if (method === "DELETE") {
          indexes.delete(uid);
          settings.delete(uid);
          return task();
        }
        return Response.json({
          uid,
          primaryKey: "id",
          updatedAt: "2026-01-01T00:00:00Z",
        });
      }
      if (action === "settings") {
        if (method === "GET") return Response.json(settings.get(uid));
        if (method === "PATCH") {
          settings.set(uid, { ...settings.get(uid), ...body });
          return task();
        }
      }
      if (action === "documents") {
        if (method === "DELETE" && id) {
          docs.delete(id);
          return task();
        }
        if (id === "delete-batch" && method === "POST") {
          for (const key of body) docs.delete(key);
          return task();
        }
        if (
          (method === "POST" && id === "fetch") ||
          (method === "GET" && !id)
        ) {
          const offset = Number(
            body?.offset ?? searchParams.get("offset") ?? 0,
          );
          const limit = Number(body?.limit ?? searchParams.get("limit") ?? 20);
          const fields = body?.fields ?? searchParams.get("fields")?.split(",");
          const rows = [...docs.values()].filter((row) =>
            matches(row, body?.filter),
          );
          return Response.json({
            results: rows
              .slice(offset, offset + limit)
              .map((row) => project(row, fields)),
            total: rows.length,
            offset,
            limit,
          });
        }
        if (method === "GET" && id) {
          const row = docs.get(id);
          return row
            ? Response.json(
                project(row, searchParams.get("fields")?.split(",")),
              )
            : new Response("missing", { status: 404 });
        }
        if (!id && (method === "PUT" || method === "POST")) {
          for (const row of body)
            docs.set(
              row.id,
              method === "PUT" ? { ...docs.get(row.id), ...row } : row,
            );
          return task();
        }
      }
      if (action === "search") {
        const rows = [...docs.values()];
        const hits =
          mock.hits && !uid.includes("__probe_")
            ? mock.hits(rows, body)
            : search(rows, body);
        return Response.json({
          hits,
          ...(body.hybrid?.semanticRatio === 1 && {
            semanticHitCount: hits.length,
          }),
        });
      }
      if (action === "similar" && docs.has(body.id)) {
        const hits = search(
          [...docs.values()].filter((row) => row.id !== body.id),
          body,
        );
        return Response.json({ hits });
      }
      throw new Error(`Unhandled Meilisearch request ${method} ${path}`);
    },
  };
  return mock;
}
