import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import type { TemplateFormat } from "@core/modules/templates/content.js";

const family = [
  "Noto Sans CJK SC",
  "PingFang SC",
  "Microsoft YaHei",
  "Heiti TC",
  "Arial Unicode MS",
].find((name) => GlobalFonts.has(name));
const font = family ? '"' + family + '", sans-serif' : "sans-serif";
// A small document excerpt for the catalog. Full previews use TemplateSurface.
export function templatePreview(
  format: TemplateFormat,
  title: string,
  content: unknown,
) {
  const canvas = createCanvas(500, 300),
    ctx = canvas.getContext("2d");
  const accent = {
    markdown: "#526479",
    rich_text: "#426bd2",
    spreadsheet: "#268367",
    presentation: "#bd663c",
    canvas: "#7656bc",
  }[format];
  ctx.fillStyle = accent + "18";
  ctx.fillRect(0, 0, 500, 300);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(26, 22, 448, 288);
  ctx.fillStyle = accent;
  ctx.fillRect(26, 22, 448, 6);
  ctx.fillStyle = "#202b3c";
  ctx.font = "bold 26px " + font;
  ctx.fillText(title.slice(0, 29), 53, 77, 395);
  const lines: string[] = [];
  function collect(value: unknown) {
    if (!value || typeof value !== "object" || lines.length >= 24) return;
    for (const [k, v] of Object.entries(value)) {
      if (lines.length >= 24) return;
      if (
        ["text", "label"].includes(k) &&
        (typeof v === "string" || typeof v === "number")
      ) {
        const line = String(v).trim().slice(0, 65);
        if (line && line !== title) lines.push(line);
      } else collect(v);
    }
  }
  if (typeof content === "string")
    lines.push(
      ...content
        .split(/\r?\n/)
        .map((l) => l.replace(/^#+\s*/, "").trim())
        .filter(Boolean)
        .slice(0, 7),
    );
  else if (format !== "spreadsheet") collect(content);
  if (format === "spreadsheet") {
    // Read the first sheet in cell order. Empty cells must keep their positions.
    const workbook = content as {
      sheetOrder: string[];
      sheets: Record<
        string,
        { cellData?: Record<number, Record<number, { v?: unknown }>> }
      >;
    };
    const cells = workbook.sheets[workbook.sheetOrder[0]!]?.cellData;
    ctx.font = "16px " + font;
    for (let i = 0; i < 18; i++) {
      const x = 52 + (i % 3) * 132,
        y = 102 + Math.floor(i / 3) * 32;
      ctx.fillStyle = i < 3 ? accent : i % 2 ? "#f7f9fb" : "#eff5f4";
      ctx.fillRect(x, y, 130, 30);
      ctx.fillStyle = i < 3 ? "white" : "#344a48";
      const value = cells?.[Math.floor(i / 3)]?.[i % 3]?.v;
      if (
        typeof value === "number" ||
        typeof value === "string" ||
        typeof value === "boolean"
      )
        ctx.fillText(String(value).slice(0, 16), x + 8, y + 20, 114);
    }
  } else if (lines.length) {
    ctx.fillStyle = accent + "18";
    ctx.fillRect(52, 105, 396, 40);
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i ? "#586274" : accent;
      ctx.font = i ? "16px " + font : "bold 18px " + font;
      if (lines[i])
        ctx.fillText(lines[i]!.slice(0, 38), i ? 54 : 64, 131 + i * 31, 376);
    }
  }
  return canvas.toDataURL("image/png");
}
