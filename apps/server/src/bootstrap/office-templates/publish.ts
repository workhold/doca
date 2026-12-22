import type { Converted } from "./convert.js";
import { publishOffice } from "@core/workflows/office-publication.js";
export { titleKey } from "@core/workflows/office-publication.js";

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
  await publishOffice<Buffer>(items, call, record, (bytes) =>
    bytes.toString("base64"),
  );
}
