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

const colors = {
  rich_text: ["#2e5fcd", "#e5eeff", "#162f5c"],
  markdown: ["#6847bd", "#eee8ff", "#30214d"],
  canvas: ["#4d58c1", "#eaeaff", "#24395c"],
  presentation: ["#ed8654", "#ffe9de", "#502534"],
  spreadsheet: ["#0e7c68", "#dcf4eb", "#103936"],
} as const;

// Catalog artwork, not an editor renderer. The full preview uses TemplateSurface.
export function templatePreview(
  format: TemplateFormat,
  title: string,
  content: unknown,
  category: string,
) {
  const canvas = createCanvas(500, 300);
  const ctx = canvas.getContext("2d");
  const [accent, soft, ink] = colors[format];
  const box = (
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    radius = 0,
  ) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  };
  function text(
    value: string,
    x: number,
    y: number,
    width: number,
    size: number,
    color: string,
    bold = false,
  ) {
    ctx.fillStyle = color;
    ctx.font = (bold ? "bold " : "") + size + "px " + font;
    const line = Array.from(value.trim().slice(0, 160));
    if (ctx.measureText(line.join("")).width > width) {
      while (line.length && ctx.measureText(line.join("") + "…").width > width)
        line.pop();
      line.push("…");
    }
    ctx.fillText(line.join(""), x, y);
  }
  const lines: string[] = [];
  function collect(value: unknown) {
    if (!value || typeof value !== "object" || lines.length >= 12) return;
    for (const [key, v] of Object.entries(value)) {
      if (lines.length >= 12) break;
      if (key === "text" && typeof v === "string") {
        const line = v.trim();
        if (
          line &&
          line !== title &&
          line !== category &&
          !/^[\d\s./]+$/.test(line)
        )
          lines.push(line);
      } else collect(v);
    }
  }
  if (typeof content === "string") {
    for (const raw of content.split("\n")) {
      if (raw.startsWith("## "))
        lines.push(
          raw
            .slice(3)
            .replace(/^\d+\s+/, "")
            .trim(),
        );
      if (lines.length === 4) break;
    }
    if (!lines.length)
      lines.push(
        ...content
          .split("\n")
          .filter((l) => l.trim() && !l.startsWith("#"))
          .slice(0, 4),
      );
  } else if (format === "canvas" || format === "rich_text") {
    // Prefer section headings and top-level lane names over individual cell or card text.
    const nodes =
      format === "canvas"
        ? (content as { scene?: { children?: unknown[] } }).scene?.children
        : content;
    if (Array.isArray(nodes)) {
      for (const node of nodes) {
        if (lines.length >= 4) break;
        if (
          format === "canvas"
            ? node?.tag === "Text" && node.fontSize >= 18
            : node?.title === "h2"
        )
          collect(node);
      }
    }
    if (!lines.length) collect(content);
  }

  if (format === "presentation") {
    const deck = content as {
      slideOrder: string[];
      slides: Record<string, { background?: unknown }>;
    };
    const cover = deck.slides[deck.slideOrder[0]!]?.background;
    const dark =
      typeof cover === "string" &&
      /^#[0-6][\da-f][0-6][\da-f][0-9a-b][\da-f]$/i.test(cover)
        ? cover
        : ink;
    box(0, 0, 500, 300, dark);
    box(30, 34, 5, 21, accent);
    text(category, 46, 51, 258, 16, soft, true);
    const chars = Array.from(title);
    ctx.font = "bold 31px " + font;
    let end = 1;
    while (
      end < chars.length &&
      ctx.measureText(chars.slice(0, end + 1).join("")).width <= 272
    )
      end++;
    const space = chars.slice(0, end).lastIndexOf(" ");
    if (end < chars.length && space > 3) end = space;
    text(chars.slice(0, end).join(""), 30, 139, 274, 31, "#ffffff", true);
    text(chars.slice(end).join(""), 30, 179, 274, 31, "#ffffff", true);
    text(
      "01    /    " + String(deck.slideOrder.length).padStart(2, "0"),
      30,
      260,
      220,
      16,
      soft,
    );
    box(331, 28, 141, 244, accent, 4);
    for (let n = 0; n < 3; n++)
      box(346 + n * 19, 76 + n * 43, 72, 72, ["#fff", dark, "#ffc391"][n]!, 36);
  } else {
    box(0, 0, 500, 300, soft);
    box(23, 20, 454, 300, "#fff", 10);
    box(46, 44, 7, 19, accent, 3);
    text(category, 63, 60, 378, 16, accent, true);
    text(title, 46, 105, 409, 30, ink, true);
    if (format === "spreadsheet") {
      const book = content as {
        sheetOrder: string[];
        sheets: Record<
          string,
          { cellData?: Record<number, Record<number, { v?: unknown }>> }
        >;
      };
      const cells = book.sheets[book.sheetOrder[0]!]?.cellData;
      // Locate the first row of labels, allowing merged titles above the grid.
      const start =
        [0, 1, 2, 3, 4, 5].find((r) => cells?.[r]?.[1]?.v != null) ?? 0;
      for (let r = 0; r < 5; r++)
        for (let c = 0; c < 3; c++) {
          const x = 46 + 136 * c,
            y = 132 + r * 35;
          box(
            x,
            y,
            135,
            34,
            !r ? accent : c === 2 ? soft : r % 2 ? "#f3f6fa" : "#fafbfc",
          );
          const v = cells?.[start + r]?.[c]?.v;
          if (
            typeof v === "number" ||
            typeof v === "string" ||
            typeof v === "boolean"
          )
            text(String(v), x + 8, y + 23, 117, 15, r ? ink : "#fff", !r);
        }
    } else if (format === "canvas") {
      for (let j = 0; j < 3; j++) {
        const x = 46 + j * 140;
        box(x, 132, 128, 175, [soft, "#ffefda", "#dff3ea"][j]!, 7);
        box(x + 12, 146, 32, 6, [accent, "#ba682e", "#238269"][j]!, 3);
        box(x + 10, 165, 108, 46, "white", 5);
        text(lines[j] ?? "", x + 16, 193, 94, 14, ink, true);
        box(x + 10, 221, 108, 60, "white", 5);
        box(x + 20, 236, 70, 5, "#cad4e0", 2);
        box(x + 20, 251, 48, 5, "#e1e7f0", 2);
      }
    } else {
      const rows = lines.filter((l) => !l.startsWith("[") && !/^•/.test(l));
      for (const [j, line] of (rows.length ? rows : lines)
        .slice(0, 4)
        .entries()) {
        const y = 130 + j * 44;
        box(46, y, 406, 38, j === 0 ? soft : "#f6f8fb", 5);
        text(String(j + 1).padStart(2, "0"), 58, y + 25, 33, 16, accent, true);
        text(line, 98, y + 25, 339, 17, ink, j === 0);
      }
    }
  }
  return canvas.toDataURL("image/png");
}
