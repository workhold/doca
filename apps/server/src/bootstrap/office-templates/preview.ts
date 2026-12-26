import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { PresentationDocument } from "@smartdoca/slides/core";
import type { xlsxToSnapshot } from "@smartdoca/sheet/xlsx";
import type { importDocument } from "@smartdoca/slate/conversion";
import sharp from "sharp";

type Page =
  | { format: "presentation"; content: PresentationDocument }
  | {
      format: "spreadsheet";
      content: Awaited<ReturnType<typeof xlsxToSnapshot>>["snapshot"];
    }
  | {
      format: "rich_text";
      content: Awaited<ReturnType<typeof importDocument>>["initialValue"];
    };

// An approximate card from the converted model, never an untrusted cached
// thumbnail (which can show deleted content from a previous Office revision).
export async function preview(page: Page, images: Map<string, Buffer>) {
  const canvas = createCanvas(600, 360);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 600, 360);
  ctx.textBaseline = "top";
  ctx.fillStyle = "#162238";
  if (page.format === "presentation") {
    const d = page.content;
    const s = d.slides[d.slideOrder[0]!]!;
    const scale = Math.min(600 / d.size.width, 360 / d.size.height);
    ctx.translate(
      (600 - d.size.width * scale) / 2,
      (360 - d.size.height * scale) / 2,
    );
    ctx.fillStyle = s.background || "#fff";
    ctx.fillRect(0, 0, d.size.width * scale, d.size.height * scale);
    for (const id of s.elementOrder) {
      const e = s.elements[id]!;
      if (e.visible === false) continue;
      const t = e.transform;
      const w = t.width * scale,
        h = t.height * scale;
      ctx.save();
      ctx.translate(t.x * scale + w / 2, t.y * scale + h / 2);
      ctx.rotate((t.rotation * Math.PI) / 180);
      ctx.translate(-w / 2, -h / 2);
      ctx.globalAlpha = e.opacity ?? 1;
      if (e.type === "image") {
        const bytes = images.get(e.assetId);
        if (!bytes) throw Error("Missing cover image");
        const small = await sharp(bytes, { limitInputPixels: 32_000_000 })
          .resize({ width: 900, height: 900, fit: "inside" })
          .png()
          .toBuffer();
        ctx.drawImage(await loadImage(small), 0, 0, w, h);
      } else if (e.type === "shape") {
        ctx.fillStyle = e.fill ?? "transparent";
        ctx.fillRect(0, 0, w, h);
        if (e.stroke) {
          ctx.strokeStyle = e.stroke;
          ctx.lineWidth = (e.strokeWidth ?? 1) * 9525 * scale;
          ctx.strokeRect(0, 0, w, h);
        }
      } else if (e.type === "text") {
        let y = 0;
        for (const p of e.paragraphs) {
          const style = p.children[0];
          const size = Math.max(6, (style?.fontSize ?? 20) * 12700 * scale);
          ctx.fillStyle = style?.color ?? "#162238";
          ctx.font =
            (style?.bold ? "bold " : "") +
            size +
            "px 'Noto Sans SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif";
          ctx.textAlign =
            p.align === "center"
              ? "center"
              : p.align === "right"
                ? "right"
                : "left";
          ctx.fillText(
            p.children.map((t) => t.text).join(""),
            p.align === "center" ? w / 2 : p.align === "right" ? w : 0,
            y,
            w,
          );
          y += size * 1.2;
        }
      }
      ctx.restore();
    }
  } else if (page.format === "spreadsheet") {
    const sheet = page.content.sheets[page.content.sheetOrder[0]!]!;
    ctx.font =
      "bold 17px 'Noto Sans SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif";
    ctx.fillText(sheet.name ?? "", 16, 10, 568);
    ctx.strokeStyle = "#ccd4df";
    ctx.font =
      "14px 'Noto Sans SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif";
    for (let r = 0; r < 11; r++)
      for (let c = 0; c < 5; c++) {
        const cell = sheet.cellData?.[r]?.[c];
        ctx.strokeRect(15 + c * 114, 40 + r * 27, 114, 27);
        ctx.fillText(
          String(cell?.v ?? cell?.f ?? "").slice(0, 24),
          20 + c * 114,
          45 + r * 27,
          103,
        );
      }
  } else {
    function text(value: unknown): string {
      if (!value || typeof value !== "object") return "";
      if ("text" in value && typeof value.text === "string") return value.text;
      if ("children" in value && Array.isArray(value.children))
        return value.children.map(text).join("");
      return "";
    }
    let y = 20;
    for (const node of page.content) {
      if (
        "type" in node &&
        node.type === "image" &&
        "path" in node &&
        typeof node.path === "string"
      ) {
        const bytes = images.get(node.path);
        if (!bytes) throw Error("Missing document cover image");
        const thumb = await sharp(bytes, { limitInputPixels: 32_000_000 })
          .resize({
            width: 544,
            height: 150,
            fit: "inside",
            withoutEnlargement: true,
          })
          .png()
          .toBuffer();
        const image = await loadImage(thumb);
        ctx.drawImage(image, 28, y);
        y += image.height + 12;
        if (y >= 340) break;
        continue;
      }
      const heading = "title" in node && !!node.title;
      ctx.font = heading
        ? "bold 23px 'Noto Sans SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif"
        : "16px 'Noto Sans SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif";
      ctx.fillText(text(node).slice(0, 90), 28, y, 544);
      y += heading ? 36 : 25;
      if (y >= 340) break;
    }
  }
  return (
    "data:image/webp;base64," +
    (
      await sharp(canvas.toBuffer("image/png")).webp({ quality: 76 }).toBuffer()
    ).toString("base64")
  );
}
