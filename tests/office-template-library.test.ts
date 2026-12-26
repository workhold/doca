import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { strToU8, strFromU8, unzipSync, zipSync } from "fflate";
import sharp from "sharp";
import { expect, it } from "vitest";
import fastify from "fastify";
import { registerOfficeReview } from "@server/routes/office-review.js";
import { createPresentation } from "@smartdoca/slides/core";
import { exportPptx } from "@smartdoca/slides/pptx";
import { convert } from "@server/bootstrap/office-templates/convert.js";
import { preflight } from "@server/bootstrap/office-templates/batch.js";
import { plugin, publish } from "@server/bootstrap/office-templates/publish.js";

const rels =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relationships = (type: string, target: string) =>
  strToU8(
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' +
      rels +
      "/" +
      type +
      '" Target="' +
      target +
      '"/></Relationships>',
  );
const types = (part: string, type: string) =>
  strToU8(
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/' +
      part +
      '" ContentType="application/vnd.openxmlformats-officedocument.' +
      type +
      '.main+xml"/></Types>',
  );
function word(text: string, extra: Record<string, Uint8Array> = {}) {
  return Buffer.from(
    zipSync({
      "[Content_Types].xml": types(
        "word/document.xml",
        "wordprocessingml.document",
      ),
      "_rels/.rels": relationships("officeDocument", "word/document.xml"),
      "word/document.xml": strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' +
          text +
          "</w:t></w:r></w:p></w:body></w:document>",
      ),
      ...extra,
    }),
  );
}
it("reviews native content offline and changes approval when source changes", async () => {
  await mkdir("artifacts", { recursive: true });
  const directory = await mkdtemp("artifacts/office-review-");
  try {
    const file = join(directory, "Memo.docx");
    await writeFile(file, word("First"));
    const first = await preflight(directory);
    expect(first.items[0]?.format).toBe("rich_text");
    expect(first.items[0]?.preview).toMatch(/^data:image\/webp/);
    expect(JSON.stringify(first.items[0]?.content)).toContain("First");
    expect((await preflight(directory)).approval).toBe(first.approval);
    await writeFile(file, word("Changed"));
    expect((await preflight(directory)).approval).not.toBe(first.approval);
    await writeFile(join(directory, "legacy.ppt"), "unsupported");
    await expect(preflight(directory)).rejects.toThrow(/Unsupported/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
it("preserves spreadsheet values and formula text", async () => {
  const x = Buffer.from(
    zipSync({
      "[Content_Types].xml": types("xl/workbook.xml", "spreadsheetml.sheet"),
      "_rels/.rels": relationships("officeDocument", "xl/workbook.xml"),
      "xl/workbook.xml": strToU8(
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' +
          rels +
          '"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
      "xl/_rels/workbook.xml.rels": relationships(
        "worksheet",
        "worksheets/sheet1.xml",
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>42</v></c><c r="B1"><f>A1+1</f><v>43</v></c></row></sheetData></worksheet>',
      ),
    }),
  );
  const item = await convert("Budget.xlsx", x);
  expect(item.format).toBe("spreadsheet");
  expect(JSON.stringify(item.content)).toContain("A1+1");
  expect(JSON.stringify(item.content)).toContain('"v":42');
});
async function presentation() {
  const data = await exportPptx(createPresentation());
  const parts = unzipSync(new Uint8Array(await data.blob.arrayBuffer()));
  const slide = "ppt/slides/slide1.xml",
    layout = "ppt/slideLayouts/slideLayout1.xml";
  const transform =
    '<a:xfrm><a:off x="123456" y="914400"/><a:ext cx="4572000" cy="914400"/></a:xfrm>';
  const placeholder = '<p:nvPr><p:ph idx="42"/></p:nvPr>';
  const source = strFromU8(parts[slide]!);
  parts[slide] = strToU8(
    source.replace(/<p:sp>.*?<\/p:sp>/s, (match) =>
      match
        .replace(/<p:nvPr>.*?<\/p:nvPr>/s, placeholder)
        .replace(/<a:xfrm>.*?<\/a:xfrm>/s, "")
        .replace(
          "<a:ln></a:ln>",
          '<a:ln w="28575"><a:solidFill><a:srgbClr val="C00000"/></a:solidFill></a:ln>',
        ),
    ),
  );
  const boxes =
    '<p:sp><p:nvSpPr><p:cNvPr id="42" name="title"/>' +
    placeholder +
    "</p:nvSpPr><p:spPr>" +
    transform +
    "</p:spPr></p:sp>";
  const picture =
    '<p:pic><p:nvPicPr><p:cNvPr id="77" name="brand"/></p:nvPicPr><p:blipFill><a:blip r:embed="rId77"/></p:blipFill><p:spPr>' +
    transform +
    "</p:spPr></p:pic>";
  parts[layout] = strToU8(
    strFromU8(parts[layout]!).replace(
      "</p:spTree>",
      boxes + picture + "</p:spTree>",
    ),
  );
  const path = "ppt/slideLayouts/_rels/slideLayout1.xml.rels";
  parts[path] = strToU8(
    strFromU8(parts[path]!).replace(
      "</Relationships>",
      '<Relationship Id="rId77" Type="' +
        rels +
        '/image" Target="../media/brand.png"/></Relationships>',
    ),
  );
  parts["ppt/media/brand.png"] = await sharp({
    create: { width: 10, height: 10, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  return convert("Slides.pptx", Buffer.from(zipSync(parts)));
}
it("resolves layout pictures and text coordinates and adds a separate editable border", async () => {
  const item = await presentation();
  expect(item.layout).toMatchObject({ images: 1, positions: 1, outlines: 1 });
  expect(item.assets).toHaveLength(1);
  const content = JSON.stringify(item.content);
  expect(content).toContain("material:" + item.assets[0]!.key);
  expect(content).toContain('"stroke":"#c00000"');
  expect(content).toContain('"strokeWidth":3');
  expect(item.warnings.join(" ")).toContain("separate editable");
});
it.each([
  ["encrypted.docx", Buffer.from("encrypted")],
  [
    "macro.docx",
    word("Active", { "word/vbaProject.bin": new Uint8Array([1]) }),
  ],
  ["bad.docx", word("bad", { "../x": new Uint8Array([1]) })],
  [
    "external.docx",
    word("remote", {
      "word/_rels/document.xml.rels": strToU8(
        '<Relationship TargetMode="External"/>',
      ),
    }),
  ],
  ["wrong.xlsx", word("wrong format")],
  ["missing.docx", word("material:unresolved")],
] as const)("rejects %s", async (name, bytes) => {
  await expect(convert(name, bytes)).rejects.toThrow();
});
it("requires HTTPS outside loopback and rejects unexpected cookie syntax", () => {
  expect(() => plugin("http://example.org", "token")).toThrow();
  expect(() => plugin("https://example.org", "t;other=1")).toThrow();
});
it("stops before uploads for members and detects existing titles on later pages", async () => {
  const item = await convert("Memo.docx", word("x"));
  await expect(
    publish(
      [item],
      async () => ({ admin: false }),
      () => {},
    ),
  ).rejects.toThrow();
  const paths: string[] = [];
  await expect(
    publish(
      [item],
      async (path, body) => {
        paths.push(path);
        if (path === "capabilities") return { admin: true };
        return (body as { cursor: string }).cursor
          ? { items: [{ title: "MEMO" }], nextCursor: null }
          : { items: [], nextCursor: "next" };
      },
      () => {},
    ),
  ).rejects.toThrow(/already exists/);
  expect(paths).toEqual([
    "capabilities",
    "templates/local/search",
    "templates/local/search",
  ]);
});
it("keeps a material receipt on interrupted publication without issuing cleanup or retries", async () => {
  const item = await presentation();
  const events: object[] = [];
  const ref = {
    providerId: "doca.resources.manage.materials.host",
    id: randomUUID(),
    revision: randomUUID(),
  };
  await expect(
    publish(
      [item],
      async (path, data) => {
        if (path === "capabilities") return { admin: true };
        if (path === "templates/local/search")
          return { items: [], nextCursor: null };
        if (path === "materials/local/upload") {
          expect(data).toMatchObject({ library: "system" });
          return { ref };
        }
        expect(path).toBe("system/templates");
        expect(data).toMatchObject({ assets: [{ ref }] });
        throw Error("interrupted");
      },
      (e) => events.push(e),
    ),
  ).rejects.toThrow("interrupted");
  expect(events).toHaveLength(3);
  expect(events[1]).toMatchObject({ event: "material", ref });
});

it("restricts binary review to administrators and returns a private, unpublished model", async () => {
  const app = fastify();
  app.setErrorHandler((e: Error & { status?: number }, req, reply) =>
    reply.code(e.status ?? 500).send({ error: e.message }),
  );
  registerOfficeReview(app, (req) => {
    if (req.headers.authorization !== "admin")
      throw Object.assign(new Error("denied"), { status: 403 });
  });
  const request = (name: string, payload: Buffer, authorization = "admin") =>
    app.inject({
      method: "POST",
      url: "/api/v1/admin/office-templates/review",
      payload,
      headers: {
        "content-type": "application/zip",
        "x-doca-filename": encodeURIComponent(name),
        authorization,
      },
    });
  try {
    const bytes = word("For review");
    expect((await request("Letter.docx", bytes, "member")).statusCode).toBe(
      403,
    );
    expect((await request("../Letter.docx", bytes)).statusCode).toBe(400);
    expect((await request("Letter.doc", bytes)).statusCode).toBe(400);
    const response = await request("报告.docx", bytes);
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.json()).toMatchObject({
      title: "报告",
      format: "rich_text",
      assets: [],
    });
    expect(response.json()).not.toHaveProperty("ref");
    expect(response.body).toContain("For review");
    const encrypted = await request("Report.docx", Buffer.from("encrypted"));
    expect(encrypted.statusCode).toBe(422);
    expect(encrypted.json()).toEqual({ reason: "invalid" });
  } finally {
    await app.close();
  }
}, 90000);
