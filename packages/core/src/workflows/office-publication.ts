import { z } from "zod";

export const chartWarning =
  "Charts use cached data. Embedded workbooks are not preserved.";
export const outlineWarning =
  "Solid text box borders are separate editable rectangles. Move them with the text.";

export interface Publication<T> {
  title: string;
  format: "rich_text" | "spreadsheet" | "presentation";
  content: unknown;
  preview: string;
  sha256: string;
  assets: { key: string; mime: string; filename: string; bytes: T }[];
}

export interface OfficeReview extends Publication<string> {
  warnings: string[];
  layout?: {
    positions: number;
    images: number;
    labels: number;
    outlines: number;
  };
}

export class DuplicateTemplate extends Error {}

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

export async function publishOffice<T>(
  items: Publication<T>[],
  call: (path: string, data?: unknown) => Promise<unknown>,
  record: (event: object) => void,
  encode: (bytes: T) => string,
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
      throw new DuplicateTemplate(
        "Template title already exists: " + item.title,
      );
    titles.add(titleKey(item.title));
  }
  const created = [];
  const license = "Internal use only";
  // The plugin has no atomic batch operation. Persist intent and each successful
  // reference in order, including materials if the later template request fails.
  for (const item of items) {
    const { title, sha256, format, content, preview } = item;
    const assets = [];
    for (const image of item.assets) {
      const operationKey = crypto.randomUUID();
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
          base64: encode(image.bytes),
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
    created.push(ref);
  }
  return created;
}
