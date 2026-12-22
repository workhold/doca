import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Converted } from "./convert.js";

const resource = (group: string) =>
  z.object({
    ref: z.object({
      providerId: z.literal("doca.resources.manage." + group + ".host"),
      id: z.string().uuid(),
      revision: z.string().uuid(),
    }),
  });
const page = z.object({
  items: z.array(z.object({ title: z.string() })),
  nextCursor: z.string().nullable(),
});
export const titleKey = (title: string) =>
  title.trim().normalize("NFKC").toLowerCase();

export function plugin(origin: string, session: string) {
  const target = new URL(origin);
  if (
    target.origin !== origin ||
    (target.protocol !== "https:" &&
      !(
        target.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)
      ))
  )
    throw Error("Supply an HTTPS origin without path or trailing slash");
  if (!/^[\w.~-]+$/.test(session))
    throw Error("Expected only the doca_session value");
  return async (path: string, data?: unknown): Promise<unknown> => {
    const response = await fetch(
      origin + "/api/v1/plugins/doca.resources.manage/" + path,
      {
        method: data ? "POST" : "GET",
        redirect: "error",
        signal: AbortSignal.timeout(60000),
        headers: {
          origin,
          cookie: "doca_session=" + session,
          ...(data ? { "content-type": "application/json" } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw Error(
        "Resource plugin " + path + " returned HTTP " + response.status,
      );
    }
    return response.json();
  };
}

export async function publish(
  items: Converted[],
  call: ReturnType<typeof plugin>,
  record: (event: object) => void,
) {
  z.object({ admin: z.literal(true) }).parse(await call("capabilities"));
  const titles = new Set<string>();
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const result = page.parse(
      await call("templates/local/search", {
        library: "system",
        limit: 48,
        cursor,
      }),
    );
    for (const row of result.items) titles.add(titleKey(row.title));
    cursor = result.nextCursor;
    if (cursor && seen.has(cursor)) throw Error("Invalid resource cursor");
    if (cursor) seen.add(cursor);
  } while (cursor);
  for (const item of items) {
    if (titles.has(titleKey(item.title)))
      throw Error("Template title already exists: " + item.title);
    titles.add(titleKey(item.title));
  }
  const license = "Internal use only";
  // The plugin has no atomic batch operation. Persist intent and each successful
  // reference in order, including materials if the later template request fails.
  for (const item of items) {
    const { title, sha256, format, content, preview } = item;
    const assets = [];
    for (const image of item.assets) {
      const operationKey = randomUUID();
      const label = title + " " + image.key.slice(0, 12);
      record({ event: "uploading", title: label, sha256, operationKey });
      const { ref } = resource("materials").parse(
        await call("materials/local/upload", {
          operationKey,
          library: "system",
          title: label,
          license,
          filename: image.filename,
          mime: image.mime,
          base64: image.bytes.toString("base64"),
        }),
      );
      record({ event: "material", title: label, sha256, operationKey, ref });
      assets.push({ key: image.key, ref });
    }
    record({ event: "creating", title, sha256 });
    const { ref } = resource("templates").parse(
      await call("system/templates", {
        title,
        format,
        content,
        preview,
        assets,
        license,
      }),
    );
    record({ event: "template", title, sha256, ref });
  }
}
