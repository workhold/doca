import { createRequire } from "node:module";
import { posix } from "node:path";
import { strFromU8, strToU8, type Unzipped } from "fflate";

const { JSDOM } = createRequire(import.meta.url)("jsdom") as {
  JSDOM: new () => { window: typeof globalThis & { close(): void } };
};
const relNS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const children = (node: Element, name: string) =>
  Array.from(node.children).filter((x) => x.localName === name);
const first = (node: Element, name: string) =>
  node.getElementsByTagNameNS("*", name).item(0);
const attr = (node: Element, key: string) => node.getAttribute(key) ?? "";
const hidden = (root: Element) =>
  ["false", "0"].includes(attr(root, "showMasterSp"));

// Resolve an explicit subset before handing the file to the pinned editor.
// Only direct pictures and static labels are inherited. Skip master prompts.
export function prepareSlides(parts: Unzipped, warnings: string[]) {
  const dom = new JSDOM();
  try {
    const parser = new dom.window.DOMParser();
    const writer = new dom.window.XMLSerializer();
    const cache = new Map<string, Element>();
    function read(path: string) {
      if (!parts[path]) return;
      let root = cache.get(path);
      if (!root) {
        root = parser.parseFromString(
          strFromU8(parts[path]),
          "application/xml",
        ).documentElement;
        if (root.localName === "parsererror")
          throw Error("Malformed presentation XML");
        cache.set(path, root);
      }
      return root;
    }
    function part(path: string) {
      const root = read(path);
      const tree = root && first(root, "spTree");
      if (!root || !tree) return;
      const dir = posix.dirname(path);
      const relPath = posix.join(dir, "_rels", posix.basename(path) + ".rels");
      const rels = read(relPath);
      function related(type: string, id?: string) {
        const rel =
          rels &&
          children(rels, "Relationship").find(
            (r) =>
              attr(r, "Type").endsWith("/" + type) &&
              (!id || attr(r, "Id") === id),
          );
        if (!rel) return;
        const target = attr(rel, "Target");
        const file = posix.resolve("/", dir, target).slice(1);
        if (!file.startsWith("ppt/") || !parts[file])
          throw Error("Missing presentation relationship");
        return { file, rel };
      }
      return { root, tree, dir, rels, relPath, related };
    }
    let positions = 0,
      images = 0,
      outlines = 0,
      labels = 0;
    for (const path of Object.keys(parts).filter((n) =>
      /^ppt\/slides\/slide\d+\.xml$/.test(n),
    )) {
      const slide = part(path);
      if (!slide) throw Error("Missing slide tree");
      const layoutPath = slide.related("slideLayout")?.file;
      const layout = layoutPath && part(layoutPath);
      const masterPath = layout && layout.related("slideMaster")?.file;
      const master = masterPath && part(masterPath);
      const { tree, rels } = slide;
      let next = Array.from(tree.getElementsByTagNameNS("*", "cNvPr")).reduce(
        (n, e) => Math.max(n, Number(attr(e, "id")) || 0),
        0,
      );
      const anchor =
        Array.from(tree.children).find(
          (c) => !["nvGrpSpPr", "grpSpPr"].includes(c.localName),
        ) ?? null;
      if (layout && rels) {
        const layers =
          master && !hidden(slide.root) && !hidden(layout.root)
            ? [master, layout]
            : [layout];
        const background =
          first(layout.root, "bg") || (master && first(master.root, "bg"));
        if (
          background &&
          first(background, "srgbClr") &&
          !first(slide.root, "bg") &&
          !first(background, "blip")
        )
          tree.before(background.cloneNode(true));
        for (const layer of layers) {
          for (const pic of Array.from(layer.tree.children)) {
            if (first(pic, "ph")) continue;
            if (
              pic.localName === "sp" &&
              first(pic, "t") &&
              !first(pic, "fld") &&
              !first(pic, "blip") &&
              !first(pic, "hlinkClick") &&
              !first(pic, "hlinkHover") &&
              first(pic, "xfrm")
            ) {
              const label = pic.cloneNode(true) as Element;
              first(label, "cNvPr")?.setAttribute("id", String(++next));
              tree.insertBefore(label, anchor);
              labels++;
              continue;
            }
            if (pic.localName !== "pic") continue;
            const copy = pic.cloneNode(true) as Element;
            const blip = first(copy, "blip");
            const id = blip?.getAttributeNS(relNS, "embed");
            const image = id && layer.related("image", id);
            if (!image || !blip || !image.file.startsWith("ppt/media/"))
              throw Error("Unsupported layout picture");
            const r = image.rel.cloneNode(true) as Element;
            const key = "rIdDoca" + ++next;
            if (
              children(rels, "Relationship").some((x) => attr(x, "Id") === key)
            )
              throw Error("Conflicting image relationship");
            r.setAttribute("Id", key);
            r.setAttribute("Target", posix.relative(slide.dir, image.file));
            rels.appendChild(r);
            blip.setAttributeNS(relNS, "r:embed", key);
            first(copy, "cNvPr")?.setAttribute("id", String(next));
            tree.insertBefore(copy, anchor);
            images++;
          }
        }
        parts[slide.relPath] = strToU8(writer.serializeToString(rels));
      }
      for (const shape of children(tree, "sp")) {
        const ph = first(shape, "ph");
        const props = children(shape, "spPr")[0];
        if (!props) continue;
        if (ph && layout && !first(props, "xfrm")) {
          const parent = children(layout.tree, "sp").find((s) => {
            const p = first(s, "ph");
            return p && (attr(p, "idx") || "0") === (attr(ph, "idx") || "0");
          });
          const type =
            (parent && first(parent, "ph")?.getAttribute("type")) ||
            attr(ph, "type") ||
            "obj";
          const role =
            type === "ctrTitle"
              ? "title"
              : ["obj", "subTitle"].includes(type)
                ? "body"
                : type;
          const base =
            master &&
            children(master.tree, "sp").find(
              (s) => first(s, "ph")?.getAttribute("type") === role,
            );
          const xfrm =
            (parent && first(parent, "xfrm")) || (base && first(base, "xfrm"));
          if (xfrm) {
            props.prepend(xfrm.cloneNode(true));
            positions++;
          }
        }
        // The native text object has no stroke. Represent simple solid rectangular
        // outlines as a separate transparent shape immediately above the text.
        const line = children(props, "ln")[0];
        if (
          !line ||
          !first(shape, "txBody") ||
          !first(props, "xfrm") ||
          first(props, "prstGeom")?.getAttribute("prst") !== "rect" ||
          !first(line, "srgbClr") ||
          !Number(attr(line, "w")) ||
          first(line, "prstDash")
        )
          continue;
        const frame = shape.cloneNode(true) as Element;
        first(frame, "txBody")?.remove();
        first(frame, "ph")?.remove();
        first(frame, "cNvPr")?.setAttribute("id", String(++next));
        const frameProps = first(frame, "spPr")!;
        for (const child of Array.from(frameProps.children))
          if (!["xfrm", "prstGeom", "ln"].includes(child.localName))
            child.remove();
        frameProps.append(
          frame.ownerDocument.createElementNS(line.namespaceURI, "a:noFill"),
        );
        line.remove();
        shape.after(frame);
        outlines++;
      }
      parts[path] = strToU8(writer.serializeToString(slide.root));
    }
    if (outlines)
      warnings.push(
        "Solid text box borders are separate editable rectangles. Move them with the text.",
      );
    return { positions, images, outlines, labels };
  } finally {
    dom.window.close();
  }
}
