import { chartWarning } from "@core/workflows/office-publication.js";
import { createHash, randomUUID } from "node:crypto";
import { extname, basename } from "node:path";
import { zipSync } from "fflate";
import sharp from "sharp";
import { importPptx } from "@smartdoca/slides/pptx";
import { importDocument } from "@smartdoca/slate/conversion";
import { xlsxToSnapshot } from "@smartdoca/sheet/xlsx";
import { assertTemplateContent } from "@core/modules/templates/templates.js";
import { validateImport } from "@core/modules/documents/import.js";
import { unpack, type Extension } from "./archive.js";
import { prepareSlides } from "./layout.js";
import { preview } from "./preview.js";

export const digest = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
export async function convert(name: string, bytes: Buffer) {
  const ext = extname(name);
  const title = basename(name, ext).trim().normalize("NFC");
  if (!title || title.length > 140 || /[\x00-\x1f\x7f/\\]/.test(title))
    throw Error("Invalid template title");
  const kind = ext.toLowerCase() as Extension;
  const parts = unpack(bytes, kind);
  const warnings: string[] = [];
  if (
    kind === ".pptx" &&
    Object.keys(parts).some((n) => n.startsWith("ppt/charts/"))
  )
    warnings.push(chartWarning);
  const media = new Map<string, Buffer>();
  const assets = new Map<
    string,
    { key: string; mime: string; filename: string; bytes: Buffer }
  >();
  function image(data: Uint8Array, mime: string) {
    const suffix = (
      { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif" } as Record<
        string,
        string
      >
    )[mime];
    if (!suffix || data.length > 12 * 1024 * 1024)
      throw Error("Unsupported image type or size");
    const key = digest(data);
    const bytes = Buffer.from(data);
    assets.set(key, { key, mime, bytes, filename: key + "." + suffix });
    if (assets.size > 100) throw Error("More than 100 template images");
    media.set("material:" + key, bytes);
    return "material:" + key;
  }
  const layout = kind === ".pptx" ? prepareSlides(parts, warnings) : undefined;
  const source = new Uint8Array(zipSync(parts, { level: 1 }));
  async function parse() {
    if (kind === ".pptx") {
      const result = await importPptx(source.buffer);
      const doc = result.document;
      doc.assets = {};
      doc.title = title;
      const ids = new Map(
        result.assets.map((a) => [a.id, image(a.bytes, a.mime)]),
      );
      for (const slide of Object.values(doc.slides))
        for (const element of Object.values(slide.elements)) {
          if (element.type !== "image") continue;
          const ref = ids.get(element.assetId);
          if (!ref) throw Error("Unresolved slide image");
          element.assetId = ref;
        }
      warnings.push(...result.warnings.map((w) => w.message));
      return { format: "presentation" as const, content: doc };
    }
    const file = new File([source], name);
    if (kind === ".xlsx") {
      if (Object.keys(parts).some((n) => n.startsWith("xl/media/")))
        throw Error("Workbook images cannot be preserved");
      const result = await xlsxToSnapshot(file, randomUUID(), {
        fileName: name,
      });
      warnings.push(...result.warnings.map((w) => w.message));
      return { format: "spreadsheet" as const, content: result.snapshot };
    }
    const result = await importDocument(file, {
      filename: name,
      resources: {
        signal: new AbortController().signal,
        async importResource(r) {
          if (!r.bytes || !r.mimeType) throw Error("External document image");
          return { path: image(r.bytes, r.mimeType) };
        },
      },
    });
    warnings.push(...result.warnings.map((w) => w.message));
    return { format: "rich_text" as const, content: result.initialValue };
  }
  const page = await parse();
  const allowed = new Set(media.keys());
  validateImport(page.content, 0, { nodes: 0 }, allowed);
  await assertTemplateContent(page.format, page.content, allowed);
  const serialized = JSON.stringify(page.content, (field, value) => {
    if (
      typeof value === "string" &&
      (value.startsWith("material:") || value.includes("](material:")) &&
      (!["assetId", "path"].includes(field) || !allowed.has(value))
    )
      throw Error("Unexpected material reference");
    return value;
  });
  if (Buffer.byteLength(serialized) + assets.size * 256 + 1024 > 768 * 1024)
    throw Error("Template exceeds the provider payload limit");
  for (const { key, mime, bytes } of assets.values()) {
    if (!serialized.includes('"material:' + key + '"'))
      throw Error("Unreferenced image in converted content");
    const info = await sharp(bytes, {
      limitInputPixels: 32_000_000,
    }).metadata();
    if ("image/" + info.format !== mime) throw Error("Incorrect image format");
  }
  const cover = await preview(page, media);
  if (cover.length > 180000) throw Error("Cover exceeds the template limit");
  return {
    name,
    title,
    sha256: digest(bytes),
    ...page,
    layout,
    preview: cover,
    assets: [...assets.values()],
    warnings: [...new Set(warnings)],
  };
}
export type Converted = Awaited<ReturnType<typeof convert>>;
