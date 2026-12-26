import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { maxInput } from "./archive.js";
import { convert, digest, type Converted } from "./convert.js";
import { titleKey } from "./publish.js";

export async function preflight(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true });
  if (entries.length < 1 || entries.length > 20)
    throw Error("Stage 1–20 approved Office files only");
  const items: Converted[] = [];
  const titles = new Set<string>();
  let remaining = 96 * 1024 * 1024;
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const name = entry.name;
    if (
      !entry.isFile() ||
      !/\.(docx|pptx|xlsx)$/i.test(name) ||
      /^[.~]/.test(name)
    )
      throw Error("Unsupported input: " + name);
    const file = await open(
      join(directory, name),
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.size > maxInput ||
        (remaining -= stat.size) < 0
      )
        throw Error("Input exceeds batch limits");
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(
          bytes,
          offset,
          bytes.length - offset,
          offset,
        );
        if (!bytesRead) throw Error("Source changed during import");
        offset += bytesRead;
      }
      const item = await convert(name, bytes);
      const key = titleKey(item.title);
      if (titles.has(key)) throw Error("Duplicate template title");
      titles.add(key);
      items.push(item);
    } catch (e) {
      throw Error(
        name + " — " + (e instanceof Error ? e.message : "Conversion failed"),
      );
    } finally {
      await file.close();
    }
  }
  const report = items.map(
    ({ name, sha256, title, format, layout, assets, warnings, preview }) => ({
      name,
      sha256,
      title,
      format,
      layout,
      cover: digest(preview),
      images: assets.map((a) => a.key),
      warnings,
    }),
  );
  const approval = digest(JSON.stringify(report));
  return { items, report, approval };
}
