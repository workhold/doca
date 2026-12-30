import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { expect, vi } from "vitest";
import { AppError } from "@core/shared/errors.js";
import { databaseConfig } from "@db/connection.js";
import { registerAIHub } from "@server/routes/ai-hub.js";
import { registerUnifiedAIHub } from "@server/routes/ai-hub-unified.js";
import { registerSearch } from "@server/routes/search.js";
import { openTestDatabase } from "../database.js";
import { createChunkMeili } from "./chunk-meili.js";
import { addFileCopies, addSearchUsers, resource } from "./chunk-sources.js";

const base = "/api/v1/admin/ai/hub";
const search = "/api/v1/admin/search";
const upstream = "https://127.0.0.1:39137";
const actor = { id: "u", display_name: "Owner", admin: 1 };

type Hooks = {
  meili?: (
    url: URL,
    init: RequestInit,
    next: () => Promise<Response>,
  ) => Promise<Response>;
  embed?: (model: string, input: string[]) => Promise<void>;
};

export async function createHubCutover(
  options: { live?: boolean; empty?: boolean; files?: boolean } = {},
) {
  const endpoint = options.live
    ? process.env.TEST_DOCA_CHUNK_MEILI
    : "http://127.0.0.1:7700";
  if (!endpoint || !/^http:\/\/127\.0\.0\.1:\d+$/.test(endpoint))
    throw new Error("Use an isolated loopback instance");
  const db = await openTestDatabase({ driver: "sqlite", path: ":memory:" });
  vi.stubEnv("DOCA_AI_HUB_ALLOWED_ORIGINS", upstream);
  const indexName = "cutover_" + randomUUID();
  const mock = createChunkMeili();
  const transport = options.live ? fetch : mock.fetch;
  const created = new Set<string>();
  const credentials = new Map<string, string>();
  const calls: { model: string; input: string[]; catalogId: string }[] = [];
  const swaps: string[][] = [];
  const hooks: Hooks = {};
  const dimensions = new Map<string, number>();
  const wire: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (url.origin === upstream) {
      const size = dimensions.get(body.model);
      if (!size || url.pathname !== "/api/v1/embeddings")
        throw new Error("Unknown embedding request");
      const catalogId = credentials.get(
        new Headers(init.headers).get("authorization") ?? "",
      );
      if (!catalogId) throw new Error("Unknown embedding credential");
      calls.push({ model: body.model, input: body.input, catalogId });
      await hooks.embed?.(body.model, body.input);
      const vector = Array.from({ length: size }, (_, i) =>
        Number(i === (body.model === "old" ? 0 : 1)),
      );
      return Response.json({
        data: body.input.map((_: unknown, index: number) => ({
          index,
          embedding: vector,
        })),
        usage: { prompt_tokens: 5 },
      });
    }
    if (url.origin !== endpoint) throw new Error("Unexpected host");
    const create = url.pathname === "/indexes" && init.method === "POST";
    const own = (id: string) => id.startsWith(indexName + "__");
    if (create && !own(body.uid)) throw new Error("Unexpected index namespace");
    if (
      url.pathname.startsWith("/indexes/") &&
      !own(url.pathname.split("/")[2]!)
    )
      throw new Error("Unexpected index namespace");
    if (url.pathname === "/swap-indexes") {
      for (const pair of body) {
        if (!pair.indexes.every(own))
          throw new Error("Unexpected swap namespace");
        swaps.push(pair.indexes);
      }
    }
    const next = async () => {
      const response = await transport(input, { ...init, redirect: "error" });
      if (create && response.ok) created.add(body.uid);
      return response;
    };
    return hooks.meili ? hooks.meili(url, init, next) : next();
  };
  const stops = new Set<() => Promise<void>>();
  const operation = (id: string) => base + "/embedding-rebuilds/" + id;
  const start = async (connection: typeof db) => {
    const server = Fastify();
    server.setErrorHandler((error, _, reply) => {
      reply.code(error instanceof AppError ? error.status : 500).send({
        error: error instanceof Error ? error.message : "Unknown error",
      });
    });
    const stop = async () => {
      if (!stops.delete(stop)) return;
      try {
        await server.close();
      } finally {
        if (connection !== db) await connection.destroy();
      }
    };
    stops.add(stop);
    const service = await registerSearch(server, connection, () => actor, {
      allowedOrigins: [endpoint],
      fetch: wire,
    });
    registerAIHub(server, connection, () => actor, wire);
    registerUnifiedAIHub(server, connection, () => actor, wire);
    await server.ready();
    return {
      server,
      db: connection,
      service,
      stop,
      bind: (modelId: string, revision = 1, confirmRebuild = true) =>
        server.inject({
          method: "PUT",
          url: base + "/unified/slots/embedding",
          payload: {
            modelId,
            revision,
            confirmExternal: true,
            ...(confirmRebuild ? { confirmRebuild: true } : {}),
          },
        }),
      status: (id: string) =>
        server.inject({ method: "GET", url: operation(id) }),
      cancel: (id: string) =>
        server.inject({ method: "POST", url: operation(id) + "/cancel" }),
      cleanup: (id: string) =>
        server.inject({
          method: "DELETE",
          url: operation(id) + "/retained",
          payload: { confirm: true },
        }),
    };
  };
  const stopHosts = async () => {
    for (const stop of stops) await stop();
  };
  const close = async () => {
    try {
      await stopHosts();
      if (options.live)
        for (const uid of created) {
          const url = endpoint + "/indexes/" + encodeURIComponent(uid);
          const result = await transport(url, {
            method: "DELETE",
            redirect: "error",
          });
          if (result.status !== 404) {
            expect(result.ok).toBe(true);
            await vi.waitFor(
              async () =>
                expect(
                  (await transport(url, { redirect: "error" })).status,
                ).toBe(404),
              { timeout: 10000 },
            );
          }
        }
    } finally {
      vi.unstubAllEnvs();
      await db.destroy();
    }
  };
  try {
    await addSearchUsers(db);
    await db
      .updateTable("users")
      .set({ admin: 1 })
      .where("id", "=", "u")
      .execute();
    if (!options.empty)
      await db
        .insertInto("resources")
        .values(resource("car", "Automobile"))
        .execute();
    if (options.files) await addFileCopies(db);
    let host = await start(db);
    const add = async (model: string, size = 3) => {
      dimensions.set(model, size);
      const apiKey = randomUUID();
      const connection = await host.server.inject({
        method: "POST",
        url: base + "/unified/connections",
        payload: {
          source: "gateway",
          gatewayKind: "openai-compatible",
          providerFamily: "compatible",
          protocol: "openai_compatible",
          origin: upstream,
          basePath: "/api/v1",
          name: `Cutover ${model}`,
          credential: apiKey,
        },
      });
      expect(connection.statusCode, connection.body).toBe(200);
      const result = await host.server.inject({
        method: "POST",
        url: base + "/unified/connections/" + connection.json().id + "/models",
        payload: {
          upstreamModel: model,
          alias: model,
          dimensions: size,
          capabilities: ["embedding"],
          contextLimit: 8192,
          maxOutput: 32,
        },
      });
      expect(result.statusCode, result.body).toBe(200);
      const id = result.json().id as string;
      credentials.set("Bearer " + apiKey, id);
      const probe = await host.server.inject({
        method: "POST",
        url: base + "/unified/models/" + id + "/probe",
      });
      expect(probe.statusCode, probe.body).toBe(200);
      return id;
    };
    const configure = await host.server.inject({
      method: "PUT",
      url: search,
      payload: {
        enabled: true,
        endpoint,
        indexName,
        imageRecognitionEnabled: false,
        reconcileIntervalHours: 6,
      },
    });
    expect(configure.statusCode, configure.body).toBe(200);
    const wait = (version: RegExp) =>
      vi.waitFor(
        async () => {
          const status = (await host.server.inject({ url: search })).json();
          expect(status, status.lastError).toMatchObject({
            indexing: false,
            chunk_index_version: expect.stringMatching(version),
          });
        },
        { timeout: 30000, interval: 75 },
      );
    await wait(/^v2-keyword$/);
    const oldId = await add("old");
    const bound = await host.bind(oldId, 0, false);
    expect(bound.statusCode, bound.body).toBe(200);
    await host.service.drain();
    await wait(/^v3-[0-9a-f]{29}$/);
    calls.length = swaps.length = 0;
    return {
      db,
      mock,
      indexName,
      endpoint,
      actor,
      oldId,
      hooks,
      calls,
      swaps,
      add,
      close,
      get host() {
        return host;
      },
      openHost: async () => {
        const config = databaseConfig(db);
        if (config.driver !== "postgres")
          throw new Error(
            "Multiple hosts require the isolated PostgreSQL fixture",
          );
        return start(await openTestDatabase(config));
      },
      restart: async () => {
        await stopHosts();
        host = await start(db);
        return host;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
