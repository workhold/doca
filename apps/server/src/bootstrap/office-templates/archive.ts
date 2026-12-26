import { unzipSync, strFromU8, type Unzipped } from "fflate";

const mainParts = {
  ".docx": "word/document.xml",
  ".pptx": "ppt/presentation.xml",
  ".xlsx": "xl/workbook.xml",
};
export type Extension = keyof typeof mainParts;
export const maxInput = 30 * 1024 * 1024;

// Republish only a checked in-memory package to the editor converters. No disk
// extraction, external fetches, or invocation of an Office application.
export function unpack(bytes: Uint8Array, ext: Extension): Unzipped {
  if (
    !Object.hasOwn(mainParts, ext) ||
    bytes.length < 4 ||
    bytes.length > maxInput ||
    Buffer.from(bytes.subarray(0, 4)).readUInt32LE() !== 0x04034b50
  )
    throw Error("Expected an unencrypted DOCX, XLSX or PPTX up to 30 MiB");
  let available = 96 * 1024 * 1024;
  const names = new Set<string>();
  const parts = unzipSync(bytes, {
    filter(entry) {
      const name = entry.name.toLowerCase();
      if (
        names.has(name) ||
        names.size >= 3000 ||
        /(^\/|\\|:|\0|(^|\/)(\.{1,2}|__proto__|constructor|prototype)(\/|$))/.test(
          name,
        ) ||
        !Number.isSafeInteger(entry.originalSize) ||
        entry.originalSize > 24 * 1024 * 1024 ||
        (available -= entry.originalSize) < 0 ||
        (entry.compression === 0 && entry.size !== entry.originalSize)
      )
        throw Error("Unsafe or oversized Office package");
      names.add(name);
      if (name.endsWith("/")) return false;
      if (
        /(vbaproject|activex|macrosheets|oleobject|externallinks|encryptedpackage|\.bin$)/.test(
          name,
        )
      )
        throw Error("Active or embedded binary content is unsupported");
      // Embedded chart workbooks are never opened. Only the chart cache is imported.
      if (name.includes("/embeddings/")) {
        if (ext === ".pptx" && name.endsWith(".xlsx")) return false;
        throw Error("Unsupported embedded resource");
      }
      if (/\/media\//.test(name) && !/\.(png|jpg|jpeg|gif)$/i.test(name))
        throw Error("Only embedded PNG, JPEG or GIF images are supported");
      return true;
    },
  });
  if (
    !parts[mainParts[ext]] ||
    !parts["[Content_Types].xml"] ||
    !parts["_rels/.rels"]
  )
    throw Error("Office package does not match the file extension");
  for (const [name, data] of Object.entries(parts)) {
    if (!/\.(xml|rels)$/i.test(name)) continue;
    const xml = strFromU8(data);
    if (
      /<!DOCTYPE|<!ENTITY|\0|<(?:[\w.-]+:)?(?:oleObject|control)\b/i.test(
        xml,
      ) ||
      ((name === "[Content_Types].xml" || /\.rels$/i.test(name)) &&
        /macroEnabled|vbaProject|activeX|oleObject/i.test(xml))
    )
      throw Error("Unsupported active content or XML encoding");
    if (/\.rels$/i.test(name) && /TargetMode\s*=\s*["']External/i.test(xml))
      throw Error(
        "External relationships are unsupported. Embed resources before importing",
      );
  }
  return parts;
}
